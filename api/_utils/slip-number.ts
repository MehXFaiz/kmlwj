/**
 * Slip-number helpers.
 *
 * Several voucher modules let the user type a "SLIP #" free-text value that the
 * UI embeds into a reference/description string as `SLIP # <value>` (or
 * `Slip No: <value>`). These helpers pull that value back out so each module
 * (or revenue-collection category) can reject duplicate slip numbers within its
 * own scope while still allowing the same slip number in a different module or
 * category.
 */

const SLIP_PATTERN = /(?:SLIP\s*#\s*:?|Slip\s*No\s*:?)\s*([^|]+)/i;

export type SlipScope =
  | { module: 'simpleExpense'; excludeId?: string }
  | { module: 'simpleIncome'; excludeId?: string }
  | { module: 'addIncome'; excludeId?: string }
  | { module: 'revenueCollection'; category: string; excludeId?: string }
  | { module: 'pettyCash'; excludeId?: string }
  | { module: 'donation'; excludeId?: string }
  | { module: 'member'; excludeId?: string }
  | { module: 'journalEntry'; excludeId?: string };

/** Extracts the slip number embedded in a free-text reference/description. */
export function extractSlipNo(text: unknown): string | null {
  if (text === null || text === undefined) return null;
  const match = String(text).match(SLIP_PATTERN);
  if (!match) return null;
  const value = match[1].trim();
  return value ? value : null;
}

/** Normalizes a slip number for comparison (trim + lowercase). */
export function normalizeSlipNo(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed ? trimmed.toLowerCase() : null;
}

/**
 * Throws a 409 error if `incomingSlip` is already present in `existingSlips`.
 * Throwing (rather than returning a boolean) lets it work inside
 * prisma.$transaction callbacks, where makeHandler maps `err.status` onto the
 * HTTP response.
 */
export function assertSlipNoAvailable(
  incomingSlip: unknown,
  existingSlips: unknown[],
  moduleLabel: string,
): void {
  const incoming = normalizeSlipNo(incomingSlip);
  if (!incoming) return;
  const clash = existingSlips.some((slip) => normalizeSlipNo(slip) === incoming);
  if (clash) {
    throw Object.assign(
      new Error(
        `Slip # ${String(incomingSlip).trim()} is already used by another ${moduleLabel}. Please enter a different slip number.`,
      ),
      { status: 409 },
    );
  }
}

const containsSlip = { contains: 'SLIP', mode: 'insensitive' as const };

/**
 * Collects slip numbers already in use within the given module/category scope,
 * returned in normalized form. Passing `excludeId` omits the record being
 * edited so re-saving it unchanged never clashes with itself.
 */
export async function collectUsedSlipNos(client: any, scope: SlipScope): Promise<string[]> {
  const notSelf = scope.excludeId ? { id: { not: scope.excludeId } } : {};
  const slips: string[] = [];

  const addEmbedded = (...values: unknown[]) => {
    for (const value of values) {
      const slip = extractSlipNo(value);
      const normalized = normalizeSlipNo(slip);
      if (normalized) slips.push(normalized);
    }
  };

  switch (scope.module) {
    case 'simpleExpense': {
      const rows = await client.simpleExpense.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ reference: containsSlip }, { description: containsSlip }] },
        select: { reference: true, description: true },
      });
      for (const r of rows) addEmbedded(r.reference, r.description);
      break;
    }
    case 'simpleIncome': {
      const rows = await client.simpleIncome.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ reference: containsSlip }, { description: containsSlip }] },
        select: { reference: true, description: true },
      });
      for (const r of rows) addEmbedded(r.reference, r.description);
      break;
    }
    case 'addIncome': {
      const rows = await client.addIncomeRecord.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ referenceNumber: containsSlip }, { remarks: containsSlip }] },
        select: { referenceNumber: true, remarks: true },
      });
      for (const r of rows) addEmbedded(r.referenceNumber, r.remarks);
      break;
    }
    case 'revenueCollection': {
      const rows = await client.revenueCollection.findMany({
        where: { isDeleted: false, category: scope.category, ...notSelf, remarks: containsSlip },
        select: { remarks: true },
      });
      for (const r of rows) addEmbedded(r.remarks);
      break;
    }
    case 'pettyCash': {
      const rows = await client.pettyCashTransaction.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ referenceNo: containsSlip }, { narration: containsSlip }] },
        select: { referenceNo: true, narration: true },
      });
      for (const r of rows) addEmbedded(r.referenceNo, r.narration);
      break;
    }
    case 'donation': {
      const rows = await client.donationReceived.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ referenceNo: containsSlip }, { narration: containsSlip }] },
        select: { referenceNo: true, narration: true },
      });
      for (const r of rows) addEmbedded(r.referenceNo, r.narration);
      break;
    }
    case 'member': {
      const rows = await client.member.findMany({
        where: { isDeleted: false, ...notSelf, slipNumber: { not: null } },
        select: { slipNumber: true },
      });
      for (const r of rows) {
        const normalized = normalizeSlipNo(r.slipNumber);
        if (normalized) slips.push(normalized);
      }
      break;
    }
    case 'journalEntry': {
      const rows = await client.journalEntry.findMany({
        where: { isDeleted: false, ...notSelf, OR: [{ reference: containsSlip }, { description: containsSlip }] },
        select: { reference: true, description: true },
      });
      for (const r of rows) addEmbedded(r.reference, r.description);
      break;
    }
  }

  return slips;
}
