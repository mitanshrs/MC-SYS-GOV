import React, { useMemo, useState } from 'react';
import {
  Banknote,
  Building2,
  CreditCard,
  Landmark,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  BillLineItem,
  Citizen,
  TransactionBill,
} from '../types/civic';
import {
  calculateBillTotals,
  createTransactionBill,
  findAllCitizenTransactionsAndBills,
} from '../lib/billReceipts';
import { generateBankTxId, roundEmrPrice } from '../lib/currency';
import { BillItemsEditor } from './BillItemsEditor';
import { BillReceiptModal } from './BillReceiptModal';
import { CitizenCodeInput } from './CitizenCodeInput';
import { BankPayView } from './BankPayView';
import { calculateMonthlyCreditCardInterest } from '../lib/bankEconomics';

type HistoryFilter = 'all' | 'cash' | 'bank' | 'card' | 'upi' | 'refund';
type BillScopeFilter = 'all' | 'personal' | 'business';

interface CitizenBillsAndHistoryViewProps {
  scopedCitizen?: Citizen | null;
  allowCashRegistration?: boolean;
}

export function CitizenBillsAndHistoryView({
  scopedCitizen,
  allowCashRegistration = false,
}: CitizenBillsAndHistoryViewProps) {
  const {
    registry,
    citizens,
    bankAccounts,
    bankCards,
    taxBills,
    merchants,
    bills,
    operatorSession,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const isScoped = Boolean(scopedCitizen);

  const [lookupQuery, setLookupQuery] = useState(
    scopedCitizen ? scopedCitizen.docId : ''
  );
  const [billsSection, setBillsSection] = useState<'receipts' | 'dues'>('receipts');
  const [scopeFilter, setScopeFilter] = useState<BillScopeFilter>('all');
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [textFilter, setTextFilter] = useState('');
  const [selectedBill, setSelectedBill] = useState<TransactionBill | null>(null);

  const unpaidDuesCount = useMemo(() => {
    if (!isScoped || !scopedCitizen) return 0;
    const dueCards = bankCards.filter(
      (c) =>
        c.citizenDocId === scopedCitizen.docId &&
        c.cardType === 'Credit' &&
        calculateMonthlyCreditCardInterest(c).totalDueEmr > 0
    ).length;
    const unpaidTaxes = taxBills.filter(
      (t) => t.citizenDocId === scopedCitizen.docId && t.status !== 'Paid'
    ).length;
    return dueCards + unpaidTaxes;
  }, [isScoped, scopedCitizen, bankCards, taxBills]);

  // Cash Transaction Registration drawer/form (for staff or citizen self-registering cash paid)
  const [showCashForm, setShowCashForm] = useState(false);
  const [cashBuyerId, setCashBuyerId] = useState(scopedCitizen?.docId || '');
  const [cashSellerMerchantId, setCashSellerMerchantId] = useState('');
  const [cashSellerName, setCashSellerName] = useState('');
  const [cashItems, setCashItems] = useState<BillLineItem[]>([]);
  const [cashManualAmount, setCashManualAmount] = useState('');
  const [cashTaxPct, setCashTaxPct] = useState('0');
  const [cashNote, setCashNote] = useState('');
  const [cashBusy, setCashBusy] = useState(false);

  const availableBusinesses = useMemo(() => {
    if (!isScoped) return merchants;
    const czLower = scopedCitizen!.docId.toLowerCase();
    return merchants.filter(
      (m) =>
        (m.citizenDocId || '').toLowerCase() === czLower ||
        (m.managerCitizenDocIds || []).some((id) => id.toLowerCase() === czLower)
    );
  }, [isScoped, merchants, scopedCitizen]);

  const effectiveQuery = isScoped ? scopedCitizen!.docId : lookupQuery;

  const { matchedCitizens, matchedMerchants, rows: allRows } = useMemo(
    () =>
      findAllCitizenTransactionsAndBills({
        query: effectiveQuery,
        citizens,
        bankAccounts,
        bills,
        merchants,
        emrPerIon,
      }),
    [effectiveQuery, citizens, bankAccounts, bills, merchants, emrPerIon]
  );

  // In staff mode when lookupQuery is blank, show most recent registered bills overall (personal + business)
  const recentAllBillsRows = useMemo(() => {
    if (isScoped || lookupQuery.trim().length > 0) return [];
    return bills
      .map((b) => {
        const linkedMerchant = b.sellerMerchantDocId
          ? merchants.find(
              (m) => (m.docId || '').toLowerCase() === b.sellerMerchantDocId!.toLowerCase()
            )
          : undefined;
        const isBiz = Boolean(b.sellerMerchantDocId) || Boolean(linkedMerchant);
        return {
          key: `allbill_${b.id}`,
          timestampIso:
            typeof b.createdAt === 'string'
              ? b.createdAt
              : b.createdAt && typeof b.createdAt === 'object' && 'seconds' in (b.createdAt as object)
              ? new Date(((b.createdAt as { seconds: number }).seconds || 0) * 1000).toISOString()
              : '',
          txId: b.txId,
          billDocId: b.docId,
          title:
            b.items.length > 0
              ? b.items.map((i) => `${i.qty}× ${i.name}`).join(', ')
              : b.note || `${b.paymentMode} Bill`,
          counterparty: `${b.buyerUsername} (${b.buyerCitizenDocId}) → ${b.sellerName || b.sellerMerchantDocId || 'Counterparty'}`,
          paymentMode: b.paymentMode,
          isCashRegistered: b.isCashRegistered,
          amountEmr: b.totalEmr,
          signedAmountEmr: -b.totalEmr,
          amountIon: b.totalIon,
          status: b.status,
          itemCount: b.items.length,
          bill: b,
          source: 'bill' as const,
          bankDocId: undefined,
          scope: (isBiz ? 'business' : 'personal') as 'personal' | 'business',
          businessName: isBiz
            ? linkedMerchant?.businessName || b.sellerName || b.sellerMerchantDocId
            : undefined,
          merchantDocId: b.sellerMerchantDocId,
        };
      })
      .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''))
      .slice(0, 150);
  }, [isScoped, lookupQuery, bills, merchants]);

  const baseRows =
    !isScoped && !lookupQuery.trim() ? recentAllBillsRows : allRows;

  const filteredRows = useMemo(() => {
    const q = textFilter.trim().toLowerCase();
    return baseRows.filter((row) => {
      if (scopeFilter === 'personal' && row.scope !== 'personal') return false;
      if (scopeFilter === 'business' && row.scope !== 'business') return false;
      if (filter === 'cash' && !row.isCashRegistered && row.paymentMode !== 'Cash') {
        return false;
      }
      if (filter === 'bank' && row.paymentMode !== 'Bank' && row.paymentMode !== 'MATVault') {
        return false;
      }
      if (
        filter === 'card' &&
        row.paymentMode !== 'DebitCard' &&
        row.paymentMode !== 'CreditCard' &&
        row.paymentMode !== 'QuickPay'
      ) {
        return false;
      }
      if (
        filter === 'upi' &&
        row.paymentMode !== 'UPI' &&
        row.paymentMode !== 'PaymentNumber'
      ) {
        return false;
      }
      if (filter === 'refund' && row.status !== 'Refunded') {
        return false;
      }
      if (!q) return true;
      return [
        row.billDocId || '',
        row.txId || '',
        row.title,
        row.counterparty,
        row.businessName || '',
        row.merchantDocId || '',
        row.paymentMode,
        row.bill.buyerCitizenDocId,
        row.bill.buyerUsername,
        ...(row.bill.items || []).map((i) => i.name),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [baseRows, scopeFilter, filter, textFilter]);

  const stats = useMemo(() => {
    const businessCount = baseRows.filter((r) => r.scope === 'business').length;
    const personalCount = baseRows.filter((r) => r.scope === 'personal').length;
    const cashCount = baseRows.filter((r) => r.isCashRegistered || r.paymentMode === 'Cash').length;
    const totalBillsEmr = filteredRows.reduce((s, r) => s + r.amountEmr, 0);
    return {
      totalCount: baseRows.length,
      personalCount,
      businessCount,
      cashCount,
      totalBillsEmr: roundEmrPrice(totalBillsEmr),
    };
  }, [baseRows, filteredRows]);

  const handleRegisterCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cashBusy) return;

    const rawBuyer = (isScoped ? scopedCitizen!.docId : cashBuyerId).trim();
    if (!rawBuyer) {
      notify('Enter a buyer Citizen ID (CZ-...) or MC username.', 'error');
      return;
    }

    const matchedBuyer =
      citizens.find(
        (c) =>
          c.docId.toLowerCase() === rawBuyer.toLowerCase() ||
          c.username.toLowerCase() === rawBuyer.toLowerCase()
      ) || (isScoped ? scopedCitizen! : null);

    const manualNum = roundEmrPrice(Number(cashManualAmount));
    const itemsToUse: BillLineItem[] =
      cashItems.length > 0
        ? cashItems
        : Number.isFinite(manualNum) && manualNum > 0
        ? [
            {
              id: `li_cash_${Date.now()}`,
              name: (cashNote.trim() || 'Registered Cash Transaction').slice(0, 80),
              qty: 1,
              unitPriceEmr: manualNum,
              totalEmr: manualNum,
            },
          ]
        : [];

    if (itemsToUse.length === 0) {
      notify('Add at least 1 item or enter a cash EMR amount greater than 0.', 'error');
      return;
    }

    const taxPct = Math.max(0, Math.min(100, Number(cashTaxPct) || 0));
    const totals = calculateBillTotals(itemsToUse, taxPct, 0, emrPerIon);
    const txId = generateBankTxId('TR', 'CSH');
    const actorMark =
      operatorSession?.officialMark ||
      (scopedCitizen ? `CZ-${scopedCitizen.docId}` : 'CASH-REG');

    const selectedBiz = cashSellerMerchantId
      ? merchants.find((m) => m.id === cashSellerMerchantId)
      : undefined;

    setCashBusy(true);
    try {
      const created = await createTransactionBill({
        upsertDoc,
        txId,
        paymentMode: 'Cash',
        isCashRegistered: true,
        buyerCitizenDocId: matchedBuyer?.docId || rawBuyer.toUpperCase().slice(0, 40),
        buyerUsername: matchedBuyer?.username || rawBuyer.slice(0, 40),
        sellerMerchantDocId: selectedBiz?.docId,
        sellerCitizenDocId: selectedBiz?.citizenDocId,
        sellerName:
          cashSellerName.trim() ||
          selectedBiz?.businessName ||
          'Cash Counter / Private Seller',
        items: itemsToUse,
        subtotalEmr: totals.subtotalEmr,
        taxEmr: totals.taxEmr,
        totalEmr: totals.totalEmr,
        totalIon: totals.totalIon,
        status: 'Paid',
        note: cashNote.trim() || 'Registered Cash Transaction',
        madeByMark: actorMark,
        scopeCode: 'CSH',
      });
      setSelectedBill(created);
      setCashItems([]);
      setCashManualAmount('');
      setCashSellerMerchantId('');
      setCashSellerName('');
      setCashNote('');
      if (!isScoped) setCashBuyerId('');
      setShowCashForm(false);
      notify(
        `Registered cash bill ${created.docId} (${totals.totalEmr.toLocaleString()} EMR).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not register cash bill.', 'error');
    } finally {
      setCashBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {isScoped && scopedCitizen && (
        <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-2xl p-1.5 w-full sm:w-fit">
          <button
            type="button"
            onClick={() => setBillsSection('receipts')}
            className={`flex-1 sm:flex-initial min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
              billsSection === 'receipts'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Receipts &amp; History</span>
          </button>
          <button
            type="button"
            onClick={() => setBillsSection('dues')}
            className={`flex-1 sm:flex-initial min-h-[38px] px-4 py-1.5 text-xs font-semibold rounded-xl transition-colors cursor-pointer whitespace-nowrap inline-flex items-center justify-center gap-1.5 ${
              billsSection === 'dues'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>
              Pay Card &amp; Tax Bills
              {unpaidDuesCount > 0 ? ` (${unpaidDuesCount})` : ''}
            </span>
          </button>
        </div>
      )}

      {isScoped && scopedCitizen && billsSection === 'dues' ? (
        <BankPayView citizen={scopedCitizen} viewScope="bills" />
      ) : (
      <>
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Receipt className="w-5 h-5 text-emerald-700" />
              <span>
                {isScoped
                  ? 'My Bills & All Transactions'
                  : 'Bills & Cash Transaction Registry'}
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isScoped
                ? `Showing all personal and business bank, card, UPI, Quick Pay, and registered cash bills for ${scopedCitizen!.username} (${scopedCitizen!.docId}).`
                : 'Look up any citizen (CZ ID / MC username) or business (name / MER ID) to see every personal and business transaction and itemized bill.'}
            </p>
          </div>

          {allowCashRegistration && (
            <button
              type="button"
              onClick={() => setShowCashForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-xl cursor-pointer whitespace-nowrap"
            >
              {showCashForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showCashForm ? 'Cancel' : 'Register Cash Transaction'}</span>
            </button>
          )}
        </div>

        {/* Citizen / Business Lookup Bar (Staff / Gov mode) */}
        {!isScoped && (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder="Search CZ ID, MC Username, Business Name, or MER ID..."
                className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
              />
            </div>
            {lookupQuery && (
              <button
                type="button"
                onClick={() => setLookupQuery('')}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        )}

        {!isScoped && lookupQuery.trim() && (matchedCitizens.length > 0 || matchedMerchants.length > 0) && (
          <p className="text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
            {matchedCitizens.length > 0 && (
              <span>
                Citizens:{' '}
                {matchedCitizens
                  .slice(0, 5)
                  .map((c) => `${c.username} (${c.docId})`)
                  .join(' · ')}
              </span>
            )}
            {matchedCitizens.length > 0 && matchedMerchants.length > 0 && ' | '}
            {matchedMerchants.length > 0 && (
              <span>
                Businesses:{' '}
                {matchedMerchants
                  .slice(0, 5)
                  .map((m) => `${m.businessName || m.docId} (${m.docId})`)
                  .join(' · ')}
              </span>
            )}
          </p>
        )}

        {/* Register Cash Transaction Form */}
        {showCashForm && (
          <form
            onSubmit={(e) => void handleRegisterCash(e)}
            className="bg-amber-50/60 border border-amber-200 rounded-xl p-4 space-y-3"
          >
            <p className="text-xs font-bold text-amber-950">
              Register Cash Payment as Official Itemized Bill (BL-XXXX)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {!isScoped && (
                <div>
                  <CitizenCodeInput
                    label="Buyer CZ ID or Username *"
                    value={cashBuyerId}
                    onChange={(docId) => setCashBuyerId(docId)}
                    placeholder="Type CZ ID or exact MC username..."
                    requireAgentAuth={false}
                    required
                  />
                </div>
              )}
              <div className="space-y-1.5">
                {availableBusinesses.length > 0 && (
                  <select
                    value={cashSellerMerchantId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setCashSellerMerchantId(id);
                      const biz = availableBusinesses.find((m) => m.id === id);
                      if (biz?.businessName) setCashSellerName(biz.businessName);
                    }}
                    aria-label="Link to business"
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs bg-white border border-amber-300 rounded-lg"
                  >
                    <option value="">Personal / Unlinked Seller (optional business)...</option>
                    {availableBusinesses.map((biz) => (
                      <option key={biz.id} value={biz.id}>
                        {biz.businessName || biz.docId} ({biz.docId})
                      </option>
                    ))}
                  </select>
                )}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Seller / Shop / Counterparty
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    value={cashSellerName}
                    onChange={(e) => setCashSellerName(e.target.value)}
                    placeholder="e.g. Starbara Central, Private Trade..."
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <BillItemsEditor
              items={cashItems}
              onChange={(next) => {
                setCashItems(next);
                const s = next.reduce((sum, i) => sum + i.totalEmr, 0);
                if (s > 0) setCashManualAmount(String(roundEmrPrice(s)));
              }}
              emrPerIon={emrPerIon}
              title="Items Purchased"
              compact
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Cash Amount (EMR)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  disabled={cashItems.length > 0}
                  value={
                    cashItems.length > 0
                      ? String(roundEmrPrice(cashItems.reduce((s, i) => s + i.totalEmr, 0)))
                      : cashManualAmount
                  }
                  onChange={(e) => setCashManualAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-amber-300 rounded-lg disabled:opacity-70"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Tax %
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={cashTaxPct}
                  onChange={(e) => setCashTaxPct(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-amber-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Note
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={cashNote}
                  onChange={(e) => setCashNote(e.target.value)}
                  placeholder="Optional receipt note..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={cashBusy}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {cashBusy ? 'Saving Cash Bill...' : 'Save Registered Cash Bill'}
              </button>
            </div>
          </form>
        )}

        {/* Quick Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] text-slate-500">All Bills</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {stats.totalCount}
            </p>
          </div>
          <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3">
            <p className="text-[11px] text-blue-800">Business Bills</p>
            <p className="text-lg font-bold font-mono tabular-nums text-blue-950">
              {stats.businessCount}
            </p>
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3">
            <p className="text-[11px] text-amber-800">Cash Bills</p>
            <p className="text-lg font-bold font-mono tabular-nums text-amber-950">
              {stats.cashCount}
            </p>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
            <p className="text-[11px] text-emerald-800">Filtered Volume</p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-900">
              {stats.totalBillsEmr.toLocaleString()} EMR
            </p>
          </div>
        </div>

        {/* Scope Toggle: All / Personal / Business */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `All (${stats.totalCount})` },
              { id: 'personal', label: `Personal (${stats.personalCount})` },
              { id: 'business', label: `Business (${stats.businessCount})` },
            ] as { id: BillScopeFilter; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScopeFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                scopeFilter === tab.id
                  ? tab.id === 'business'
                    ? 'bg-blue-700 border-blue-700 text-white'
                    : 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {tab.id === 'business' && <Building2 className="w-3.5 h-3.5" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Filter Chips & Text Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'All Modes' },
                { id: 'cash', label: 'Cash Bills' },
                { id: 'bank', label: 'Bank / MAT' },
                { id: 'card', label: 'Card / Quick Pay' },
                { id: 'upi', label: 'UPI / Pay #' },
                { id: 'refund', label: 'Refunds' },
              ] as { id: HistoryFilter; label: string }[]
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  filter === chip.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={textFilter}
            onChange={(e) => setTextFilter(e.target.value)}
            placeholder="Filter by item, business, BL-, TX-..."
            className="sm:w-60 px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
          />
        </div>
      </div>

      {/* Unified List */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No transactions or bills match your search.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRows.map((row) => {
              const Icon =
                row.isCashRegistered || row.paymentMode === 'Cash'
                  ? Banknote
                  : row.status === 'Refunded'
                  ? RotateCcw
                  : row.paymentMode === 'DebitCard' ||
                    row.paymentMode === 'CreditCard' ||
                    row.paymentMode === 'QuickPay'
                  ? CreditCard
                  : row.paymentMode === 'UPI' || row.paymentMode === 'PaymentNumber'
                  ? Send
                  : Landmark;

              return (
                <div
                  key={row.key}
                  className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        row.isCashRegistered || row.paymentMode === 'Cash'
                          ? 'bg-amber-100 text-amber-800'
                          : row.status === 'Refunded'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {row.counterparty}
                        </p>
                        {row.scope === 'business' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                            <Building2 className="w-2.5 h-2.5" />
                            <span>
                              {row.businessName ? `BIZ: ${row.businessName}` : 'BUSINESS'}
                            </span>
                          </span>
                        )}
                        {row.isCashRegistered && (
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                            CASH
                          </span>
                        )}
                        {row.status === 'Refunded' && (
                          <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                            REFUNDED
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-500">
                          {row.paymentMode}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate">{row.title}</p>
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        {row.billDocId}
                        {row.txId ? ` · ${row.txId}` : ''}
                        {row.itemCount > 0 ? ` · ${row.itemCount} item${row.itemCount === 1 ? '' : 's'}` : ''}
                        {row.timestampIso
                          ? ` · ${new Date(row.timestampIso).toLocaleDateString()}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0 flex items-center gap-3">
                    <div>
                      <p
                        className={`text-xs font-bold font-mono tabular-nums ${
                          row.signedAmountEmr > 0 ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {row.signedAmountEmr > 0 ? '+' : ''}
                        {row.amountEmr.toLocaleString()} EMR
                      </p>
                      {(row.amountIon ?? 0) > 0 && (
                        <p className="text-[10px] font-mono text-slate-400">
                          {row.amountIon} ION
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedBill(row.bill)}
                      className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      View Bill
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <BillReceiptModal
        bill={selectedBill}
        onClose={() => setSelectedBill(null)}
        onNotify={notify}
      />
      </>
      )}
    </div>
  );
}
