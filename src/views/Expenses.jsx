import { useState, useEffect, useMemo, useRef } from 'react';
import { DateInput } from '../components/ui/DateInput';
import { useSimpleExpenseStore } from '../store/simpleExpenseStore';
import { useExpenseStore } from '../store/expenseStore';
import { useCoaStore } from '../store/coaStore';
import { useAuthStore } from '../store/authStore';
import { useJournalStore, calculateAccountBalances } from '../store/journalStore';
import { showToast } from '../components/ui/Toast';
import { MinusCircle, Search, X, CheckCircle2, TrendingDown, Building2, Banknote, Edit, Trash2, Printer, Upload, Download } from 'lucide-react';
import { useConfirm } from '../components/ui/ConfirmationModal';
import { paymentMethodLabel } from '../constants/paymentMethods';
import { VoucherSlipModal } from '../components/common/VoucherSlipModal';
import { resolveVoucherRecipientDetails } from '../utils/voucherRecipientResolver';
import { PhoneInput } from '../components/ui/PhoneInput';
import { CNICInput } from '../components/ui/CNICInput';
import { formatDateDDMMYYYY, getLocalDateString, formatDateToInput } from '../utils/dateUtils';
import { isGenuineBankAccount } from '../utils/accountFilters';
import * as XLSX from 'xlsx';

const getImportValue = (row, keys) => {
  const entries = Object.entries(row || {});
  for (const key of keys) {
    const match = entries.find(([name]) => name.trim().toLowerCase() === key.toLowerCase());
    if (match && match[1] !== undefined && match[1] !== null && String(match[1]).trim() !== '') {
      return match[1];
    }
  }
  return '';
};

const parseExpenseImportDate = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  if (typeof value === 'number') {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed?.y || !parsed?.m || !parsed?.d) return '';
    return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
  }
  const text = String(value || '').trim();
  if (!text) return '';
  const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
};

const normalizeImportText = (value) => String(value || '').trim().toLowerCase();

const EXPENSE_EXPORT_COLUMNS = [
  'Date', 'Slip #', 'Expense Head', 'Paid To', 'Description',
  'Payment Method', 'Bank Account', 'Reference', 'Amount'
];

