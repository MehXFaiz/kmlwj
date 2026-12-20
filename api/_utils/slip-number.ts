/**
 * Slip-number helpers.
 *
 * Several voucher modules let the user type a "SLIP #" free-text value that the
 * UI embeds into a reference/description string as `SLIP # <value>` (or
 * `Slip No: <value>`). These helpers pull that value back out so the app can
 * reject a slip number that is already used anywhere else, so no two entries
 * can ever share the same slip number.
 */

const SLIP_PATTERN = /(?:SLIP\s*#\s*:?|Slip\s*No\s*:?)\s*([^|]+)/i;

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
 * Collects every slip number already in use across all voucher modules (income,
 * expense, petty cash, donations, members and manual journal vouchers), returned
 * in normalized form. Modules assert an incoming slip against this list so the
 * same slip number can never be reused anywhere in the app.
 */
export async function collectUsedSlipNos(client: any): Promise<string[]> {
  const [expenses, incomes, addIncomes, revenueCollections, petty, donations, members, journals] = await Promise.all([
    client.simpleExpense.findMany({
      where: { isDeleted: false, OR: [{ reference: containsSlip }, { description: containsSlip }] },
      select: { reference: true, description: true },
    }),
    client.simpleIncome.findMany({
      where: { isDeleted: false, OR: [{ reference: containsSlip }, { description: containsSlip }] },
      select: { reference: true, description: true },
    }),
    client.addIncomeRecord.findMany({
      where: { isDeleted: false, OR: [{ referenceNumber: containsSlip }, { remarks: containsSlip }] },
      select: { referenceNumber: true, remarks: true },
    }),
    client.revenueCollection.findMany({
      where: { isDeleted: false, category: { not: 'Bus Booking' }, remarks: containsSlip },
      select: { remarks: true },
    }),
    client.pettyCashTransaction.findMany({
      where: { isDeleted: false, OR: [{ referenceNo: containsSlip }, { narration: containsSlip }] },
      select: { referenceNo: true, narration: true },
    }),
    client.donationReceived.findMany({
      where: { isDeleted: false, OR: [{ referenceNo: containsSlip }, { narration: containsSlip }] },
      select: { referenceNo: true, narration: true },
    }),
    client.member.findMany({
      where: { isDeleted: false, slipNumber: { not: null } },
      select: { slipNumber: true },
    }),
    client.journalEntry.findMany({
      where: { isDeleted: false, OR: [{ reference: containsSlip }, { description: containsSlip }] },
      select: { reference: true, description: true },
    }),
  ]);

  const slips: string[] = [];
  const addEmbedded = (...values: unknown[]) => {
    for (const value of values) {
      const slip = extractSlipNo(value);
      const normalized = normalizeSlipNo(slip);
      if (normalized) slips.push(normalized);
    }
  };

  for (const r of expenses) addEmbedded(r.reference, r.description);
  for (const r of incomes) addEmbedded(r.reference, r.description);
  for (const r of addIncomes) addEmbedded(r.referenceNumber, r.remarks);
  for (const r of revenueCollections) addEmbedded(r.remarks);
  for (const r of petty) addEmbedded(r.referenceNo, r.narration);
  for (const r of donations) addEmbedded(r.referenceNo, r.narration);
  for (const r of members) {
    const normalized = normalizeSlipNo(r.slipNumber);
    if (normalized) slips.push(normalized);
  }
  for (const r of journals) addEmbedded(r.reference, r.description);

  return slips;
}
