import type { VercelRequest, VercelResponse } from '@vercel/node';
import { makeHandler } from '../_utils/handler.js';
import { verifyAuth, AuthenticatedRequest } from '../_middlewares/auth.middleware.js';
import { prisma } from '../_prisma.js';
import { logAudit } from '../_utils/audit.js';
import { loadPermissions } from '../_services/permission.service.js';
import { PERMS } from '../_constants/permissions.js';
import { isSuperAdmin, isAdminOrAbove, getDeletedFilter } from '../_utils/soft-delete.js';
import { AccountingService } from '../_services/accounting.service.js';

/**
 * Find or create a Level 2 PARENT expense account under 4000000 (EXPENSES)
 * matching the given category name.
 */
async function ensureExpenseParentAccount(tx: any, categoryName: string) {
  const cleanCategory = categoryName.trim().toUpperCase();
  const mainExpense = await tx.account.findFirst({
    where: { glCode: '4000000', isDeleted: false },
  });
  if (!mainExpense) {
    throw new Error('Main EXPENSES account (4000000) was not found');
  }

  let parentAcc = await tx.account.findFirst({
    where: {
      accountLevel: 'PARENT',
      isDeleted: false,
      parentId: mainExpense.id,
      accountName: { equals: cleanCategory, mode: 'insensitive' },
    },
  });

  if (!parentAcc && mainExpense) {
    const allExpenseAccounts = await tx.account.findMany({
      where: { glCode: { startsWith: '4' } },
      select: { glCode: true },
    });
    const usedCodes = new Set(allExpenseAccounts.map((a: { glCode: string }) => a.glCode));
    let prefix = 401;
    for (const a of allExpenseAccounts) {
      if (/^4\d{2}0100$/.test(a.glCode)) {
        const p = parseInt(a.glCode.slice(0, 3), 10);
        if (p >= prefix && p < 499) prefix = p + 1;
      }
    }
    let nextParentCode = `${prefix}0100`;
    while (usedCodes.has(nextParentCode) && prefix < 499) {
      prefix += 1;
      nextParentCode = `${prefix}0100`;
    }

    parentAcc = await tx.account.create({
      data: {
        glCode: nextParentCode,
        accountName: cleanCategory,
        accountLevel: 'PARENT',
        parentId: mainExpense.id,
        accountTypeId: mainExpense.accountTypeId,
        detailType: 'Header',
        description: `${cleanCategory} expenses`,
        currency: 'PKR',
        subsidiary: ['Global'],
        initialBalance: 0,
        currentBalance: 0,
        isLocked: false,
        isSystemDefined: false,
        isDeleted: false,
      },
    });
  }

  return { parentAcc, mainExpense, cleanCategory };
}

async function canCreateExpenseHead(userId: string, userPerms: Set<string>) {
  if (userPerms.has(PERMS.MANAGE_EXPENSE_HEADS)) return true;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: { select: { name: true } } },
  });
  return user?.role?.name.toLowerCase().includes('accountant') === true;
}