function ExpenseModal({ isOpen, onClose, onSave, expenseHeads, accounts, editingExpense, expenses }) {
  const { journals } = useJournalStore();
  const [form, setForm] = useState({ date: getLocalDateString(new Date()), slipNo: '', expenseHeadId: '', paidTo: '', fatherName: '', cnic: '', mobile: '', description: '', amount: '', paymentMethod: 'CASH', bankAccountId: '', reference: '' });
  const [selectedCategory, setSelectedCategory] = useState('');
  const [subType, setSubType] = useState('Repair');
  const [customSubType, setCustomSubType] = useState('');
  const [selectedHallName, setSelectedHallName] = useState('Bagh-e-Hajiani Garden');

  // Dynamic Expense Parent Categories from COA Level 2 PARENT accounts (4010100..4180100)
  const parentCategories = (accounts || [])
    .filter(acc =>
      (acc.type === 'Expense' || acc.accountTypeName === 'EXPENSE' || (acc.accountType?.name || '').toUpperCase() === 'EXPENSE') &&
      acc.level === 'PARENT' &&
      !acc.isDeleted
    )
    .sort((a, b) => (a.code || '').localeCompare(b.code || ''));

  const filteredHeads = selectedCategory
    ? expenseHeads
        .filter(h => h.isActive && (h.category || '').toUpperCase() === selectedCategory.toUpperCase())
        .sort((a, b) => (a.account?.glCode || a.name || '').localeCompare(b.account?.glCode || b.name || ''))
    : [];

  useEffect(() => {
    if (isOpen) {
      if (editingExpense) {
        const head = expenseHeads.find(h => h.id === editingExpense.expenseHeadId);
        const headName = head ? head.name : '';
        const isBusOrGen = headName === 'Bus Expense' || headName === 'Generator Expense' || headName === 'Bus repair' || headName === 'Generator repair';
        const isHall = headName === 'Hall Expense' || headName === 'Hall repair' || headName === 'Hall Repairs';
        
        let initialSubType = 'Repair';
        let initialCustomSubType = '';
        let initialHallName = 'Bagh-e-Hajiani Garden';
        let extraDesc = editingExpense.description || '';
        
        if (isBusOrGen && editingExpense.description) {
          const normalizedHeadName = headName.toLowerCase().includes('bus') ? 'Bus Expense' : 'Generator Expense';
          const possiblePrefixes = [
            `${headName} - `,
            `${normalizedHeadName} - `,
            `Bus repair - `,
            `Generator repair - `
          ];
          
          let prefixFound = false;
          for (const prefix of possiblePrefixes) {
            if (editingExpense.description.startsWith(prefix)) {
              const rest = editingExpense.description.slice(prefix.length);
              const colonIndex = rest.indexOf(': ');
              let typeVal = rest;
              let customVal = '';
              if (colonIndex !== -1) {
                typeVal = rest.substring(0, colonIndex);
                extraDesc = rest.substring(colonIndex + 2);
              } else {
                extraDesc = '';
              }
              
              if (['Repair', 'Maintenance', 'Fuel'].includes(typeVal)) {
                initialSubType = typeVal;
              } else {
                initialSubType = 'Other';
                initialCustomSubType = typeVal;
              }
              prefixFound = true;
              break;
            }
          }
        } else if (isHall && editingExpense.description) {
          if (editingExpense.description.startsWith('Hall Expense - ')) {
            const rest = editingExpense.description.slice('Hall Expense - '.length);
            const parts = rest.split(' - ');
            if (parts.length >= 2) {
              initialHallName = parts[0];
              const remaining = parts.slice(1).join(' - ');
              const colonIndex = remaining.indexOf(': ');
              let typeVal = remaining;
              if (colonIndex !== -1) {
                typeVal = remaining.substring(0, colonIndex);
                extraDesc = remaining.substring(colonIndex + 2);
              } else {
                extraDesc = '';
              }

              if (typeVal.startsWith('Other (') && typeVal.endsWith(')')) {
                initialSubType = 'Other';
                initialCustomSubType = typeVal.slice(7, -1);
              } else if (['Repair', 'Maintenance', 'Catering', 'Lighting', 'Decoration', 'Sound System', 'Cleaning', 'Security'].includes(typeVal)) {
                initialSubType = typeVal;
              } else {
                initialSubType = 'Other';
                initialCustomSubType = typeVal;
              }
            }
          }
        }
        
        const resolvedRec = resolveVoucherRecipientDetails(editingExpense);
        const extractedSlipNo = resolvedRec.slipNo !== '-' ? resolvedRec.slipNo : '';
        const cleanDesc = (extraDesc || '').replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').replace(/^SLIP\s*#\s*:?\s*[^|]+\s*\|\s*/gi, '').trim();
        const cleanRef = (editingExpense.reference || '').replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').replace(/^SLIP\s*#\s*:?\s*[^|]+\s*\|\s*/gi, '').trim();

        setForm({
          date: formatDateToInput(editingExpense.date || new Date()),
          slipNo: extractedSlipNo,
          expenseHeadId: editingExpense.expenseHeadId || '',
          paidTo: editingExpense.paidTo || '',
          fatherName: editingExpense.fatherName || '',
          cnic: editingExpense.cnic || '',
          mobile: editingExpense.mobile || '',
          description: cleanDesc,
          amount: editingExpense.amount !== undefined ? editingExpense.amount.toString() : '',
          paymentMethod: editingExpense.paymentMethod || 'CASH',
          bankAccountId: editingExpense.bankAccountId || '',
          reference: cleanRef
        });
        setSelectedCategory(head?.category || '');
        setSubType(initialSubType);
        setCustomSubType(initialCustomSubType);
        setSelectedHallName(initialHallName);
      } else {
        setForm({ date: getLocalDateString(new Date()), slipNo: '', expenseHeadId: '', paidTo: '', fatherName: '', cnic: '', mobile: '', description: '', amount: '', paymentMethod: 'CASH', bankAccountId: '', reference: '' });
        setSelectedCategory('');
        setSubType('Repair');
        setCustomSubType('');
        setSelectedHallName('Bagh-e-Hajiani Garden');
      }
    }
  }, [isOpen, editingExpense, expenseHeads]);

  if (!isOpen) return null;

  const handleSave = () => {
    if (!form.expenseHeadId || !form.amount || !form.date) return;
    const val = Number(form.amount);
    if (val <= 0) {
      showToast('Amount must be a positive number.', 'warning');
      return;
    }

    const selectedHead = expenseHeads.find(h => h.id === form.expenseHeadId);
    const selectedHeadName = selectedHead ? selectedHead.name : '';
    const isBusOrGen = selectedHeadName === 'Bus Expense' || selectedHeadName === 'Generator Expense' || selectedHeadName === 'Bus repair' || selectedHeadName === 'Generator repair';
    const isHall = selectedHeadName === 'Hall Expense' || selectedHeadName === 'Hall repair' || selectedHeadName === 'Hall Repairs';
    
    let finalDescription = form.description;
    if (isBusOrGen) {
      const typeLabel = subType === 'Other' ? customSubType.trim() : subType;
      if (!typeLabel) {
        showToast('Please specify the expense type.', 'warning');
        return;
      }
      const categoryLabel = selectedHeadName.toLowerCase().includes('bus') ? 'Bus Expense' : 'Generator Expense';
      finalDescription = `${categoryLabel} - ${typeLabel}${form.description ? `: ${form.description}` : ''}`;
    } else if (isHall) {
      const typeLabel = subType === 'Other' ? `Other (${customSubType.trim()})` : subType;
      if (!typeLabel) {
        showToast('Please specify the expense type.', 'warning');
        return;
      }
      finalDescription = `Hall Expense - ${selectedHallName} - ${typeLabel}${form.description ? `: ${form.description}` : ''}`;
    }

    const { localBalances } = calculateAccountBalances(accounts, journals, 'Global');
    let avail = 0;
    let accName = 'selected account';
    if (form.paymentMethod === 'BANK' && form.bankAccountId) {
      const bankAcc = accounts.find(a => a.id === form.bankAccountId);
      if (bankAcc) {
        avail = bankAcc.currentBalance !== undefined && bankAcc.currentBalance !== null && !isNaN(Number(bankAcc.currentBalance))
          ? Number(bankAcc.currentBalance)
          : (localBalances[bankAcc.code] !== undefined ? localBalances[bankAcc.code] : (bankAcc.initialBalance || 0));
        accName = bankAcc.name;
      }
    } else {
      const cashAcc = accounts.find(a => a.type === 'Asset' && (a.detailType === 'Cash' || (a.name || '').toLowerCase().includes('cash')));
      if (cashAcc) {
        avail = cashAcc.currentBalance !== undefined && cashAcc.currentBalance !== null && !isNaN(Number(cashAcc.currentBalance))
          ? Number(cashAcc.currentBalance)
          : (localBalances[cashAcc.code] !== undefined ? localBalances[cashAcc.code] : (cashAcc.initialBalance || 0));
        accName = cashAcc.name;
      }
    }

    if (val > avail) {
      showToast(`Cannot record expense: Amount (Rs. ${val.toLocaleString()}) exceeds available balance (Rs. ${avail.toLocaleString()}) in ${accName}.`, 'error');
      return;
    }

    const trimmedSlip = (form.slipNo || '').trim();
    if (trimmedSlip) {
      const slipTaken = (expenses || []).some(e => {
        if (editingExpense && e.id === editingExpense.id) return false;
        const existingSlip = resolveVoucherRecipientDetails(e).slipNo;
        return existingSlip !== '-' && existingSlip.toLowerCase() === trimmedSlip.toLowerCase();
      });
      if (slipTaken) {
        showToast(`Slip # ${trimmedSlip} is already used by another expense. Please enter a different slip number.`, 'error');
        return;
      }
    }
    const finalRef = [trimmedSlip && `SLIP # ${trimmedSlip}`, form.reference].filter(Boolean).join(' | ');
    const finalDescWithSlip = [trimmedSlip && `SLIP #: ${trimmedSlip}`, finalDescription].filter(Boolean).join(' | ');

    onSave({ ...form, amount: val, reference: finalRef, description: finalDescWithSlip });
    onClose();
  };

  const bankAccounts = (accounts || []).filter(isGenuineBankAccount);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-xl rounded-2xl border border-red-900/40 bg-slate-900 shadow-2xl overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-red-950/60 border border-red-800/40 flex items-center justify-center">
              <MinusCircle className="h-4 w-4 text-red-400" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-200">{editingExpense ? 'Edit Expense' : 'Record Expense'}</h3>
              <p className="text-[11px] text-slate-500">{editingExpense ? 'Update business expense details' : 'Log a new business expense'}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-500 hover:text-slate-300">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto max-h-[70vh]">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Date *</label>
              <DateInput type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Amount (PKR) *</label>
              <input type="number" min="0" value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
                placeholder="2500" className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">1. Expense Parent Category *</label>
              <select
                value={selectedCategory}
                onChange={e => {
                  const catName = e.target.value;
                  setSelectedCategory(catName);
                  const matching = expenseHeads
                    .filter(h => h.isActive && (h.category || '').toUpperCase() === catName.toUpperCase())
                    .sort((a, b) => (a.account?.glCode || a.name || '').localeCompare(b.account?.glCode || b.name || ''));
                  setForm(f => ({ ...f, expenseHeadId: matching[0]?.id || '' }));
                }}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all"
              >
                <option value="">-- Select Parent Category --</option>
                {parentCategories.map(cat => (
                  <option key={cat.id} value={cat.name}>
                    {cat.code} - {cat.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">2. Subsidiary Account *</label>
              <select
                value={form.expenseHeadId}
                onChange={e => setForm(f => ({ ...f, expenseHeadId: e.target.value }))}
                disabled={!selectedCategory || filteredHeads.length === 0}
                className={`w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all ${!selectedCategory ? 'opacity-60 cursor-not-allowed' : ''}`}
              >
                {!selectedCategory ? (
                  <option value="">-- Select Parent Category First --</option>
                ) : filteredHeads.length === 0 ? (
                  <option value="">No subsidiary accounts under this category</option>
                ) : (
                  filteredHeads.map(h => (
                    <option key={h.id} value={h.id}>
                      {h.account?.glCode ? `${h.account.glCode} - ${h.name}` : h.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">3. SLIP #</label>
              <input
                type="text"
                value={form.slipNo}
                onChange={e => setForm(f => ({ ...f, slipNo: e.target.value }))}
                placeholder="Enter SLIP # (e.g. SLIP-001)"
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Paid To (Payee Name) *</label>
              <input type="text" value={form.paidTo} onChange={e => setForm(f => ({ ...f, paidTo: e.target.value }))}
                placeholder="e.g. Muhammad Faizan" className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Father / Husband Name</label>
              <input type="text" value={form.fatherName} onChange={e => setForm(f => ({ ...f, fatherName: e.target.value }))}
                placeholder="e.g. Abdul Ghafoor" className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">CNIC Number</label>
              <CNICInput value={form.cnic} onChange={e => setForm(f => ({ ...f, cnic: e.target.value }))}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Mobile Phone</label>
              <PhoneInput value={form.mobile} onChange={e => setForm(f => ({ ...f, mobile: e.target.value }))}
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Description</label>
            <textarea value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} rows={2}
              placeholder="e.g. Utility bill for May"
              className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
          </div>

          {(() => {
            const selectedHeadName = form.expenseHeadId ? (expenseHeads.find(h => h.id === form.expenseHeadId)?.name || '') : '';
            const isBusOrGen = selectedHeadName === 'Bus Expense' || selectedHeadName === 'Generator Expense' || selectedHeadName === 'Bus repair' || selectedHeadName === 'Generator repair';
            const isHall = selectedHeadName === 'Hall Expense' || selectedHeadName === 'Hall repair' || selectedHeadName === 'Hall Repairs';
            
            if (isBusOrGen) {
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 animate-fadeIn">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Expense Type *</label>
                    <select value={subType} onChange={e => setSubType(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all">
                      <option value="Repair">Repair</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Fuel">Fuel</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  {subType === 'Other' && (
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Specify Custom Expense Type *</label>
                      <input type="text" value={customSubType} onChange={e => setCustomSubType(e.target.value)}
                        placeholder="e.g. Battery Replacement" required
                        className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
                    </div>
                  )}
                </div>
              );
            }
            
            if (isHall) {
              return (
                <div className="space-y-4 animate-fadeIn">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Hall *</label>
                      <select value={selectedHallName} onChange={e => setSelectedHallName(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all">
                        <option value="Bagh-e-Hajiani Garden">Bagh-e-Hajiani Garden</option>
                        <option value="Sadaya Hall">Sadaya Hall</option>
                        <option value="Zakariya Hall">Zakariya Hall</option>
                        <option value="Annexy Hall">Annexy Hall</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Expense Type *</label>
                      <select value={subType} onChange={e => setSubType(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all">
                        <option value="Repair">Repair</option>
                        <option value="Maintenance">Maintenance</option>
                        <option value="Cleaning">Cleaning</option>
                        <option value="Electricity">Electricity</option>
                        <option value="Water">Water</option>
                        <option value="Gas">Gas</option>
                        <option value="Decoration">Decoration</option>
                        <option value="Furniture">Furniture</option>
                        <option value="Sound System">Sound System</option>
                        <option value="Air Conditioning">Air Conditioning</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>
                  {subType === 'Other' && (
                    <div className="max-w-md">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Specify Custom Expense Type *</label>
                      <input type="text" value={customSubType} onChange={e => setCustomSubType(e.target.value)}
                        placeholder="e.g. Glass Replacement" required
                        className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
                    </div>
                  )}
                </div>
              );
            }
            
            return null;
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Payment Method *</label>
              <select value={form.paymentMethod} onChange={e => setForm(f => ({ ...f, paymentMethod: e.target.value, bankAccountId: '', reference: '' }))} 
                className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all">
                {['CASH', 'BANK'].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            {form.paymentMethod === 'BANK' && (
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Bank Account *</label>
                <select value={form.bankAccountId} onChange={e => setForm(f => ({ ...f, bankAccountId: e.target.value }))}
                  className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all">
                  <option value="">Select Bank Account...</option>
                  {bankAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            )}
          </div>

          {form.paymentMethod === 'BANK' && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Transaction Reference</label>
              <input type="text" value={form.reference} onChange={e => setForm(f => ({ ...f, reference: e.target.value }))}
                placeholder="Cheque / Ref No" className="w-full px-3 py-2.5 rounded-lg bg-slate-800/60 border border-slate-700/60 text-slate-200 text-sm focus:border-red-600/60 transition-all" />
            </div>
          )}

        </div>
        <div className="p-4 border-t border-slate-800 bg-slate-900/50 flex justify-end gap-3 shrink-0">
          <button onClick={onClose} className="px-4 py-2 text-xs font-bold text-slate-300 hover:text-white transition-colors">Cancel</button>
          <button onClick={handleSave} disabled={!form.expenseHeadId || !form.amount}
            className="flex items-center gap-2 px-5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed">
            <CheckCircle2 className="h-4 w-4" /> {editingExpense ? 'Update Expense' : 'Save Record'}
          </button>
        </div>
      </div>
    </div>
  );
}

export const Expenses = () => {
  const { expenses, isLoading, fetchExpenses, createExpense, updateExpense, deleteExpense } = useSimpleExpenseStore();
  const canEditOrDelete = useAuthStore((s) => s.canEditOrDelete);
  const { heads: expenseHeads, fetchHeads } = useExpenseStore();
  const { accounts, fetchAccounts } = useCoaStore();
  const confirm = useConfirm();
  
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [printExpense, setPrintExpense] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [period, setPeriod] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedDay, setSelectedDay] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const importInputRef = useRef(null);

  useEffect(() => {
    fetchExpenses();
    fetchHeads();
    fetchAccounts();
  }, [fetchExpenses, fetchHeads, fetchAccounts]);

  // Month-to-month / daily / trailing-months window — mirrors the Hall Booking filter.
  const dateRange = useMemo(() => {
    if (period === 'day' && selectedDay) {
      const nextDay = new Date(`${selectedDay}T00:00:00`);
      nextDay.setDate(nextDay.getDate() + 1);
      return { startDate: selectedDay, endDate: nextDay.toISOString().slice(0, 10) };
    }
    if (period === 'month' && selectedMonth) {
      const [year, month] = selectedMonth.split('-').map(Number);
      const nextMonth = new Date(Date.UTC(year, month, 1));
      return { startDate: `${selectedMonth}-01`, endDate: nextMonth.toISOString().slice(0, 10) };
    }
    if (period === '3months' || period === '6months') {
      const monthCount = period === '3months' ? 3 : 6;
      const currentMonth = new Date();
      const start = new Date(Date.UTC(currentMonth.getFullYear(), currentMonth.getMonth() - monthCount + 1, 1));
      const end = new Date(Date.UTC(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
      return { startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
    }
    return {};
  }, [period, selectedMonth, selectedDay]);

  const periodExpenses = useMemo(() => {
    const { startDate, endDate } = dateRange;
    if (!startDate && !endDate) return expenses;
    return expenses.filter(exp => {
      const day = String(exp.date || '').slice(0, 10);
      if (!day) return false;
      if (startDate && day < startDate) return false;
      if (endDate && day >= endDate) return false;
      return true;
    });
  }, [expenses, dateRange]);

  const filteredExpenses = useMemo(() => periodExpenses.filter(exp =>
    exp.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    exp.expenseHead?.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    exp.paidTo?.toLowerCase().includes(searchTerm.toLowerCase()) ||
    exp.reference?.toLowerCase().includes(searchTerm.toLowerCase())
  ), [periodExpenses, searchTerm]);

  const monthlyTotals = useMemo(() => {
    const byMonth = new Map();
    for (const exp of filteredExpenses) {
      const monthKey = String(exp.date || '').slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(monthKey)) continue;
      const row = byMonth.get(monthKey) || { month: monthKey, total: 0, count: 0 };
      row.total += Number(exp.amount || 0);
      row.count += 1;
      byMonth.set(monthKey, row);
    }
    return Array.from(byMonth.values()).sort((a, b) => b.month.localeCompare(a.month));
  }, [filteredExpenses]);

  const handleExport = () => {
    const rows = filteredExpenses.map(expense => {
      const bankAccount = accounts.find(account => account.id === expense.bankAccountId);
      const slipNo = resolveVoucherRecipientDetails(expense).slipNo;
      return {
        Date: expense.date ? String(expense.date).slice(0, 10) : '',
        'Slip #': slipNo === '-' ? '' : slipNo,
        'Expense Head': expense.expenseHead?.name || '',
        'Paid To': expense.paidTo || '',
        Description: String(expense.description || '').replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').trim(),
        'Payment Method': expense.paymentMethod || '',
        'Bank Account': bankAccount ? `${bankAccount.code || ''} ${bankAccount.name || ''}`.trim() : '',
        Reference: String(expense.reference || '').replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').trim(),
        Amount: Number(expense.amount || 0),
      };
    });
    const worksheet = rows.length
      ? XLSX.utils.json_to_sheet(rows, { header: EXPENSE_EXPORT_COLUMNS })
      : XLSX.utils.aoa_to_sheet([EXPENSE_EXPORT_COLUMNS]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Expenses');
    XLSX.writeFile(workbook, `Expenses_${new Date().toISOString().slice(0, 10)}.xlsx`);
    showToast(rows.length ? 'Exported expenses to Excel' : 'Downloaded an empty expense template', 'success');
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsImporting(true);
    try {
      if (expenseHeads.length === 0) await fetchHeads();
      if (accounts.length === 0) await fetchAccounts();
      const currentHeads = useExpenseStore.getState().heads || [];
      const currentAccounts = useCoaStore.getState().accounts || [];
      const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!firstSheet) throw new Error('The selected workbook does not contain a worksheet.');
      const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
      if (rows.length === 0) {
        showToast('The selected sheet has no expense rows to import.', 'warning');
        return;
      }

      const findHead = (rawValue) => {
        const target = normalizeImportText(rawValue);
        if (!target) return null;
        return currentHeads.find(head => head.isActive && [
          head.name,
          head.account?.glCode,
          head.account?.accountName,
        ].some(value => normalizeImportText(value) === target)) || null;
      };
      const findBankAccount = (rawValue) => {
        const target = normalizeImportText(rawValue);
        if (!target) return null;
        return currentAccounts.find(account =>
          isGenuineBankAccount(account) &&
          [account.code, account.glCode, account.name, account.accountName,
            `${account.code || account.glCode || ''} ${account.name || account.accountName || ''}`]
            .some(value => normalizeImportText(value) === target)
        ) || null;
      };

      let imported = 0;
      let skipped = 0;
      let firstFailure = '';
      for (const [index, row] of rows.entries()) {
        const date = parseExpenseImportDate(getImportValue(row, ['Date', 'Expense Date']));
        const amountText = String(getImportValue(row, ['Amount', 'Amount (PKR)'])).replace(/[^0-9.-]/g, '');
        const amount = Number(amountText);
        const head = findHead(getImportValue(row, ['Expense Head', 'Expense Head Name', 'Account']));
        const methodRaw = normalizeImportText(getImportValue(row, ['Payment Method', 'Method']));
        const methodAliases = {
          cash: 'CASH',
          'cash in hand': 'CASH',
          bank: 'BANK',
          'bank transfer': 'BANK',
        };
        const paymentMethod = methodAliases[methodRaw];
        const bankAccount = paymentMethod === 'BANK'
          ? findBankAccount(getImportValue(row, ['Bank Account', 'Bank Account Name']))
          : null;
        const slipNo = String(getImportValue(row, ['Slip #', 'Slip No', 'Slip Number'])).trim();
        const plainReference = String(getImportValue(row, ['Reference', 'Transaction Reference'])).trim()
          .replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').trim();
        const reference = [slipNo && `SLIP # ${slipNo}`, plainReference].filter(Boolean).join(' | ');

        if (!date || !Number.isFinite(amount) || amount <= 0 || !head || !paymentMethod ||
            (paymentMethod === 'BANK' && !bankAccount) || reference.length > 100) {
          skipped += 1;
          firstFailure ||= `Row ${index + 2} has a missing or unmatched date, amount, expense head, payment method, bank account, or reference.`;
          continue;
        }

        const description = String(getImportValue(row, ['Description', 'Particulars'])).trim()
          .replace(/\|?\s*SLIP\s*#\s*:?\s*[^|]+/gi, '').trim();
        const importedExpense = await createExpense({
          date,
          expenseHeadId: head.id,
          paidTo: String(getImportValue(row, ['Paid To', 'Payee'])).trim(),
          description,
          amount,
          paymentMethod,
          bankAccountId: bankAccount?.id || '',
          reference,
        });
        if (importedExpense) {
          imported += 1;
        } else {
          skipped += 1;
          firstFailure ||= `Row ${index + 2}: ${useSimpleExpenseStore.getState().error || 'Could not save this expense.'}`;
        }
      }

      showToast(
        `Imported ${imported} expense(s); skipped ${skipped} row(s).${firstFailure ? ` ${firstFailure}` : ''}`,
        skipped ? 'warning' : 'success'
      );
    } catch (error) {
      showToast(error.message || 'Failed to import expenses', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-100 tracking-tight">Expense Payments</h2>
          <p className="text-xs text-slate-500 mt-1">Manage direct business expenses and cash outflows</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={importInputRef} type="file" accept=".xlsx,.xls,.csv" onChange={handleImport} className="hidden" />
          <button type="button" onClick={() => importInputRef.current?.click()} disabled={isImporting}
            className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-bold border border-slate-700 transition-all disabled:opacity-50">
            <Upload className="h-4 w-4" /> {isImporting ? 'Importing...' : 'Import Excel'}
          </button>
          <button type="button" onClick={handleExport}
            className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-bold border border-slate-700 transition-all">
            <Download className="h-4 w-4" /> Export Excel
          </button>
          <button onClick={() => { setEditingExpense(null); setIsModalOpen(true); }} className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold shadow-lg shadow-red-900/20 transition-all active:scale-95">
            <MinusCircle className="h-4 w-4" /> Add Expense
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input type="text" placeholder="Search expenses..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-slate-900/50 border border-slate-800 text-sm text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-red-500/50 focus:ring-1 focus:ring-red-500/50 transition-all" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={period} onChange={e => setPeriod(e.target.value)}
            className="rounded-xl bg-slate-900/50 border border-slate-800 px-3 py-2.5 text-xs text-slate-300 focus:outline-none focus:border-red-500/50">
            <option value="all">All dates</option>
            <option value="month">Monthly expense</option>
            <option value="3months">Last 3 months</option>
            <option value="6months">Last 6 months</option>
            <option value="day">Daily expense</option>
          </select>
          {period === 'month' && (
            <input type="month" value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}
              className="rounded-xl bg-slate-900/50 border border-slate-800 px-3 py-2.5 text-xs text-slate-300 focus:outline-none focus:border-red-500/50" />
          )}
          {period === 'day' && (
            <DateInput type="date" value={selectedDay} onChange={e => setSelectedDay(e.target.value)}
              className="rounded-xl bg-slate-900/50 border border-slate-800 px-3 py-2.5 text-xs text-slate-300 focus:outline-none focus:border-red-500/50" />
          )}
        </div>
      </div>

      {monthlyTotals.length > 0 && (
        <div className="rounded-xl border border-slate-800/60 bg-slate-900/30 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800/80">
            <h2 className="text-sm font-bold text-slate-200">Month-wise Expense Totals</h2>
            <p className="text-[11px] text-slate-500 mt-1">Total expense amount by month. Click a month to view it.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-left">
              <thead>
                <tr className="bg-slate-950/40 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="px-5 py-3">Month</th>
                  <th className="px-5 py-3 text-right">Expenses</th>
                  <th className="px-5 py-3 text-right">Total Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {monthlyTotals.map(row => (
                  <tr key={row.month} className="text-xs text-slate-300">
                    <td className="px-5 py-3 font-semibold">
                      <button type="button" onClick={() => { setPeriod('month'); setSelectedMonth(row.month); }}
                        className="text-red-300 hover:text-red-200 hover:underline underline-offset-2">
                        {new Date(`${row.month}-01T00:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long' })}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-right">{row.count.toLocaleString()}</td>
                    <td className="px-5 py-3 text-right font-bold text-red-400">Rs {Math.round(row.total).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-800/60 bg-slate-900/30 overflow-hidden">
        {isLoading ? (
          <div className="p-8 flex justify-center"><div className="h-6 w-6 border-2 border-red-500 border-t-transparent rounded-full animate-spin" /></div>
        ) : filteredExpenses.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center text-center">
            <div className="h-12 w-12 rounded-full bg-slate-800/50 flex items-center justify-center mb-3">
              <TrendingDown className="h-6 w-6 text-slate-500" />
            </div>
            <h3 className="text-sm font-bold text-slate-300">No expense records found</h3>
            <p className="text-xs text-slate-500 mt-1">Click "Add Expense" to log a new payment.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/60 bg-slate-900/50">
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500">Date</th>
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500">SLIP #</th>
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500">Expense Head</th>
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500">Paid To & Desc</th>
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500">Method</th>
                  <th className="py-3 px-4 text-[10px] font-bold uppercase tracking-wider text-slate-500 text-right">Amount (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {filteredExpenses.map((exp) => {
                  const recInfo = resolveVoucherRecipientDetails(exp);
                  return (
                  <tr key={exp.id} className="group hover:bg-slate-800/20 transition-colors">
                    <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                      {formatDateDDMMYYYY(exp.date)}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono font-bold text-amber-400 whitespace-nowrap">
                      {recInfo.slipNo !== '-' ? recInfo.slipNo : '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="h-6 w-6 rounded bg-red-950/40 flex items-center justify-center shrink-0">
                          <TrendingDown className="h-3 w-3 text-red-400" />
                        </div>
                        <span className="text-sm font-semibold text-slate-200">{exp.expenseHead?.name || 'Unknown'}</span>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      {exp.paidTo && <span className="text-xs font-semibold text-slate-300 block">{exp.paidTo}</span>}
                      <span className="text-[11px] text-slate-500 block max-w-xs truncate">{exp.description || '-'}</span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        {exp.paymentMethod === 'BANK' ? <Building2 className="h-3.5 w-3.5 text-blue-400" /> : <Banknote className="h-3.5 w-3.5 text-red-400" />}
                        <span className="text-[10px] font-bold text-slate-300">{paymentMethodLabel(exp.paymentMethod)}</span>
                      </div>
                      {exp.reference && <p className="text-[9px] text-slate-500 mt-0.5 font-mono">{exp.reference}</p>}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-3">
                        <span className="text-sm font-mono font-bold text-red-400">
                          {exp.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </span>
                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button onClick={() => setPrintExpense(exp)}
                              className="p-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-[#C5A059] transition-colors"
                              title="Print Executive Expense Voucher">
                              <Printer className="h-3.5 w-3.5" />
                            </button>
                            {canEditOrDelete && (
                              <>
                                <button onClick={() => { setEditingExpense(exp); setIsModalOpen(true); }}
                                  className="p-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-amber-400 transition-colors"
                                  title="Edit Expense">
                                  <Edit className="h-3.5 w-3.5" />
                                </button>
                                <button onClick={async () => {
                                  await confirm({
                                    title: 'Delete Expense',
                                    description: `Are you sure you want to permanently delete this expense?`,
                                    details: {
                                      'Expense Head': exp.expenseHead?.name || '—',
                                      'Paid To': exp.paidTo || '—',
                                      'Amount': `Rs. ${exp.amount?.toLocaleString()}`,
                                      'Warning': 'This will remove the expense from the system and reverse its ledger entry.'
                                    },
                                    type: 'error',
                                    confirmLabel: 'Delete',
                                    loadingLabel: 'Deleting...',
                                    successMessage: 'Expense deleted successfully.',
                                    action: async () => {
                                      await deleteExpense(exp.id);
                                    }
                                  });
                                }}
                                  className="p-1.5 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-slate-400 hover:text-red-400 transition-colors"
                                  title="Delete Expense">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ExpenseModal 
        isOpen={isModalOpen} 
        onClose={() => { setIsModalOpen(false); setEditingExpense(null); }} 
        onSave={async (data) => {
          if (editingExpense) {
            const success = await updateExpense(editingExpense.id, data);
            if (success) { setIsModalOpen(false); setEditingExpense(null); }
          } else {
            const success = await createExpense(data);
            if (success) setIsModalOpen(false);
          }
        }}
        expenseHeads={expenseHeads}
        accounts={accounts}
        editingExpense={editingExpense}
        expenses={expenses}
      />

      {printExpense && (() => {
        const rec = resolveVoucherRecipientDetails(printExpense);
        return (
          <VoucherSlipModal
            isOpen={true}
            onClose={() => setPrintExpense(null)}
            title="EXPENSE PAYMENT VOUCHER"
            voucherNo={printExpense.id?.slice(0, 8)?.toUpperCase() || 'EXP-VOUCHER'}
            fileNo={rec.slipNo !== '-' ? `SLIP # ${rec.slipNo}` : (printExpense.reference || 'EXPENSE')}
            date={printExpense.date}
            name={rec.name !== '-' ? rec.name : ''}
            fatherName={rec.fatherName !== '-' ? rec.fatherName : ''}
            cnic={rec.cnic !== '-' ? rec.cnic : ''}
            mobile={rec.mobile !== '-' ? rec.mobile : ''}
            address={rec.address !== '-' ? rec.address : ''}
            gham={rec.gham !== '-' ? rec.gham : ''}
            paymentMethod={printExpense.paymentMethod}
            accountName={printExpense.expenseHead?.name || 'Expense Account'}
            particulars={printExpense.description || 'Expense payment disbursement'}
            amount={printExpense.amount}
            preparedBy="System Admin"
            payeeLabel="Payee Signature"
            partyLabel="Paid To"
          />
        );
      })()}
    </div>
  );
};
