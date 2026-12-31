import React from 'react';
import { Copy, Printer, Receipt, X } from 'lucide-react';
import { TransactionBill } from '../types/civic';
import { formatPrintableBillText, getBillTimestampIso } from '../lib/billReceipts';
import { formatPriceValue } from '../lib/currency';

interface BillReceiptModalProps {
  bill: TransactionBill | null;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export function BillReceiptModal({ bill, onClose, onNotify }: BillReceiptModalProps) {
  if (!bill) return null;

  const tsIso = getBillTimestampIso(bill);
  const tsFormatted = tsIso ? new Date(tsIso).toLocaleString() : 'Recorded';

  const handleCopy = () => {
    const text = formatPrintableBillText(bill);
    void navigator.clipboard?.writeText(text);
    onNotify?.(`Copied bill ${bill.docId}`, 'info');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg min-w-0 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Receipt className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-mono text-sm font-bold">{bill.docId}</span>
              <span
                className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                  bill.status === 'Refunded'
                    ? 'bg-amber-500/20 text-amber-200'
                    : bill.status === 'Pending'
                    ? 'bg-sky-500/20 text-sky-200'
                    : 'bg-emerald-500/20 text-emerald-200'
                }`}
              >
                {bill.status.toUpperCase()}
              </span>
              {bill.isCashRegistered && (
                <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-400 text-slate-950">
                  CASH REGISTERED
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-slate-300">
              {bill.txId ? `TX ${bill.txId} · ` : ''}
              {tsFormatted}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close bill"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Parties */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-0.5 min-w-0">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                Buyer (Citizen)
              </p>
              <p className="font-semibold text-slate-900 break-words">{bill.buyerUsername}</p>
              <p className="font-mono text-[11px] text-slate-600 break-all">{bill.buyerCitizenDocId}</p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-0.5 min-w-0">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                Seller / Counterparty
              </p>
              <p className="font-semibold text-slate-900 break-words">
                {bill.sellerName || bill.sellerMerchantDocId || 'Civic Registry / Bank'}
              </p>
              <p className="font-mono text-[11px] text-slate-600 break-all">
                {bill.sellerMerchantDocId || bill.branchCode || bill.paymentMode}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px]">
            <span>
              Payment Mode: <strong className="text-slate-900">{bill.paymentMode}</strong>
            </span>
            <span>
              Issued By: <strong className="text-slate-900">{bill.madeByMark}</strong>
            </span>
          </div>

          {/* Line Items */}
          <div className="border border-slate-200 rounded-xl overflow-x-auto max-w-full">
            <table className="w-full min-w-[340px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2 px-3 font-semibold">Item</th>
                  <th className="py-2 px-2 font-semibold text-right">Qty</th>
                  <th className="py-2 px-2 font-semibold text-right">Unit EMR</th>
                  <th className="py-2 px-3 font-semibold text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(bill.items || []).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 px-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="font-medium text-slate-900">{item.name}</p>
                        {item.sizeOption && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                            {item.sizeOption}
                          </span>
                        )}
                      </div>
                      {(item.category || item.subGroup) && (
                        <p className="text-[10px] text-slate-500">
                          {[item.category, item.subGroup].filter(Boolean).join(' › ')}
                        </p>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700">
                      {item.qty}
                    </td>
                    <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700">
                      {formatPriceValue(item.unitPriceEmr)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatPriceValue(item.totalEmr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 font-mono text-xs tabular-nums">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span>{formatPriceValue(bill.subtotalEmr)} EMR</span>
            </div>
            {bill.taxEmr > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Sales / Business Tax</span>
                <span>{formatPriceValue(bill.taxEmr)} EMR</span>
              </div>
            )}
            {(bill.cardTaxEmr ?? 0) > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Card Payment Tax</span>
                <span>{formatPriceValue(bill.cardTaxEmr ?? 0)} EMR</span>
              </div>
            )}
            <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-200">
              <span>Total</span>
              <span>{formatPriceValue(bill.totalEmr)} EMR</span>
            </div>
            {(bill.totalIon ?? 0) > 0 && (
              <div className="flex justify-between text-[11px] text-slate-500">
                <span>MAT ION Equivalent</span>
                <span>{formatPriceValue(bill.totalIon ?? 0)} ION</span>
              </div>
            )}
          </div>

          {bill.note && (
            <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <strong className="text-slate-800">Note:</strong> {bill.note}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Receipt</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Bill</span>
          </button>
        </div>
      </div>
    </div>
  );
}
