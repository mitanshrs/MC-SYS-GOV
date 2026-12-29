import React, { useMemo, useState } from 'react';
import {
  Banknote,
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
import { generateBankTxId } from '../lib/currency';
import { BillItemsEditor } from './BillItemsEditor';
import { BillReceiptModal } from './BillReceiptModal';
import { CitizenCodeInput } from './CitizenCodeInput';

type HistoryFilter = 'all' | 'cash' | 'bank' | 'card' | 'upi' | 'refund';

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
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [textFilter, setTextFilter] = useState('');
  const [selectedBill, setSelectedBill] = useState<TransactionBill | null>(null);

  // Cash Transaction Registration drawer/form (for staff or citizen self-registering cash paid)
  const [showCashForm, setShowCashForm] = useState(false);
  const [cashBuyerId, setCashBuyerId] = useState(scopedCitizen?.docId || '');
  const [cashSellerName, setCashSellerName] = useState('');
  const [cashItems, setCashItems] = useState<BillLineItem[]>([]);
  const [cashManualAmount, setCashManualAmount] = useState('');
  const [cashTaxPct, setCashTaxPct] = useState('0');
  const [cashNote, setCashNote] = useState('');
  const [cashBusy, setCashBusy] = useState(false);

  const effectiveQuery = isScoped ? scopedCitizen!.docId : lookupQuery;

  const { matchedCitizens, rows: allRows } = useMemo(
    () =>
      findAllCitizenTransactionsAndBills({
        query: effectiveQuery,
        citizens,
        bankAccounts,
        bills,
        emrPerIon,
      }),
    [effectiveQuery, citizens, bankAccounts, bills, emrPerIon]
  );

  // In staff mode when lookupQuery is blank, show most recent registered bills overall
  const recentAllBillsRows = useMemo(() => {
    if (isScoped || lookupQuery.trim().length > 0) return [];
    return bills
      .map((b) => ({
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
      }))
      .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''))
      .slice(0, 100);
  }, [isScoped, lookupQuery, bills]);

  const baseRows =
    !isScoped && !lookupQuery.trim() ? recentAllBillsRows : allRows;

  const filteredRows = useMemo(() => {
    const q = textFilter.trim().toLowerCase();
    return baseRows.filter((row) => {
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
        row.paymentMode,
        row.bill.buyerCitizenDocId,
        row.bill.buyerUsername,
        ...(row.bill.items || []).map((i) => i.name),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [baseRows, filter, textFilter]);

  const stats = useMemo(() => {
    const cashCount = baseRows.filter((r) => r.isCashRegistered || r.paymentMode === 'Cash').length;
    const totalBillsEmr = baseRows.reduce((s, r) => s + r.amountEmr, 0);
    return {
      totalCount: baseRows.length,
      cashCount,
      totalBillsEmr: Number(totalBillsEmr.toFixed(2)),
    };
  }, [baseRows]);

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

    const manualNum = Number(Number(cashManualAmount).toFixed(2));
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

    setCashBusy(true);
    try {
      const created = await createTransactionBill({
        upsertDoc,
        txId,
        paymentMode: 'Cash',
        isCashRegistered: true,
        buyerCitizenDocId: matchedBuyer?.docId || rawBuyer.toUpperCase().slice(0, 40),
        buyerUsername: matchedBuyer?.username || rawBuyer.slice(0, 40),
        sellerName: cashSellerName.trim() || 'Cash Counter / Private Seller',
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
                ? `Showing all bank, card, UPI, Quick Pay, and registered cash bills for ${scopedCitizen!.username} (${scopedCitizen!.docId}).`
                : 'Look up any citizen by CZ ID or MC username to see every transaction and itemized bill — including registered cash payments.'}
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

        {/* Citizen Lookup Bar (Staff / Gov mode) */}
        {!isScoped && (
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder="Search by CZ ID (e.g. CZ-1234) or MC Username..."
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

        {!isScoped && lookupQuery.trim() && matchedCitizens.length > 0 && (
          <p className="text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
            Matched Citizen{matchedCitizens.length === 1 ? '' : 's'}:{' '}
            {matchedCitizens
              .slice(0, 5)
              .map((c) => `${c.username} (${c.docId})`)
              .join(' · ')}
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

            <BillItemsEditor
              items={cashItems}
              onChange={(next) => {
                setCashItems(next);
                const s = next.reduce((sum, i) => sum + i.totalEmr, 0);
                if (s > 0) setCashManualAmount(String(Number(s.toFixed(2))));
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
                  min="0.01"
                  step="0.01"
                  disabled={cashItems.length > 0}
                  value={
                    cashItems.length > 0
                      ? String(Number(cashItems.reduce((s, i) => s + i.totalEmr, 0).toFixed(2)))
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
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
            <p className="text-[11px] text-slate-500">Total Records</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {stats.totalCount}
            </p>
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3">
            <p className="text-[11px] text-amber-800">Registered Cash Bills</p>
            <p className="text-lg font-bold font-mono tabular-nums text-amber-950">
              {stats.cashCount}
            </p>
          </div>
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3">
            <p className="text-[11px] text-emerald-800">Total Volume</p>
            <p className="text-lg font-bold font-mono tabular-nums text-emerald-900">
              {stats.totalBillsEmr.toLocaleString()} EMR
            </p>
          </div>
        </div>

        {/* Filter Chips & Text Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: 'All' },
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
            placeholder="Filter by item, BL-, TX-, seller..."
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
    </div>
  );
}
