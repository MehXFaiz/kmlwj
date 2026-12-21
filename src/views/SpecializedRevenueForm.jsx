import React, { useState, useEffect, useMemo, useRef } from 'react';
import { DateInput } from '../components/ui/DateInput';
import { useNavigate, useParams, Link, useLocation } from 'react-router-dom';
import { useRevenueCollectionStore } from '../store/revenueCollectionStore';
import { useCoaStore } from '../store/coaStore';
import { useMemberStore } from '../store/memberStore';
import { PhoneInput } from '../components/ui/PhoneInput';
import {
  DollarSign, Building, Bus, Users, ChevronLeft, CheckCircle, AlertCircle,
  Save, Search, ChevronDown, Check, User, IdCard, MapPin, Phone,
  Calendar, CreditCard, Wallet, AlertTriangle
} from 'lucide-react';
import { showToast } from '../components/ui/Toast';
import { isGenuineBankAccount } from '../utils/accountFilters';
import { formatDateDDMMYYYY } from '../utils/dateUtils';

const BUS_PURPOSE_OPTIONS = [
  'Out of City',
  'Mayyat',
  'Wedding / Barat',
  'Picnic / Excursion',
  'Religious / Jamat Event',
  'Other'
];

export const SpecializedRevenueForm = ({
  category = 'Membership Fee',
  title = 'Membership Fee Collection',
  desc = 'Manage member fee contributions and annual renewals',
  titleLabel = 'Member Name',
  subTitleLabel = 'Membership ID / CNIC',
  dateLabel = 'Fee Date',
  showQty = false,
  qtyLabel = 'Head Count',
  showRate = false,
  rateLabel = 'Fee Rate',
  showDest = false,
  destLabel = 'Destination',
  backPath = '/membership-fees'
}) => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  // Determine category config based on pathname if not explicitly passed
  const isBusBooking = location.pathname.includes('bus-booking') || category === 'Bus Booking';
  const isHaqqaniDecoration = location.pathname.includes('haqqani-decoration') || category === 'Haqqani Decoration';
  const isLightsAndSounds = location.pathname.includes('lights-and-sounds') || category === 'Lights and Sounds';
  const isDebitCreditLedger = isHaqqaniDecoration || isLightsAndSounds;
  const activeCategory = isBusBooking
    ? 'Bus Booking'
    : isHaqqaniDecoration
      ? 'Haqqani Decoration'
      : isLightsAndSounds
        ? 'Lights and Sounds'
        : category;
  const activeTitle = isBusBooking
    ? 'Bus Booking Receipt'
    : isHaqqaniDecoration
      ? 'Haqqani Decoration Income'
      : isLightsAndSounds
        ? 'Lights and Sounds Income'
        : title;
  const activeDesc = isBusBooking
    ? 'Manage Jamia bus reservations, trip schedules, and ledger receipts'
    : isHaqqaniDecoration
      ? 'Manage Haqqani decoration income, debit/credit ledger entries, and balance'
      : isLightsAndSounds
        ? 'Manage Lights and Sounds income, debit/credit ledger entries, and balance'
        : desc;
  const activeTitleLabel = isBusBooking
    ? 'Booker Name'
    : isDebitCreditLedger
      ? 'Trans Description'
      : titleLabel;
  const activeSubTitleLabel = isBusBooking
    ? 'Bus / Vehicle Number'
    : isDebitCreditLedger
      ? ''
      : subTitleLabel;
  const activeDateLabel = isBusBooking
    ? 'Trip Date'
    : isDebitCreditLedger
      ? 'Date'
      : dateLabel;
  const activeShowDest = isBusBooking ? true : isDebitCreditLedger ? false : showDest;
  const activeDestLabel = isBusBooking ? 'Trip Destination' : destLabel;
  const activeShowQty = (isBusBooking || isDebitCreditLedger) ? false : showQty;
  const activeQtyLabel = (isBusBooking || isDebitCreditLedger) ? '' : qtyLabel;
  const activeShowRate = (isBusBooking || isDebitCreditLedger) ? false : showRate;
  const activeRateLabel = (isBusBooking || isDebitCreditLedger) ? '' : rateLabel;
  const activeBackPath = isBusBooking
    ? '/bus-bookings'
    : isHaqqaniDecoration
      ? '/haqqani-decoration'
      : isLightsAndSounds
        ? '/lights-and-sounds'
        : backPath;

  const { collections, fetchCollections, addCollection, updateCollection, postCollection } = useRevenueCollectionStore();
  const { flatAccounts, fetchAccountsList } = useCoaStore();
  const { members, fetchMembers } = useMemberStore();

  const isMembershipFee = activeCategory === 'Membership Fee';

  const [toast, setToast] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selectedMember, setSelectedMember] = useState(null);

  // Member dropdown state
  const [memberSearch, setMemberSearch] = useState('');
  const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);
  const memberDropdownRef = useRef(null);

  const [form, setForm] = useState({
    memberId: '',
    slipNo: '',
    title: '',
    communityType: 'Loharwada Community',
    otherCommunityName: '',
    purpose: 'Out of City',
    fatherName: '',
    husbandName: '',
    subTitle: '',
    mobile: '',
    gham: '',
    destination: '',
    dob: '',
    eventDate: new Date().toISOString().split('T')[0],
    quantity: activeShowQty ? 1 : '',
    rate: activeShowRate ? (isMembershipFee ? 500 : 300) : '',
    amount: '',
    entryType: 'CREDIT',
    paymentMethod: 'CASH',
    bankAccountId: '',
    chequeNumber: '',
    remarks: '',
    postImmediately: true
  });

  useEffect(() => {
    fetchCollections(activeCategory);
    fetchAccountsList();
    if (isMembershipFee) fetchMembers();
  }, [activeCategory, fetchCollections, fetchAccountsList, fetchMembers, isMembershipFee]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (memberDropdownRef.current && !memberDropdownRef.current.contains(e.target)) {
        setMemberDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Preselect member from URL query param if present e.g. /membership-fees/new?memberId=123
  useEffect(() => {
    if (isMembershipFee && !id && members.length > 0) {
      const searchParams = new URLSearchParams(location.search);
      const mId = searchParams.get('memberId');
      if (mId) {
        const found = members.find(m => m.id === mId || m.memberNo === mId);
        if (found) {
          handleSelectMember(found);
        }
      }
    }
  }, [isMembershipFee, id, members, location.search]);

  useEffect(() => {
    if (id && collections.length > 0) {
      const existing = collections.find(c => c.id === id);
      if (existing) {
        let extFather = existing.fatherName || '';
        let extHusband = existing.husbandName || '';
        let extGham = existing.gham || '';
        let extSlip = existing.slipNo || '';
        let extCommunityType = 'Loharwada Community';
        let extOtherCommunity = '';
        let extPurpose = existing.subTitle || 'Out of City';
        let extRemarks = existing.remarks || '';
        if (existing.remarks) {
          const sMatch = existing.remarks.match(/(?:SLIP\s*#\s*:?|Slip\s*No\s*:?)\s*([^|]+)/i);
          if (sMatch) extSlip = sMatch[1].trim();
          const cMatch = existing.remarks.match(/Community:\s*([^|]+)/i);
          if (cMatch) {
            const cVal = cMatch[1].trim();
            if (/^Loharwada Community$/i.test(cVal)) {
              extCommunityType = 'Loharwada Community';
            } else {
              extCommunityType = 'Other Community';
              extOtherCommunity = cVal;
            }
          } else if (existing.title && !/^Loharwada Community$/i.test(existing.title)) {
            extCommunityType = 'Other Community';
            extOtherCommunity = existing.title;
          }
          const pMatch = existing.remarks.match(/Purpose:\s*([^|]+)/i);
          if (pMatch) extPurpose = pMatch[1].trim();
          const fMatch = existing.remarks.match(/Father:\s*([^|]+)/i);
          if (fMatch) extFather = fMatch[1].trim();
          const hMatch = existing.remarks.match(/Husband:\s*([^|]+)/i);
          if (hMatch) extHusband = hMatch[1].trim();
          const gMatch = existing.remarks.match(/Gham:\s*([^|]+)/i);
          if (gMatch) extGham = gMatch[1].trim();
          extRemarks = existing.remarks
            .replace(/(?:SLIP\s*#\s*:?|Slip\s*No\s*:?)\s*[^|]+\s*\|?/gi, '')
            .replace(/Community:\s*[^|]+\s*\|?/gi, '')
            .replace(/Purpose:\s*[^|]+\s*\|?/gi, '')
            .replace(/Father:\s*[^|]+\s*\|?/gi, '')
            .replace(/Husband:\s*[^|]+\s*\|?/gi, '')
            .replace(/Gham:\s*[^|]+\s*\|?/gi, '')
            .trim();
        }

        setForm({
          memberId: existing.memberId || '',
          slipNo: extSlip,
          title: existing.title || '',
          communityType: extCommunityType,
          otherCommunityName: extOtherCommunity,
          purpose: extPurpose,
          fatherName: extFather,
          husbandName: extHusband,
          subTitle: existing.subTitle || '',
          mobile: existing.mobile || '',
          gham: extGham,
          destination: existing.destination || '',
          dob: existing.member?.dob || '',
          eventDate: existing.eventDate ? new Date(existing.eventDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          quantity: existing.quantity || '',
          rate: existing.rate || '',
          amount: existing.amount || '',
          entryType: existing.entryType || 'CREDIT',
          paymentMethod: existing.paymentMethod || 'CASH',
          bankAccountId: existing.bankAccountId || '',
          chequeNumber: existing.chequeNumber || '',
          remarks: extRemarks,
          postImmediately: existing.status === 'POSTED'
        });

        if (existing.member) {
          setSelectedMember(existing.member);
        } else if (existing.memberId && members.length > 0) {
          const m = members.find(item => item.id === existing.memberId);
          if (m) setSelectedMember(m);
        }

        if (isMembershipFee && existing.title) {
          setMemberSearch(existing.title);
        }
      }
    }
  }, [id, collections, isMembershipFee, members]);

  const bankAccounts = useMemo(() => {
    return flatAccounts.filter(isGenuineBankAccount);
  }, [flatAccounts]);

  const ledgerSummary = useMemo(() => {
    if (!isDebitCreditLedger) return { totalCredit: 0, totalDebit: 0, currentBalance: 0, projectedCredit: 0, projectedDebit: 0, projectedBalance: 0 };
    const others = collections.filter(c => c.category === activeCategory && (!id || c.id !== id));
    const totalCredit = others.reduce((sum, c) => sum + ((String(c.entryType || 'CREDIT').toUpperCase() === 'CREDIT') ? (Number(c.amount) || 0) : 0), 0);
    const totalDebit = others.reduce((sum, c) => sum + ((String(c.entryType || 'CREDIT').toUpperCase() === 'DEBIT') ? (Number(c.amount) || 0) : 0), 0);
    const currentBalance = totalCredit - totalDebit;
    const entryAmt = Number(form.amount) || 0;
    const projectedCredit = totalCredit + (form.entryType === 'CREDIT' ? entryAmt : 0);
    const projectedDebit = totalDebit + (form.entryType === 'DEBIT' ? entryAmt : 0);
    const projectedBalance = projectedCredit - projectedDebit;
    return { totalCredit, totalDebit, currentBalance, projectedCredit, projectedDebit, projectedBalance };
  }, [isDebitCreditLedger, collections, activeCategory, id, form.amount, form.entryType]);

  const filteredMembersList = useMemo(() => {
    if (!memberSearch.trim()) return members.slice(0, 30);
    const q = memberSearch.toLowerCase();
    return members.filter(m =>
      (m.fullName && m.fullName.toLowerCase().includes(q)) ||
      (m.memberNo && m.memberNo.toLowerCase().includes(q)) ||
      (m.fatherName && m.fatherName.toLowerCase().includes(q)) ||
      (m.cnic && m.cnic.includes(q)) ||
      (m.mobile && m.mobile.includes(q))
    ).slice(0, 20);
  }, [members, memberSearch]);

  const handleSelectMember = (member) => {
    setSelectedMember(member);
    setForm(prev => ({
      ...prev,
      memberId: member.id,
      title: member.fullName || '',
      fatherName: member.fatherName || '',
      husbandName: member.husbandName || '',
      subTitle: member.memberNo || member.cnic || '',
      mobile: member.mobile || '',
      gham: member.ghamName || member.gham || member.fatherGham || '',
      destination: member.address || [member.area, member.city].filter(Boolean).join(', ') || '',
      dob: member.dob || '',
      rate: prev.rate || member.feeAmount || 300,
      amount: prev.amount || (member.outstandingBalance > 0 ? member.outstandingBalance : (member.feeAmount || 300))
    }));
    setMemberSearch(member.fullName || '');
    setMemberDropdownOpen(false);
  };

  // Auto-calculate amount if quantity & rate are shown
  const handleQtyRateChange = (field, val) => {
    const updated = { ...form, [field]: val };
    if (activeShowQty && activeShowRate) {
      const q = parseFloat(field === 'quantity' ? val : updated.quantity) || 0;
      const r = parseFloat(field === 'rate' ? val : updated.rate) || 0;
      if (q > 0 && r > 0) {
        updated.amount = q * r;
      }
    }
    setForm(updated);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isBusBooking) {
      if (!form.eventDate) {
        setToast({ type: 'error', message: 'Booking Date is required' });
        return;
      }
      if (form.communityType === 'Other Community' && !form.otherCommunityName.trim()) {
        setToast({ type: 'error', message: 'Please specify which Other Community' });
        return;
      }
      if (!form.purpose) {
        setToast({ type: 'error', message: 'Purpose is required' });
        return;
      }
    } else if (isDebitCreditLedger) {
      if (!form.eventDate) {
        setToast({ type: 'error', message: 'Date is required' });
        return;
      }
      if (!form.remarks.trim()) {
        setToast({ type: 'error', message: 'Trans Description is required' });
        return;
      }
    } else if (!form.title.trim()) {
      setToast({ type: 'error', message: `${activeTitleLabel} is required` });
      return;
    }
    if (isBusBooking) {
      if (form.amount === '' || form.amount === null || form.amount === undefined || isNaN(form.amount) || Number(form.amount) < 0) {
        setToast({ type: 'error', message: 'Please enter 0 (for free) or a valid positive amount' });
        return;
      }
    } else if (!form.amount || isNaN(form.amount) || Number(form.amount) <= 0) {
      setToast({ type: 'error', message: 'Please enter a valid positive amount' });
      return;
    }
    if (Number(form.amount) > 100000000) {
      setToast({ type: 'error', message: 'Amount cannot exceed 100,000,000' });
      return;
    }

    setLoading(true);
    try {
      const resolvedCommunity = isBusBooking
        ? (form.communityType === 'Other Community' ? form.otherCommunityName.trim() : 'Loharwada Community')
        : '';

      const metaParts = isBusBooking
        ? [
            (form.slipNo || '').trim() && `SLIP #: ${(form.slipNo || '').trim()}`,
            `Community: ${resolvedCommunity}`,
            `Purpose: ${form.purpose}`,
            (form.remarks || '').trim()
          ].filter(Boolean)
        : isDebitCreditLedger
          ? [
              (form.slipNo || '').trim() && `SLIP #: ${(form.slipNo || '').trim()}`,
              form.remarks.trim()
            ].filter(Boolean)
          : [
              (form.slipNo || '').trim() && `SLIP #: ${(form.slipNo || '').trim()}`,
              form.fatherName && `Father: ${form.fatherName}`,
              form.husbandName && `Husband: ${form.husbandName}`,
              form.gham && `Gham: ${form.gham}`,
              form.remarks
            ].filter(Boolean);

      const payload = {
        ...form,
        title: isBusBooking ? resolvedCommunity : isDebitCreditLedger ? form.remarks.trim() : form.title,
        subTitle: isBusBooking ? form.purpose : isDebitCreditLedger ? null : form.subTitle,
        category: activeCategory,
        entryType: isDebitCreditLedger ? form.entryType : 'CREDIT',
        paymentMethod: (isDebitCreditLedger && form.entryType === 'DEBIT') ? 'CASH' : form.paymentMethod,
        bankAccountId: (isDebitCreditLedger && form.entryType === 'DEBIT') ? '' : form.bankAccountId,
        chequeNumber: (isDebitCreditLedger && form.entryType === 'DEBIT') ? '' : form.chequeNumber,
        memberId: form.memberId || undefined,
        amount: Number(form.amount),
        quantity: form.quantity ? Number(form.quantity) : null,
        rate: form.rate ? Number(form.rate) : null,
        remarks: metaParts.join(' | ')
      };

      let res;
      if (id) {
        res = await updateCollection(id, payload);
        setToast({ type: 'success', message: `${activeCategory} record updated successfully!` });
      } else {
        res = await addCollection(payload);
        setToast({ type: 'success', message: `${activeCategory} record created successfully!` });
      }

      const savedId = id || (res?.data?.id || res?.id);
      const savedStatus = res?.data?.status || res?.status;
      if (savedId && form.postImmediately && savedStatus !== 'POSTED') {
        try {
          await postCollection(savedId);
        } catch (postErr) {
          console.error('Auto post failed:', postErr);
        }
      }

      setTimeout(() => navigate(activeBackPath), 1500);
    } catch (err) {
      const errMessage =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        err?.message ||
        `Failed to save ${activeCategory} record`;
      setToast({ type: 'error', message: errMessage });
      setLoading(false);
    }
  };

  const labelClass = 'block text-xs font-semibold text-slate-400 mb-1.5';
  const inputClass = 'w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500/60 transition-all font-medium';

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-50 flex items-center gap-3 px-5 py-3.5 rounded-xl shadow-2xl border transition-all ${
          toast.type === 'success' ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200' : 'bg-red-950/90 border-red-500/50 text-red-200'
        }`}>
          {toast.type === 'success' ? <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" /> : <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />}
          <span className="text-sm font-semibold">{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <Link
            to={activeBackPath}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
              {isBusBooking && (
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
                  <Bus className="w-4 h-4" />
                </span>
              )}
              <span>{id ? `Edit ${activeCategory} Record` : `New ${activeCategory} Entry`}</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">{activeDesc}</p>
          </div>
        </div>
        <span className="text-xs font-semibold text-amber-400 bg-amber-500/10 px-3 py-1.5 rounded-full border border-amber-500/20">
          {id ? 'Editing Receipt' : 'General Ledger Connected'}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

          {/* LEFT: Core Details */}
          <div className="lg:col-span-8 space-y-5">
            {isDebitCreditLedger ? (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-3 bg-slate-800/40">
                  <span className="w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">01</span>
                  <h3 className="text-sm font-semibold text-slate-200">{activeTitle} Details</h3>
                </div>

                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* 1. Date */}
                  <div>
                    <label className={labelClass}>Date *</label>
                    <DateInput
                      type="date"
                      required
                      value={form.eventDate}
                      onChange={e => setForm({ ...form, eventDate: e.target.value })}
                      className={inputClass}
                    />
                  </div>

                  {/* 2. Slip Number */}
                  <div>
                    <label className={labelClass}>Slip Number</label>
                    <input
                      type="text"
                      value={form.slipNo}
                      onChange={e => setForm({ ...form, slipNo: e.target.value })}
                      placeholder="Enter Slip Number (e.g. SLIP-001)"
                      className={inputClass}
                    />
                  </div>

                  {/* 3. Debit or Credit Option */}
                  <div className="sm:col-span-2">
                    <label className={labelClass}>Debit / Credit *</label>
                    <div className="grid grid-cols-2 gap-2.5">
                      {[
                        { value: 'CREDIT', label: 'Credit (Received / Paid In)' },
                        { value: 'DEBIT', label: 'Debit (Due / Paid Out)' }
                      ].map((opt) => {
                        const active = form.entryType === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setForm({ ...form, entryType: opt.value })}
                            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer text-center ${
                              active
                                ? opt.value === 'CREDIT'
                                  ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-300 shadow-sm'
                                  : 'bg-rose-500/15 border-rose-500/60 text-rose-300 shadow-sm'
                                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 4. Trans Description */}
                  <div className="sm:col-span-2">
                    <label className={labelClass}>Trans Description *</label>
                    <input
                      type="text"
                      required
                      value={form.remarks}
                      onChange={e => setForm({ ...form, remarks: e.target.value })}
                      placeholder="Enter transaction description..."
                      className={inputClass}
                    />
                  </div>

                  {/* 5. Amount */}
                  <div>
                    <label className={labelClass}>Amount (PKR) *</label>
                    <input
                      type="number"
                      step="1"
                      min="1"
                      required
                      value={form.amount}
                      onChange={e => setForm({ ...form, amount: e.target.value })}
                      placeholder="0"
                      className={inputClass}
                    />
                  </div>

                  {/* Payment Method (only for Credit / Income entries) */}
                  {form.entryType === 'CREDIT' ? (
                    <>
                      <div>
                        <label className={labelClass}>Payment Method *</label>
                        <select
                          value={form.paymentMethod}
                          onChange={e => setForm({ ...form, paymentMethod: e.target.value })}
                          className={inputClass}
                        >
                          <option value="CASH">Cash in Hand</option>
                          <option value="BANK">Bank Transfer / Online</option>
                          <option value="CHEQUE">Cheque</option>
                        </select>
                      </div>

                      {form.paymentMethod !== 'CASH' && (
                        <div>
                          <label className={labelClass}>Bank Account *</label>
                          <select
                            required
                            value={form.bankAccountId}
                            onChange={e => setForm({ ...form, bankAccountId: e.target.value })}
                            className={inputClass}
                          >
                            <option value="">Select Deposit Bank Account</option>
                            {bankAccounts.map(acc => (
                              <option key={acc.id} value={acc.id}>
                                {acc.accountName} ({acc.glCode})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {form.paymentMethod === 'CHEQUE' && (
                        <div>
                          <label className={labelClass}>Cheque Number</label>
                          <input
                            type="text"
                            value={form.chequeNumber}
                            onChange={e => setForm({ ...form, chequeNumber: e.target.value })}
                            placeholder="e.g. CHQ-981240"
                            className={inputClass}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center">
                      <div className="w-full rounded-xl bg-rose-500/5 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-300">
                        Debit entries are recorded in the {activeTitle} balance only and do not deduct from Cash in Hand or Bank.
                      </div>
                    </div>
                  )}

                  {/* End: Total Income, Dues & Balance Summary */}
                  <div className="sm:col-span-2 mt-2 pt-4 border-t border-slate-800/80">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-xl bg-emerald-500/5 border border-emerald-500/20 p-3.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Income (Credit)</span>
                        <span className="text-base font-extrabold text-emerald-400 mt-1 block">
                          Rs. {ledgerSummary.projectedCredit.toLocaleString()}
                        </span>
                      </div>
                      <div className="rounded-xl bg-rose-500/5 border border-rose-500/20 p-3.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Dues</span>
                        <span className="text-base font-extrabold text-rose-400 mt-1 block">
                          Rs. {Math.max(0, ledgerSummary.projectedDebit - ledgerSummary.projectedCredit).toLocaleString()}
                        </span>
                      </div>
                      <div className={`rounded-xl border p-3.5 ${
                        ledgerSummary.projectedBalance >= 0
                          ? 'bg-amber-500/10 border-amber-500/30'
                          : 'bg-rose-500/10 border-rose-500/30'
                      }`}>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Balance</span>
                        <span className={`text-base font-extrabold mt-1 block ${
                          ledgerSummary.projectedBalance >= 0 ? 'text-amber-300' : 'text-rose-300'
                        }`}>
                          Rs. {ledgerSummary.projectedBalance.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : isBusBooking ? (
              <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-3 bg-slate-800/40">
                  <span className="w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">01</span>
                  <h3 className="text-sm font-semibold text-slate-200">Bus Booking Details</h3>
                </div>

                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* 1. Booking Date */}
                  <div>
                    <label className={labelClass}>Booking Date *</label>
                    <DateInput
                      type="date"
                      required
                      value={form.eventDate}
                      onChange={e => setForm({ ...form, eventDate: e.target.value })}
                      className={inputClass}
                    />
                  </div>

                  {/* 2. Slip # */}
                  <div>
                    <label className={labelClass}>Slip #</label>
                    <input
                      type="text"
                      value={form.slipNo}
                      onChange={e => setForm({ ...form, slipNo: e.target.value })}
                      placeholder="Enter Slip # (e.g. SLIP-001)"
                      className={inputClass}
                    />
                  </div>

                  {/* 3. Community (Loharwada Community / Other Community) */}
                  <div className={form.communityType === 'Other Community' ? '' : 'sm:col-span-2'}>
                    <label className={labelClass}>Community *</label>
                    <div className="grid grid-cols-2 gap-2.5">
                      {['Loharwada Community', 'Other Community'].map((opt) => {
                        const active = form.communityType === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => setForm({
                              ...form,
                              communityType: opt,
                              otherCommunityName: opt === 'Loharwada Community' ? '' : form.otherCommunityName
                            })}
                            className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer text-center ${
                              active
                                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300 shadow-sm'
                                : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Conditional Other Community Name */}
                  {form.communityType === 'Other Community' && (
                    <div>
                      <label className={labelClass}>Which Community? *</label>
                      <input
                        type="text"
                        required
                        value={form.otherCommunityName}
                        onChange={e => setForm({ ...form, otherCommunityName: e.target.value })}
                        placeholder="Enter community name..."
                        className={inputClass}
                      />
                    </div>
                  )}

                  {/* 4. Purpose */}
                  <div className="sm:col-span-2">
                    <label className={labelClass}>Purpose *</label>
                    <select
                      required
                      value={form.purpose}
                      onChange={e => setForm({ ...form, purpose: e.target.value })}
                      className={inputClass}
                    >
                      {BUS_PURPOSE_OPTIONS.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>

                  {/* 5. Trans Description */}
                  <div className="sm:col-span-2">
                    <label className={labelClass}>Trans Description</label>
                    <input
                      type="text"
                      value={form.remarks}
                      onChange={e => setForm({ ...form, remarks: e.target.value })}
                      placeholder="Enter transaction description..."
                      className={inputClass}
                    />
                  </div>

                  {/* 6. Total Amount Paid */}
                  <div>
                    <label className={labelClass}>Total Amount Paid (PKR) *</label>
                    <input
                      type="number"
                      step="1"
                      min="0"
                      required
                      value={form.amount}
                      onChange={e => setForm({ ...form, amount: e.target.value })}
                      placeholder="0"
                      className={inputClass}
                    />
                  </div>

                  {/* Payment Method (only for Credit / Income entries) */}
                  {form.entryType === 'CREDIT' ? (
                    <>
                      <div>
                        <label className={labelClass}>Payment Method *</label>
                        <select
                          value={form.paymentMethod}
                          onChange={e => setForm({ ...form, paymentMethod: e.target.value })}
                          className={inputClass}
                        >
                          <option value="CASH">Cash in Hand</option>
                          <option value="BANK">Bank Transfer / Online</option>
                          <option value="CHEQUE">Cheque</option>
                        </select>
                      </div>

                      {form.paymentMethod !== 'CASH' && (
                        <div>
                          <label className={labelClass}>Bank Account *</label>
                          <select
                            required
                            value={form.bankAccountId}
                            onChange={e => setForm({ ...form, bankAccountId: e.target.value })}
                            className={inputClass}
                          >
                            <option value="">Select Deposit Bank Account</option>
                            {bankAccounts.map(acc => (
                              <option key={acc.id} value={acc.id}>
                                {acc.accountName} ({acc.glCode})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {form.paymentMethod === 'CHEQUE' && (
                        <div>
                          <label className={labelClass}>Cheque Number</label>
                          <input
                            type="text"
                            value={form.chequeNumber}
                            onChange={e => setForm({ ...form, chequeNumber: e.target.value })}
                            placeholder="e.g. CHQ-981240"
                            className={inputClass}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex items-center">
                      <div className="w-full rounded-xl bg-rose-500/5 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-300">
                        Debit entries are recorded in the {activeTitle} balance only and do not deduct from Cash in Hand or Bank.
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
            <>
            <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-3 bg-slate-800/40">
                <span className="w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">01</span>
                <h3 className="text-sm font-semibold text-slate-200">
                  {isMembershipFee ? 'Member Registration & Fee Link' : 'Payer Information'}
                </h3>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Member search dropdown if Membership Fee */}
                {isMembershipFee ? (
                  <div className="sm:col-span-2 relative" ref={memberDropdownRef}>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-semibold text-slate-400">Search Registered Member *</label>
                      <Link to="/members/new" className="text-xs text-amber-400 hover:text-amber-300 font-semibold inline-flex items-center gap-1">
                        + Register New Member
                      </Link>
                    </div>
                    <div className="relative">
                      <input
                        type="text"
                        required
                        value={memberSearch}
                        onChange={e => {
                          const val = e.target.value;
                          setMemberSearch(val);
                          if (selectedMember && val !== selectedMember.fullName) {
                            setSelectedMember(null);
                            setForm({ ...form, memberId: '', title: val });
                          } else {
                            setForm({ ...form, title: val });
                          }
                          setMemberDropdownOpen(true);
                        }}
                        onFocus={() => setMemberDropdownOpen(true)}
                        placeholder="Type member name, KML number, CNIC, or mobile..."
                        className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-amber-500/60 transition-all font-medium"
                      />
                      <Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                      <ChevronDown className="w-4 h-4 text-slate-500 absolute right-3 top-3 pointer-events-none" />
                    </div>

                    {memberDropdownOpen && (
                      <div className="absolute z-[70] left-0 right-0 mt-1.5 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-h-60 overflow-y-auto divide-y divide-slate-800">
                        {filteredMembersList.length === 0 ? (
                          <div className="p-3 text-xs text-slate-500 text-center">No registered members matched your search</div>
                        ) : (
                          filteredMembersList.map(m => (
                            <div
                              key={m.id}
                              onClick={() => handleSelectMember(m)}
                              className="p-3 hover:bg-slate-800/80 cursor-pointer transition-colors flex items-center justify-between"
                            >
                              <div>
                                <div className="text-sm font-bold text-slate-200 flex items-center gap-2">
                                  <span>{m.fullName}</span>
                                  <span className="text-[10px] font-mono text-amber-400 bg-amber-500/10 px-1.5 py-0.2 rounded border border-amber-500/20">
                                    {m.memberNo || 'KML'}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-400 mt-0.5">
                                  {m.fatherName ? `s/o ${m.fatherName} ` : ''}
                                  {m.cnic ? `| CNIC: ${m.cnic} ` : ''}
                                  {m.mobile ? `| Ph: ${m.mobile}` : ''}
                                </div>
                                {(m.address || m.ghamName) && (
                                  <div className="text-[11px] text-slate-500">
                                    {m.ghamName ? `Gham: ${m.ghamName} ` : ''}
                                    {m.address ? `| Addr: ${m.address}` : ''}
                                  </div>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <span className="text-[10px] bg-amber-500/10 text-amber-400 px-2 py-0.5 rounded border border-amber-500/20 font-semibold">
                                  Select Member
                                </span>
                                {m.paymentStatus && (
                                  <div className="text-[10px] text-slate-400 mt-1">
                                    Status: <strong className={m.paymentStatus === 'Paid' ? 'text-emerald-400' : 'text-amber-400'}>{m.paymentStatus}</strong>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="sm:col-span-2">
                    <label className={labelClass}>{activeTitleLabel} *</label>
                    <input
                      type="text"
                      required
                      value={form.title}
                      onChange={e => setForm({ ...form, title: e.target.value })}
                      placeholder="e.g. Muhammad Ali / Donor Name"
                      className={inputClass}
                    />
                  </div>
                )}

                {/* Selected Member Details Card */}
                {isMembershipFee && selectedMember && (
                  <div className="sm:col-span-2 bg-slate-950/60 rounded-xl border border-amber-500/30 p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-amber-300">Registered Member Details</span>
                        <span className="text-[10px] font-mono font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                          {selectedMember.memberNo || 'KML'}
                        </span>
                      </div>
                      <Link
                        to={`/members/${selectedMember.id}`}
                        target="_blank"
                        className="text-xs text-amber-400 hover:text-amber-300 font-semibold underline"
                      >
                        View Full Profile
                      </Link>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Full Name</span>
                        <span className="font-semibold text-slate-200">{selectedMember.fullName}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Contact Number</span>
                        <span className="font-mono text-slate-200">{selectedMember.mobile || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">CNIC / ID</span>
                        <span className="font-mono text-slate-200">{selectedMember.cnic || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Membership Type</span>
                        <span className="font-semibold text-amber-400">{selectedMember.membershipType || 'Regular'}</span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Residential Address</span>
                        <span className="text-slate-300 truncate block">{selectedMember.address || 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Registration Date</span>
                        <span className="text-slate-300">{selectedMember.doi ? formatDateDDMMYYYY(selectedMember.doi) : 'N/A'}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 text-[10px] font-bold uppercase block">Current Fee Status</span>
                        <span className={`font-bold ${selectedMember.paymentStatus === 'Paid' ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {selectedMember.paymentStatus || 'Unpaid'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Father Name */}
                <div>
                  <label className={labelClass}>Father Name</label>
                  <input
                    type="text"
                    value={form.fatherName}
                    onChange={e => setForm({ ...form, fatherName: e.target.value })}
                    placeholder="e.g. Abdul Rehman"
                    className={inputClass}
                  />
                </div>

                {/* Husband Name */}
                <div>
                  <label className={labelClass}>Husband Name (If Applicable)</label>
                  <input
                    type="text"
                    value={form.husbandName}
                    onChange={e => setForm({ ...form, husbandName: e.target.value })}
                    placeholder="e.g. Muhammad Farooq"
                    className={inputClass}
                  />
                </div>

                {activeSubTitleLabel && (
                  <div>
                    <label className={labelClass}>{activeSubTitleLabel}</label>
                    <input
                      type="text"
                      value={form.subTitle}
                      onChange={e => setForm({ ...form, subTitle: e.target.value })}
                      placeholder={
                        isBusBooking
                          ? 'e.g. Bus # 5 / Toyota Coaster'
                          : isHaqqaniDecoration
                            ? 'e.g. Stage / Lighting / Hall Decoration'
                            : 'e.g. KML-0004 or 42101-1234567-1'
                      }
                      className={inputClass}
                    />
                  </div>
                )}

                <div>
                  <label className={labelClass}>Mobile Phone</label>
                  <PhoneInput
                    value={form.mobile}
                    onChange={e => setForm({ ...form, mobile: e.target.value })}
                    className={inputClass}
                  />
                </div>

                {/* Gham Details */}
                <div>
                  <label className={labelClass}>Gham Details</label>
                  <input
                    type="text"
                    value={form.gham}
                    onChange={e => setForm({ ...form, gham: e.target.value })}
                    placeholder="e.g. Kukma / Nagalpur / Mandvi"
                    className={inputClass}
                  />
                </div>

                {/* Address / Location */}
                <div>
                  <label className={labelClass}>Address / Location</label>
                  <input
                    type="text"
                    value={form.destination}
                    onChange={e => setForm({ ...form, destination: e.target.value })}
                    placeholder="e.g. Karachi / Saddar"
                    className={inputClass}
                  />
                </div>

                {isMembershipFee && (
                  <div>
                    <label className={labelClass}>Date of Birth (D.O.B)</label>
                    <DateInput
                      type="date"
                      value={form.dob}
                      onChange={e => setForm({ ...form, dob: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                )}

              </div>
            </div>

            {/* Payment & Ledger Card */}
            <div className="bg-slate-900 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center gap-3 bg-slate-800/40">
                <span className="w-6 h-6 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 font-bold text-xs flex items-center justify-center shrink-0">02</span>
                <h3 className="text-sm font-semibold text-slate-200">Financial &amp; General Ledger Details</h3>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>SLIP #</label>
                  <input
                    type="text"
                    value={form.slipNo}
                    onChange={e => setForm({ ...form, slipNo: e.target.value })}
                    placeholder="Enter SLIP # (e.g. SLIP-001)"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>{activeDateLabel} *</label>
                  <DateInput
                    type="date"
                    required
                    value={form.eventDate}
                    onChange={e => setForm({ ...form, eventDate: e.target.value })}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className={labelClass}>Amount Paid (PKR) *</label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    required
                    value={form.amount}
                    onChange={e => setForm({ ...form, amount: e.target.value })}
                    placeholder="500"
                    className={inputClass}
                  />
                </div>

                {activeShowQty && (
                  <div>
                    <label className={labelClass}>{activeQtyLabel}</label>
                    <input
                      type="number"
                      value={form.quantity}
                      onChange={e => handleQtyRateChange('quantity', e.target.value)}
                      className={inputClass}
                    />
                  </div>
                )}

                {activeShowRate && (
                  <div>
                    <label className={labelClass}>{activeRateLabel}</label>
                    <input
                      type="number"
                      value={form.rate}
                      onChange={e => handleQtyRateChange('rate', e.target.value)}
                      className={inputClass}
                    />
                  </div>
                )}

                <div>
                  <label className={labelClass}>Payment Method *</label>
                  <select
                    value={form.paymentMethod}
                    onChange={e => setForm({ ...form, paymentMethod: e.target.value })}
                    className={inputClass}
                  >
                    <option value="CASH">Cash in Hand</option>
                    <option value="BANK">Bank Transfer / Online</option>
                    <option value="CHEQUE">Cheque</option>
                  </select>
                </div>

                {form.paymentMethod !== 'CASH' && (
                  <div>
                    <label className={labelClass}>Bank Account *</label>
                    <select
                      required
                      value={form.bankAccountId}
                      onChange={e => setForm({ ...form, bankAccountId: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">Select Deposit Bank Account</option>
                      {bankAccounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          {acc.accountName} ({acc.glCode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {form.paymentMethod === 'CHEQUE' && (
                  <div>
                    <label className={labelClass}>Cheque Number</label>
                    <input
                      type="text"
                      value={form.chequeNumber}
                      onChange={e => setForm({ ...form, chequeNumber: e.target.value })}
                      placeholder="e.g. CHQ-981240"
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className={labelClass}>Remarks / Description</label>
                  <input
                    type="text"
                    value={form.remarks}
                    onChange={e => setForm({ ...form, remarks: e.target.value })}
                    placeholder="e.g. Annual membership fee 2026-2027"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
            </>
            )}
          </div>

          {/* RIGHT: Actions + Info */}
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-slate-900 rounded-2xl border border-slate-800 p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-400" />
                Posting Confirmation
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {isMembershipFee
                  ? 'Saving this entry will automatically record the fee, post a receipt to the General Ledger, and add/update the member in Membership Cards & Community Members.'
                  : "Saving this entry will automatically record the fee against the member's account and post a receipt to the General Ledger."}
              </p>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold shadow-lg shadow-amber-600/25 transition-all cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{loading ? 'Saving...' : (id ? 'Update Record' : 'Save & Post Receipt')}</span>
                </button>
              </div>
            </div>
          </div>

        </div>
      </form>
    </div>
  );
};
