import { makeHandler } from "../_utils/handler.js";
import { verifyAuth, verifyPermission } from "../_middlewares/auth.middleware.js";
import { enforceRestrictedRolePolicy } from "../_middlewares/rbac.middleware.js";
import { prisma } from "../_prisma.js";
import { logAudit } from "../_utils/audit.js";
import { logger } from "../_utils/logger.js";
import { PERMS } from "../_constants/permissions.js";
import { isSuperAdmin, getDeletedFilter, runWithDeleted } from "../_utils/soft-delete.js";
import { createMemberSchema, updateMemberSchema } from "../_schemas/members.schema.js";
import { AccountingService } from "../_services/accounting.service.js";
import { assertSlipNoAvailable, collectUsedSlipNos, normalizeSlipNo } from "../_utils/slip-number.js";
function trimOrNull(v) {
  if (v === void 0 || v === null) return null;
  const trimmed = String(v).trim();
  return trimmed.length > 0 ? trimmed : null;
}
function trimIfProvided(v) {
  if (v === void 0) return void 0;
  return trimOrNull(v);
}
const MEMBER_NO_PREFIX = "KML-";
async function nextMemberNo(offset = 0) {
  const existing = await runWithDeleted(() => prisma.member.findMany({
    where: { isDeleted: void 0, memberNo: { not: null } },
    select: { memberNo: true }
  }));
  const usedSet = /* @__PURE__ */ new Set();
  let maxNum = 0;
  for (const m of existing) {
    if (!m.memberNo) continue;
    const upper = m.memberNo.trim().toUpperCase();
    usedSet.add(upper);
    if (upper.startsWith(MEMBER_NO_PREFIX)) {
      const n = parseInt(upper.slice(MEMBER_NO_PREFIX.length), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let next = maxNum + 1 + offset;
  while (usedSet.has(`${MEMBER_NO_PREFIX}${String(next).padStart(4, "0")}`)) {
    next++;
  }
  return `${MEMBER_NO_PREFIX}${String(next).padStart(4, "0")}`;
}

async function ensureSparseCnicIndex() {
  try {
    await prisma.$runCommandRaw({
      dropIndexes: "Member",
      index: "Member_cnic_key"
    }).catch(() => {});
    await prisma.$runCommandRaw({
      createIndexes: "Member",
      indexes: [
        {
          key: { cnic: 1 },
          name: "Member_cnic_key",
          unique: true,
          sparse: true
        }
      ]
    });
  } catch {
  }
}

async function purgeSoftDeletedMemberConflict(conflictTarget, memberNoValue, cnicValue) {
  const orConditions = [];
  if (conflictTarget.includes("memberNo") && memberNoValue) {
    orConditions.push({ memberNo: memberNoValue });
  }
  if (conflictTarget.includes("cnic") && cnicValue) {
    orConditions.push({ cnic: cnicValue });
  }
  if (orConditions.length === 0) return false;
  const deletedConflict = await runWithDeleted(() => prisma.member.findFirst({
    where: { isDeleted: true, OR: orConditions },
    select: { id: true }
  }));
  if (!deletedConflict) return false;
  await prisma.$transaction(async (tx) => {
    await tx.revenueCollection.updateMany({
      where: { memberId: deletedConflict.id },
      data: { memberId: null }
    });
    await tx.familyRelationship.deleteMany({
      where: { OR: [{ memberId: deletedConflict.id }, { relatedMemberId: deletedConflict.id }] }
    });
    await tx.zakatCard.deleteMany({
      where: { memberId: deletedConflict.id }
    });
    await tx.member.delete({
      where: { id: deletedConflict.id }
    });
  });
  return true;
}
function isUniqueViolation(err) {
  return err?.code === "P2002";
}
// Prisma returns `meta.target` as a string[] on SQL, but as a string (or object)
// on other connectors such as MongoDB. Normalise it before reading so we never
// crash on `.join`/`.includes`.
function uniqueConflictTarget(err) {
  const target = err?.meta?.target;
  if (Array.isArray(target)) return target.join(", ");
  if (typeof target === "string") return target;
  if (target && typeof target === "object") return Object.keys(target).join(", ");
  return "";
}
async function assignMemberNo(memberId) {
  for (let attempt = 1; attempt <= 8; attempt++) {
    const candidate = await nextMemberNo(attempt - 1);
    try {
      const updated = await prisma.member.updateMany({
        where: { id: memberId, memberNo: null },
        data: { memberNo: candidate }
      });
      if (updated.count === 0) {
        const current = await prisma.member.findUnique({ where: { id: memberId }, select: { memberNo: true } });
        return current?.memberNo ?? candidate;
      }
      logger.info({ memberId, memberNo: candidate }, "Assigned membership number");
      return candidate;
    } catch (err) {
      if (isUniqueViolation(err) && attempt < 5) continue;
      throw err;
    }
  }
  throw new Error("Failed to assign a unique membership number");
}
async function backfillMemberNos(members) {
  const missing = members.filter((m) => !m.memberNo);
  for (const m of missing) {
    m.memberNo = await assignMemberNo(m.id);
  }
  return members;
}
function enrichMemberFinancials(member) {
  const feeAmount = member.feeAmount != null ? Number(member.feeAmount) : 300;
  const collections = member.revenueCollections || [];
  const totalPaid = collections.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const outstandingBalance = Math.max(0, feeAmount - totalPaid);
  let paymentStatus = "Unpaid";
  if (totalPaid >= feeAmount && feeAmount > 0) {
    paymentStatus = "Paid";
  } else if (totalPaid > 0) {
    paymentStatus = "Partially Paid";
  }
  return {
    ...member,
    feeAmount,
    totalPaid,
    outstandingBalance,
    paymentStatus,
    revenueCollections: collections
  };
}
var members_default = makeHandler(async (req, res) => {
  const authenticated = await verifyAuth(req, res);
  if (!authenticated || !req.user) return;
  const method = req.method?.toUpperCase() ?? "";
  const id = req.query.id;
  const action = req.query.action || req.body?.action;
  if (!await enforceRestrictedRolePolicy(req, res, method === "DELETE" ? ["members.delete", PERMS.DELETE_MEMBER] : ["members.update", PERMS.UPDATE_MEMBER])) return;
  if (method === "GET") {
    if (!await verifyPermission(req, res, ["members.view", PERMS.VIEW_MEMBERS])) return;
    if (id && !req.query.limit) {
      const member = await prisma.member.findUnique({
        where: { id },
        include: {
          revenueCollections: {
            where: { category: "Membership Fee", isDeleted: false },
            orderBy: { eventDate: "desc" },
            include: { bankAccount: true }
          }
        }
      });
      if (!member) {
        return res.status(404).json({ error: { message: "Member not found", status: 404 } });
      }
      await backfillMemberNos([member]);
      return res.status(200).json({ status: 200, data: enrichMemberFinancials(member) });
    }
    const { limit = "100", page = "1" } = req.query;
    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 100;
    const skip = (pageNum - 1) * limitNum;
    const whereClause = getDeletedFilter(req.query);
    const [members, total] = await Promise.all([
      prisma.member.findMany({
        where: whereClause,
        include: {
          revenueCollections: {
            where: { category: "Membership Fee", isDeleted: false },
            select: { id: true, receiptNo: true, amount: true, paymentMethod: true, eventDate: true, status: true, remarks: true }
          }
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limitNum
      }),
      prisma.member.count({ where: whereClause })
    ]);
    await backfillMemberNos(members);
    const enriched = members.map(enrichMemberFinancials);
    return res.status(200).json({ status: 200, data: enriched, meta: { total, page: pageNum, limit: limitNum } });
  }
  if (method === "PUT" || method === "POST" || method === "PATCH") {
    if (action === "restore") {
      if (!await isSuperAdmin(req)) {
        return res.status(403).json({ error: { message: "Forbidden: Only Super Admin can restore records", status: 403 } });
      }
      const targetId = id || req.body?.id;
      if (!targetId) {
        return res.status(400).json({ error: { message: "Member ID is required", status: 400 } });
      }
      const existing = await prisma.member.findUnique({ where: { id: targetId } });
      if (!existing) {
        return res.status(404).json({ error: { message: "Member not found", status: 404 } });
      }
      const restored = await prisma.member.update({
        where: { id: targetId },
        data: { isDeleted: false, deletedAt: null, deletedBy: null }
      });
      await logAudit(req.user.id, "Restore Member", "MEMBER", existing, restored, req.headers["x-forwarded-for"], req.headers["user-agent"]);
      return res.status(200).json({ status: 200, message: "Member restored successfully", data: restored });
    }
  }
  if (method === "POST") {
    if (!await verifyPermission(req, res, ["members.create", PERMS.CREATE_MEMBER])) return;
    const validated = createMemberSchema.parse(req.body);
    let {
      memberNo,
      fullName,
      fatherName,
      cnic,
      dob,
      address,
      mobile,
      email,
      city,
      area,
      ghamName,
      education,
      profession,
      company,
      doi,
      slipNumber,
      photoUrl,
      cnicFrontUrl,
      cnicBackUrl,
      isActive,
      membershipType,
      feeAmount,
      startDate,
      expiryDate,
      initialPayment,
      paymentMethod,
      bankAccountId,
      chequeNumber
    } = validated;
    logger.info({ photoUrl, cnicFrontUrl, cnicBackUrl }, "Saving new member with image URLs");
    if (slipNumber && String(slipNumber).trim()) {
      assertSlipNoAvailable(slipNumber, await collectUsedSlipNos(prisma), "entry");
    }
    let newMember;
    let cnicToUse = cnic || null;
    for (let attempt = 1; ; attempt++) {
      const memberNoToUse = memberNo && String(memberNo).trim() || await nextMemberNo(attempt - 1);
      try {
        newMember = await prisma.member.create({
          data: {
            memberNo: memberNoToUse,
            fullName,
            fatherName: fatherName || null,
            ...cnicToUse ? { cnic: cnicToUse } : {},
            dob: dob || null,
            address: address || null,
            mobile: mobile || null,
            email: email || null,
            city: city || null,
            area: area || null,
            ghamName: ghamName || null,
            education: education || null,
            profession: profession || null,
            company: company || null,
            doi: doi || null,
            slipNumber: slipNumber || null,
            photoUrl: photoUrl || null,
            cnicFrontUrl: cnicFrontUrl || null,
            cnicBackUrl: cnicBackUrl || null,
            isActive: isActive !== void 0 ? Boolean(isActive) : true,
            membershipType: membershipType || "Regular",
            feeAmount: feeAmount !== void 0 ? feeAmount : 300,
            startDate: startDate || null,
            expiryDate: expiryDate || null
          }
        });
        break;
      } catch (err) {
        const conflictTarget = uniqueConflictTarget(err);
        if (isUniqueViolation(err) && attempt < 25) {
          const purged = await purgeSoftDeletedMemberConflict(conflictTarget, memberNoToUse, cnicToUse);
          if (purged) continue;
          if (conflictTarget.includes("memberNo") && !memberNo) {
            continue;
          }
          if (conflictTarget.includes("cnic")) {
            if (cnicToUse) {
              cnicToUse = null;
            } else {
              await ensureSparseCnicIndex();
            }
            continue;
          }
        }
        if (isUniqueViolation(err)) {
          const friendlyField = conflictTarget.includes("memberNo") ? "membership number" : conflictTarget.includes("cnic") ? "CNIC" : conflictTarget || "field";
          return res.status(400).json({ error: { message: `A member with this ${friendlyField} already exists.`, status: 400 } });
        }
        throw err;
      }
    }
    let initialCollection = null;
    const paymentAmount = Number(initialPayment || 0);
    if (paymentAmount > 0) {
      try {
        let debitAccountId = null;
        const methodType = paymentMethod || "CASH";
        if (methodType === "CASH") {
          const cashAccount = await AccountingService.ensureCashInHandAccount(prisma);
          debitAccountId = cashAccount.id;
        } else {
          debitAccountId = bankAccountId || null;
        }
        const incomeAccount = await prisma.account.findFirst({
          where: {
            accountType: { name: { in: ["Revenue", "Income"], mode: "insensitive" } },
            accountName: { contains: "Membership", mode: "insensitive" },
            isLocked: false,
            children: { none: {} }
          },
          orderBy: { glCode: "asc" }
        });
        const accountingTxOptions = { maxWait: 1e4, timeout: 3e4 };
        initialCollection = await prisma.$transaction(async (tx) => {
          let journalEntryId = null;
          if (incomeAccount && debitAccountId) {
            const count = await tx.revenueCollection.count({ where: { category: "Membership Fee" } });
            const refNo = count + 1;
            const postingResult = await AccountingService.postReceipt(tx, {
              amount: paymentAmount,
              cashOrBankAccountId: debitAccountId,
              incomeAccountId: incomeAccount.id,
              reference: slipNumber ? `SLIP-${slipNumber}` : `MEM-${refNo}`,
              description: `Membership Fee Receipt from ${newMember.fullName} (${newMember.memberNo})`,
              module: "Membership Fee",
              voucherType: "BR",
              postedBy: req.user.id,
              postingDate: startDate ? new Date(startDate) : /* @__PURE__ */ new Date(),
              ipAddress: req.headers["x-forwarded-for"],
              userAgent: req.headers["user-agent"]
            });
            journalEntryId = postingResult.journalEntry.id;
          }
          const lastCollection = await tx.revenueCollection.findFirst({
            orderBy: { receiptNo: "desc" },
            select: { receiptNo: true }
          });
          const receiptNo = (lastCollection?.receiptNo || 0) + 1;
          return await tx.revenueCollection.create({
            data: {
              category: "Membership Fee",
              receiptNo,
              memberId: newMember.id,
              title: newMember.fullName,
              subTitle: newMember.memberNo || null,
              mobile: newMember.mobile || null,
              destination: newMember.address || null,
              eventDate: startDate ? new Date(startDate) : /* @__PURE__ */ new Date(),
              amount: paymentAmount,
              paymentMethod: methodType,
              bankAccountId: bankAccountId || null,
              chequeNumber: chequeNumber || (slipNumber ? `SLIP-${slipNumber}` : null),
              status: journalEntryId ? "POSTED" : "Confirmed",
              remarks: [slipNumber ? `SLIP #: ${slipNumber}` : null, "Initial membership fee payment on registration"].filter(Boolean).join(" | "),
              journalEntryId,
              createdById: req.user.id
            }
          });
        }, accountingTxOptions);
        logger.info({ memberId: newMember.id, receiptNo: initialCollection.receiptNo }, "Initial membership fee recorded and posted");
      } catch (payErr) {
        logger.error({ err: payErr, memberId: newMember.id }, "Failed to record initial fee payment during member registration");
      }
    }
    logger.info({ memberId: newMember.id, memberNo: newMember.memberNo, photoUrl: newMember.photoUrl }, "Member saved to database successfully");
    await logAudit(req.user.id, "Register Member", "MEMBER", null, newMember, req.headers["x-forwarded-for"], req.headers["user-agent"]);
    const fullMember = await prisma.member.findUnique({
      where: { id: newMember.id },
      include: {
        revenueCollections: {
          where: { category: "Membership Fee", isDeleted: false },
          orderBy: { eventDate: "desc" },
          include: { bankAccount: true }
        }
      }
    });
    return res.status(201).json({ status: 201, data: enrichMemberFinancials(fullMember || newMember) });
  }
  if (method === "PUT") {
    if (!await verifyPermission(req, res, ["members.update", PERMS.UPDATE_MEMBER])) return;
    if (!id) {
      return res.status(400).json({ error: { message: "Member ID is required", status: 400 } });
    }
    const existingMember = await prisma.member.findUnique({ where: { id } });
    if (!existingMember) {
      return res.status(404).json({ error: { message: "Member not found", status: 404 } });
    }
    const validated = updateMemberSchema.parse(req.body);
    let {
      memberNo,
      fullName,
      fatherName,
      cnic,
      dob,
      address,
      mobile,
      email,
      city,
      area,
      ghamName,
      education,
      profession,
      company,
      doi,
      slipNumber,
      photoUrl,
      cnicFrontUrl,
      cnicBackUrl,
      isActive,
      membershipType,
      feeAmount,
      startDate,
      expiryDate
    } = validated;
    if (fullName !== void 0 && !String(fullName).trim()) {
      return res.status(400).json({ error: { message: "Full Member Name is required", status: 400 } });
    }
    if (fatherName !== void 0 && fatherName !== "" && !/^[a-zA-Z\s.-]{2,80}$/.test(String(fatherName))) {
      return res.status(400).json({ error: { message: "Father name can only contain letters, spaces, hyphens, and dots", status: 400 } });
    }
    if (cnic !== void 0 && cnic !== "" && !/^\d{13}$/.test(String(cnic))) {
      return res.status(400).json({ error: { message: "CNIC must contain exactly 13 digits", status: 400 } });
    }
    if (mobile !== void 0 && mobile !== "" && !/^\d{11}$/.test(String(mobile))) {
      return res.status(400).json({ error: { message: "Mobile number must contain exactly 11 digits", status: 400 } });
    }
    if (email !== void 0 && email !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) {
      return res.status(400).json({ error: { message: "Email address is invalid", status: 400 } });
    }
    if (address !== void 0 && address !== "" && !/^[a-zA-Z0-9\s.,#/-]{3,200}$/.test(String(address))) {
      return res.status(400).json({ error: { message: "Address contains unsupported characters", status: 400 } });
    }
    if (city !== void 0 && city !== "" && !/^[a-zA-Z\s.-]{2,80}$/.test(String(city))) {
      return res.status(400).json({ error: { message: "City can only contain letters, spaces, hyphens, and dots", status: 400 } });
    }
    if (area !== void 0 && area !== "" && !/^[a-zA-Z\s.-]{2,80}$/.test(String(area))) {
      return res.status(400).json({ error: { message: "Area can only contain letters, spaces, hyphens, and dots", status: 400 } });
    }
    if (ghamName !== void 0 && ghamName !== "" && !/^[a-zA-Z\s.-]{2,80}$/.test(String(ghamName))) {
      return res.status(400).json({ error: { message: "Gham name can only contain letters, spaces, hyphens, and dots", status: 400 } });
    }
    for (const [field, value] of [["photoUrl", photoUrl], ["cnicFrontUrl", cnicFrontUrl], ["cnicBackUrl", cnicBackUrl]]) {
      if (value && String(value).startsWith("data:")) {
        return res.status(400).json({ error: { message: `${field}: send a URL, not a Base64 image. Use /api/v1/upload first.`, status: 400 } });
      }
    }
    logger.info({ memberId: id, photoUrl, cnicFrontUrl, cnicBackUrl }, "Updating member with image URLs");
    if (!existingMember.memberNo) {
      existingMember.memberNo = await assignMemberNo(id);
    }
    if (slipNumber !== void 0 && slipNumber !== null && String(slipNumber).trim()) {
      const ownOldNorm = normalizeSlipNo(existingMember.slipNumber);
      const usedSlips = (await collectUsedSlipNos(prisma)).filter((s) => s !== ownOldNorm);
      assertSlipNoAvailable(slipNumber, usedSlips, "entry");
    }
    const updatedMember = await prisma.member.update({
      where: { id },
      data: {
        fullName: fullName || void 0,
        fatherName: fatherName !== void 0 ? fatherName || null : void 0,
        cnic: cnic !== void 0 ? cnic || null : void 0,
        dob: dob !== void 0 ? dob || null : void 0,
        address: address !== void 0 ? address || null : void 0,
        mobile: mobile !== void 0 ? mobile || null : void 0,
        email: email !== void 0 ? email || null : void 0,
        city: city !== void 0 ? city || null : void 0,
        area: area !== void 0 ? area || null : void 0,
        ghamName: ghamName !== void 0 ? ghamName || null : void 0,
        education: education !== void 0 ? education || null : void 0,
        profession: profession !== void 0 ? profession || null : void 0,
        company: company !== void 0 ? company || null : void 0,
        doi: doi !== void 0 ? doi || null : void 0,
        slipNumber: slipNumber !== void 0 ? slipNumber || null : void 0,
        photoUrl: photoUrl !== void 0 ? photoUrl || null : void 0,
        cnicFrontUrl: cnicFrontUrl !== void 0 ? cnicFrontUrl || null : void 0,
        cnicBackUrl: cnicBackUrl !== void 0 ? cnicBackUrl || null : void 0,
        isActive: isActive !== void 0 ? Boolean(isActive) : void 0,
        membershipType: membershipType !== void 0 ? membershipType || null : void 0,
        feeAmount: feeAmount !== void 0 ? feeAmount : void 0,
        startDate: startDate !== void 0 ? startDate || null : void 0,
        expiryDate: expiryDate !== void 0 ? expiryDate || null : void 0
      },
      include: {
        revenueCollections: {
          where: { category: "Membership Fee", isDeleted: false },
          orderBy: { eventDate: "desc" },
          include: { bankAccount: true }
        }
      }
    });
    if (fullName || mobile || address) {
      await prisma.revenueCollection.updateMany({
        where: { memberId: id },
        data: {
          title: fullName || void 0,
          mobile: mobile !== void 0 ? mobile || null : void 0,
          destination: address !== void 0 ? address || null : void 0
        }
      }).catch(() => {
      });
    }
    logger.info({ memberId: updatedMember.id, photoUrl: updatedMember.photoUrl }, "Member updated in database successfully");
    await logAudit(req.user.id, "Update Member", "MEMBER", existingMember, updatedMember, req.headers["x-forwarded-for"], req.headers["user-agent"]);
    return res.status(200).json({ status: 200, data: enrichMemberFinancials(updatedMember) });
  }
  if (method === "DELETE") {
    const isPermanent = req.query.permanent === "true" || req.query.action === "permanent_delete" || req.body?.permanent === true;
    if (isPermanent && !await isSuperAdmin(req)) {
      return res.status(403).json({ error: { message: "Forbidden: Only Super Admin can permanently delete records", status: 403 } });
    }
    if (!await verifyPermission(req, res, ["members.delete", PERMS.DELETE_MEMBER])) return;
    const idsRaw = req.body?.ids || req.body?.id || req.query.ids || req.query.id;
    if (!idsRaw) {
      return res.status(400).json({ error: { message: "Member ID(s) required", status: 400 } });
    }
    const ids = Array.isArray(idsRaw) ? idsRaw.map(String) : String(idsRaw).split(",").map((s) => s.trim()).filter(Boolean);
    await prisma.$transaction(async (tx) => {
      if (isPermanent) {
        await tx.familyRelationship.deleteMany({
          where: { OR: [{ memberId: { in: ids } }, { relatedMemberId: { in: ids } }] }
        });
        await tx.zakatCard.deleteMany({
          where: { memberId: { in: ids } }
        });
        await tx.member.deleteMany({
          where: { id: { in: ids } }
        });
      } else {
        await tx.familyRelationship.updateMany({
          where: { OR: [{ memberId: { in: ids } }, { relatedMemberId: { in: ids } }], isDeleted: false },
          data: { isDeleted: true, deletedAt: /* @__PURE__ */ new Date(), deletedBy: req.user.id }
        });
        await tx.member.updateMany({
          where: { id: { in: ids } },
          data: { isDeleted: true, deletedAt: /* @__PURE__ */ new Date(), deletedBy: req.user.id }
        });
      }
    });
    await logAudit(req.user.id, isPermanent ? "Permanent Delete Member" : "Delete Member(s)", "MEMBER", { ids }, null, req.headers["x-forwarded-for"], req.headers["user-agent"]);
    return res.status(200).json({ status: 200, message: `Successfully deleted ${ids.length} member(s)` });
  }
  return res.status(405).json({ error: { message: "Method not allowed", status: 405 } });
});
export {
  members_default as default,
  enrichMemberFinancials
};
