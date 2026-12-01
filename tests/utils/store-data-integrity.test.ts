import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockApi = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));

const mockInvalidateAll = vi.hoisted(() => vi.fn());

vi.mock('../../src/services/api', () => ({
  default: mockApi,
}));

vi.mock('../../src/store/dashboardStore', () => ({
  useDashboardStore: {
    getState: () => ({ invalidateAll: mockInvalidateAll }),
  },
}));

const mockAddIncomeService = vi.hoisted(() => ({
  getCategories: vi.fn(),
  getRecords: vi.fn(),
  createRecord: vi.fn(),
  updateRecord: vi.fn(),
  deleteRecord: vi.fn(),
  bulkDeleteRecords: vi.fn(),
}));

vi.mock('../../src/services/addIncomeService', () => ({
  addIncomeService: mockAddIncomeService,
}));

import { useBankVoucherStore } from '../../src/store/bankVoucherStore';
import { useLedgerStore } from '../../src/store/ledgerStore';
import { useAddIncomeStore } from '../../src/store/addIncomeStore';
import { useIncomeStore } from '../../src/store/incomeStore';
import { useSimpleExpenseStore } from '../../src/store/simpleExpenseStore';

describe('Financial Store Data Integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useBankVoucherStore.setState({ vouchers: [], lastType: 'BP,CP,BT', loading: false, error: null });
    useLedgerStore.setState({ ledgerData: null, lastFilters: {}, isLoading: false, error: null });
    useAddIncomeStore.setState({ records: [], lastParams: {}, categories: [], loading: false, error: null });
    useIncomeStore.setState({ incomes: [], isLoading: false, error: null });
    useSimpleExpenseStore.setState({ expenses: [], isLoading: false, error: null });
  });

  it('useBankVoucherStore.addVoucher preserves lastType filter (BP,CP,BT) instead of overwriting with single voucherType', async () => {
    const existingBP = { dbId: 'je-1', voucherType: 'BP', description: 'Staff Salary' };
    const existingBT = { dbId: 'je-2', voucherType: 'BT', description: 'Bank Transfer' };
    const newCP = { dbId: 'je-3', voucherType: 'CP', description: 'Hall Expense' };

    mockApi.get.mockResolvedValueOnce({ data: { data: [existingBP, existingBT] } });
    await useBankVoucherStore.getState().fetchVouchers('BP,CP,BT');
    expect(useBankVoucherStore.getState().vouchers).toHaveLength(2);

    mockApi.post.mockResolvedValueOnce({ data: { data: newCP } });
    mockApi.get.mockResolvedValueOnce({ data: { data: [newCP, existingBP, existingBT] } });

    await useBankVoucherStore.getState().addVoucher({ voucherType: 'CP', description: 'Hall Expense' });

    expect(mockApi.get).toHaveBeenLastCalledWith('/api/v1/journal-entries?type=BP,CP,BT');
    expect(useBankVoucherStore.getState().vouchers).toHaveLength(3);
  });

  it('useLedgerStore.fetchLedger() without args preserves active lastFilters', async () => {
    mockApi.get.mockResolvedValue({ data: { data: { entries: [{ id: 'l-1' }], summary: {} } } });

    await useLedgerStore.getState().fetchLedger({ accountId: 'acc-123', startDate: '2026-01-01' });
    expect(mockApi.get).toHaveBeenCalledWith('/api/v1/general-ledger?startDate=2026-01-01&accountId=acc-123');

    await useLedgerStore.getState().fetchLedger();
    expect(mockApi.get).toHaveBeenLastCalledWith('/api/v1/general-ledger?startDate=2026-01-01&accountId=acc-123');
  });

  it('useAddIncomeStore.createRecord preserves lastParams when refetching', async () => {
    const params = { categoryId: 'cat-1', page: 2, limit: 50 };
    mockAddIncomeService.getRecords.mockResolvedValue({ data: [{ id: 'inc-1' }], pagination: { total: 1, page: 2, limit: 50, totalPages: 1 } });

    await useAddIncomeStore.getState().fetchRecords(params);
    mockAddIncomeService.createRecord.mockResolvedValueOnce({ data: { id: 'inc-2' } });
    await useAddIncomeStore.getState().createRecord({ categoryId: 'cat-1', amount: 500 });

    expect(mockAddIncomeService.getRecords).toHaveBeenLastCalledWith(params);
  });

  it('useIncomeStore.createIncome prepends new income while preserving all previous incomes', async () => {
    const prev = { id: 'inc-1', amount: 1000 };
    const created = { id: 'inc-2', amount: 2000 };
    useIncomeStore.setState({ incomes: [prev] });
    mockApi.post.mockResolvedValueOnce({ data: { data: created } });

    const ok = await useIncomeStore.getState().createIncome({ revenueHeadId: 'rh-1', amount: 2000 });
    expect(ok).toBe(true);
    expect(useIncomeStore.getState().incomes).toEqual([created, prev]);
  });

  it('useSimpleExpenseStore.createExpense preserves all previous expenses on refetch', async () => {
    const prev = { id: 'exp-1', amount: 500, description: 'Staff Salary' };
    const created = { id: 'exp-2', amount: 1200, description: 'Hall Expense' };
    mockApi.post.mockResolvedValueOnce({ data: { data: created } });
    mockApi.get.mockResolvedValueOnce({ data: { data: [created, prev] } });

    const ok = await useSimpleExpenseStore.getState().createExpense({ expenseHeadId: 'eh-1', amount: 1200 });
    expect(ok).toBe(true);
    expect(useSimpleExpenseStore.getState().expenses).toEqual([created, prev]);
  });
});