export default makeHandler(async (req: AuthenticatedRequest, res: VercelResponse) => {
  const authenticated = await verifyAuth(req, res);
  if (!authenticated || !req.user) return;

  const { method } = req;
  const id = req.query.id as string;
  const action = (req.query.action || req.body?.action) as string;

  if (method === 'GET') {
    await AccountingService.ensureRequiredExpenseCategories(prisma);
    const dbExpenseHeads = await prisma.expenseHead.findMany({
      where: getDeletedFilter(req.query),
      orderBy: { name: 'asc' },
      include: {
        account: true,
      },
    });
    return res.status(200).json({ status: 200, data: dbExpenseHeads });
  }

  const userPerms = await loadPermissions(req);
  const checkPerm = (perm: string) => userPerms.has(perm);

  if (method === 'PUT' || method === 'POST') {
    if (action === 'restore') {
      if (!await isSuperAdmin(req)) {
        return res.status(403).json({ error: { message: 'Forbidden: Only Super Admin can restore records', status: 403 } });
      }
      if (!id) {
        return res.status(400).json({ error: { message: 'Expense Head ID is required', status: 400 } });
      }
      const existing = await prisma.expenseHead.findUnique({ where: { id } });
      if (!existing) {
        return res.status(404).json({ error: { message: 'Expense Head not found', status: 404 } });
      }
      const restored = await prisma.expenseHead.update({
        where: { id },
        data: { isDeleted: false, deletedAt: null, deletedBy: null }
      });
      await logAudit(req.user.id, 'Restore Expense Head', 'EXPENSE', existing, restored, req.headers['x-forwarded-for'] as string, req.headers['user-agent']);
      return res.status(200).json({ status: 200, message: 'Expense Head restored successfully', data: restored });
    }
  }

  if (method === 'POST') {
    if (!await canCreateExpenseHead(req.user.id, userPerms)) {
      return res.status(403).json({ error: { message: 'Forbidden: Insufficient permissions', status: 403 } });
    }

    const { name, category, accountId, isActive } = req.body;

    if (!name || !category) {
      return res.status(400).json({ error: { message: 'Name and Category are required', status: 400 } });
    }

    const cleanName = String(name).trim();
    if (!cleanName || !String(category).trim()) {
      return res.status(400).json({ error: { message: 'Name and Category are required', status: 400 } });
    }

    const newHead = await prisma.$transaction(async (tx) => {
      const { parentAcc, mainExpense, cleanCategory } = await ensureExpenseParentAccount(tx, String(category));

      let resolvedAccountId: string | null = accountId || null;

      if (!resolvedAccountId && parentAcc) {
        const basePrefix = parentAcc.glCode.slice(0, 5);
        const siblingAccounts = await tx.account.findMany({
          where: {
            OR: [
              { parentId: parentAcc.id },
              { glCode: { startsWith: basePrefix } },
            ],
          },
          select: { glCode: true },
        });
        const usedSiblingCodes = new Set(siblingAccounts.map((a) => a.glCode));
        let nextNum = parseInt(parentAcc.glCode, 10) + 1;
        while (usedSiblingCodes.has(String(nextNum))) {
          nextNum += 1;
        }

        const subAcc = await tx.account.create({
          data: {
            glCode: String(nextNum),
            accountName: cleanName,
            accountLevel: 'SUBSIDIARY',
            parentId: parentAcc.id,
            accountTypeId: parentAcc.accountTypeId || mainExpense?.accountTypeId || null,
            detailType: 'Expense',
            description: `${cleanName} expense`,
            currency: 'PKR',
            subsidiary: ['Global'],
            initialBalance: 0,
            currentBalance: 0,
            isLocked: false,
            isSystemDefined: false,
            isDeleted: false,
          },
        });
        resolvedAccountId = subAcc.id;
      }

      return tx.expenseHead.create({
        data: {
          name: cleanName,
          category: parentAcc ? parentAcc.accountName : cleanCategory,
          accountId: resolvedAccountId,
          isActive: isActive !== undefined ? isActive : true,
        },
        include: {
          account: true,
        },
      });
    });

    await logAudit(req.user.id, 'Create Expense Head', 'EXPENSE', null, newHead, req.headers['x-forwarded-for'] as string, req.headers['user-agent']);

    return res.status(201).json({ status: 201, data: newHead });
  }

  if (method === 'PUT') {
    if (!checkPerm(PERMS.MANAGE_EXPENSE_HEADS)) {
      return res.status(403).json({ error: { message: 'Forbidden: Insufficient permissions', status: 403 } });
    }

    if (!id) {
      return res.status(400).json({ error: { message: 'Expense Head ID is required', status: 400 } });
    }

    const existingHead = await prisma.expenseHead.findUnique({ where: { id } });
    if (!existingHead) {
      return res.status(404).json({ error: { message: 'Expense Head not found', status: 404 } });
    }

    const { name, category, accountId, isActive } = req.body;

    const updatedHead = await prisma.$transaction(async (tx) => {
      let resolvedCategory = category;
      if (category !== undefined && String(category).trim()) {
        const { parentAcc, cleanCategory } = await ensureExpenseParentAccount(tx, String(category));
        resolvedCategory = parentAcc ? parentAcc.accountName : cleanCategory;
      }

      return tx.expenseHead.update({
        where: { id },
        data: {
          name: name !== undefined ? String(name).trim() : undefined,
          category: resolvedCategory,
          accountId: accountId !== undefined ? accountId || null : undefined,
          isActive: isActive !== undefined ? isActive : undefined,
        },
        include: {
          account: true,
        },
      });
    });

    await logAudit(req.user.id, 'Modify Expense Head', 'EXPENSE', existingHead, updatedHead, req.headers['x-forwarded-for'] as string, req.headers['user-agent']);

    return res.status(200).json({ status: 200, data: updatedHead });
  }

  if (method === 'DELETE') {
    const isPermanent = req.query.permanent === 'true' || req.query.action === 'permanent_delete' || req.body?.permanent === true;
    if (isPermanent) {
      if (!await isSuperAdmin(req)) {
        return res.status(403).json({ error: { message: 'Forbidden: Only Super Admin can permanently delete records', status: 403 } });
      }
      if (!id) {
        return res.status(400).json({ error: { message: 'Expense Head ID is required', status: 400 } });
      }
      const existingHead = await prisma.expenseHead.findUnique({ where: { id } });
      if (!existingHead) {
        return res.status(404).json({ error: { message: 'Expense Head not found', status: 404 } });
      }
      await prisma.expenseHead.delete({ where: { id } });
      await logAudit(req.user.id, 'Permanent Delete Expense Head', 'EXPENSE', existingHead, null, req.headers['x-forwarded-for'] as string, req.headers['user-agent']);
      return res.status(200).json({ status: 200, message: 'Expense Head permanently deleted successfully' });
    }

    if (!checkPerm(PERMS.MANAGE_EXPENSE_HEADS)) {
      return res.status(403).json({ error: { message: 'Forbidden: Insufficient permissions', status: 403 } });
    }

    if (!id) {
      return res.status(400).json({ error: { message: 'Expense Head ID is required', status: 400 } });
    }

    const existingHead = await prisma.expenseHead.findUnique({ where: { id } });
    if (!existingHead) {
      return res.status(404).json({ error: { message: 'Expense Head not found', status: 404 } });
    }

    const updated = await prisma.expenseHead.update({
      where: { id },
      data: { isDeleted: true, deletedAt: new Date(), deletedBy: req.user.id }
    });

    await logAudit(req.user.id, 'Delete Expense Head', 'EXPENSE', existingHead, updated, req.headers['x-forwarded-for'] as string, req.headers['user-agent']);

    return res.status(200).json({ status: 200, message: 'Expense Head deleted successfully' });
  }

  return res.status(405).json({ error: { message: 'Method Not Allowed', status: 405 } });
});
