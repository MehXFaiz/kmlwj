import { create } from 'zustand';
import api from '../services/api';
import { useDashboardStore } from './dashboardStore';

export const useLedgerStore = create((set, get) => ({
  ledgerData: null,
  lastFilters: {},
  isLoading: false,
  error: null,

  fetchLedger: async (filters) => {
    const activeFilters = filters !== undefined ? filters : get().lastFilters;
    set({ isLoading: true, error: null, lastFilters: activeFilters });
    try {
      const queryParams = new URLSearchParams();
      if (activeFilters.startDate) queryParams.append('startDate', activeFilters.startDate);
      if (activeFilters.endDate) queryParams.append('endDate', activeFilters.endDate);
      if (activeFilters.accountId) queryParams.append('accountId', activeFilters.accountId);
      if (activeFilters.glCode) queryParams.append('glCode', activeFilters.glCode);
      if (activeFilters.page) queryParams.append('page', activeFilters.page);
      if (activeFilters.limit) queryParams.append('limit', activeFilters.limit);

      const res = await api.get(`/api/v1/general-ledger?${queryParams.toString()}`);
      set({ ledgerData: res.data.data, isLoading: false });
    } catch (err) {
      set({ error: err.message || 'Failed to fetch ledger', isLoading: false });
    }
  },

  addLedgerEntry: async (entryData, currentFilters = {}) => {
    set({ isLoading: true, error: null });
    try {
      const res = await api.post('/api/v1/general-ledger', entryData);
      await get().fetchLedger(currentFilters);
      useDashboardStore.getState().invalidateAll();
      return { success: true, data: res.data.data };
    } catch (err) {
      const msg = err.response?.data?.error?.message || err.message || 'Failed to add GL entry';
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  deleteLedgerEntry: async (id, currentFilters = {}) => {
    set({ isLoading: true, error: null });
    try {
      await api.delete(`/api/v1/general-ledger?id=${id}`, { data: { id } });
      await get().fetchLedger(currentFilters);
      useDashboardStore.getState().invalidateAll();
      return { success: true };
    } catch (err) {
      const msg = err.response?.data?.error?.message || err.message || 'Failed to delete GL entry';
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  bulkDeleteLedgerEntries: async (ids, currentFilters = {}) => {
    set({ isLoading: true, error: null });
    try {
      await api.delete('/api/v1/general-ledger', { data: { ids } });
      await get().fetchLedger(currentFilters);
      useDashboardStore.getState().invalidateAll();
      return { success: true };
    } catch (err) {
      const msg = err.response?.data?.error?.message || err.message || 'Failed to bulk delete GL entries';
      set({ error: msg, isLoading: false });
      return { success: false, error: msg };
    }
  },

  resetLedger: () => {
    set({ ledgerData: null, error: null });
  },
}));
