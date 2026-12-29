import {
  BankTransaction,
  BillLineItem,
  BillPaymentMode,
  Citizen,
  FinanceRecord,
  TransactionBill,
} from '../types/civic';
import {
  emrToIon,
  formatPriceValue,
  generateDocId,
  roundEmrPrice,
  roundIonPrice,
  roundIonTenths,
  sanitizeDocKey,
} from './currency';

export type BillUpsertDocFn = (
  subcollection: string,
  id: string,
  data: Record<string, unknown>,
  isCreate?: boolean
) => Promise<void>;

function round2(n: number): number {
  return roundEmrPrice(n);
}

export function sanitizeBillLineItems(items: BillLineItem[]): BillLineItem[] {
  return items
    .filter((item) => item && typeof item.name === 'string' && item.name.trim().length > 0)
    .slice(0, 80)
    .map((item, idx) => {
      const qty = Math.max(1, Math.round(Number(item.qty) || 1));
      const unitPriceEmr = Math.max(0, round2(Number(item.unitPriceEmr) || 0));
      const totalEmr = round2(unitPriceEmr * qty);
      const out: BillLineItem = {
        id: String(item.id || `li_${idx}_${Date.now()}`).slice(0, 48),
        name: item.name.trim().slice(0, 80),
        qty,
        unitPriceEmr,
        totalEmr,
      };
      if (item.category && item.category.trim()) {
        out.category = item.category.trim().slice(0, 40);
      }
      if (item.subGroup && item.subGroup.trim()) {
        out.subGroup = item.subGroup.trim().slice(0, 40);
      }
      if (item.sizeOption && item.sizeOption.trim()) {
        out.sizeOption = item.sizeOption.trim().slice(0, 40);
      }
      if (typeof item.unitPriceIon === 'number' && Number.isFinite(item.unitPriceIon) && item.unitPriceIon >= 0) {
        out.unitPriceIon = roundIonPrice(item.unitPriceIon);
        out.totalIon = roundIonPrice(out.unitPriceIon * qty);
      }
      return out;
    });
}

export function calculateBillTotals(
  items: BillLineItem[],
  taxRatePct = 0,
  cardTaxEmr = 0,
  emrPerIon = 1
): {
  subtotalEmr: number;
  taxEmr: number;
  cardTaxEmr: number;
  totalEmr: number;
  totalIon: number;
} {
  const clean = sanitizeBillLineItems(items);
  const subtotalEmr = round2(clean.reduce((sum, item) => sum + item.totalEmr, 0));
  const safeTaxRate = Math.max(0, Math.min(100, Number(taxRatePct) || 0));
  const taxEmr = round2((subtotalEmr * safeTaxRate) / 100);
  const safeCardTax = Math.max(0, round2(cardTaxEmr));
  const totalEmr = round2(subtotalEmr + taxEmr + safeCardTax);
  const totalIon = emrPerIon > 0 ? roundIonTenths(totalEmr / emrPerIon) : 0;
  return {
    subtotalEmr,
    taxEmr,
    cardTaxEmr: safeCardTax,
    totalEmr,
    totalIon,
  };
}

export function inferPaymentModeFromTx(tx: BankTransaction): BillPaymentMode {
  if (tx.paymentMethod === 'QuickPay' || tx.type === 'QuickPay') return 'QuickPay';
  if (tx.paymentMethod === 'PaymentNumber' || tx.type === 'PaymentRequest') return 'PaymentNumber';
  if (tx.paymentMethod === 'UPI' || tx.type === 'UPIPayment' || tx.type === 'CreditCardUPI') {
    return 'UPI';
  }
  if (tx.type === 'CreditCardSpend' || tx.type === 'CreditCardBill') {
    return tx.cardNetwork === 'RuPay' ? 'CreditCard' : 'DebitCard';
  }
  if (tx.paymentMethod === 'CardPOS') return 'DebitCard';
  if ((tx.amountIon ?? 0) !== 0 && !tx.amountEmr) return 'MATVault';
  if (tx.type === 'Transfer' || tx.type === 'BranchTransfer' || tx.type === 'Deposit' || tx.type === 'Withdrawal') {
    return 'Bank';
  }
  return 'Other';
}

export function isBuySellTransaction(params: {
  tx: BankTransaction;
  linkedBill?: TransactionBill;
}): boolean {
  const { tx, linkedBill } = params;
  if (linkedBill) return true;
  if (tx.billDocId && tx.billDocId.trim().length > 0) return true;
  if (Array.isArray(tx.billItems) && tx.billItems.length > 0) return true;
  if (
    tx.type === 'MerchantSale' ||
    tx.type === 'QuickPay' ||
    tx.type === 'CreditCardSpend' ||
    tx.type === 'Refund'
  ) {
    return true;
  }
  if (
    tx.type === 'PaymentRequest' &&
    Boolean(tx.merchantDocId || tx.merchantId || tx.merchantName)
  ) {
    return true;
  }
  return false;
}

export function getBillTimestampIso(bill: TransactionBill): string {
  const raw = bill.createdAt;
  if (typeof raw === 'string' && raw.trim()) return raw;
  if (raw && typeof raw === 'object') {
    const asTs = raw as { toDate?: () => Date; seconds?: number };
    if (typeof asTs.toDate === 'function') {
      try {
        return asTs.toDate().toISOString();
      } catch {
        // Fallback below
      }
    }
    if (typeof asTs.seconds === 'number') {
      return new Date(asTs.seconds * 1000).toISOString();
    }
  }
  return '';
}

export function buildSyntheticBillFromTx(params: {
  tx: BankTransaction;
  bank: FinanceRecord;
  citizen?: Citizen;
  emrPerIon: number;
}): TransactionBill {
  const { tx, bank, citizen, emrPerIon } = params;
  const absEmr = Math.abs(Number(tx.amountEmr) || 0);
  const absIon = Math.abs(Number(tx.amountIon) || 0);
  const derivedEmr = absEmr > 0 ? round2(absEmr) : round2(absIon * Math.max(1, emrPerIon));
  const derivedIon = absIon > 0 ? roundIonTenths(absIon) : emrPerIon > 0 ? emrToIon(derivedEmr, emrPerIon) : 0;
  const cardTaxEmr = Math.max(0, round2(tx.cardTaxEmr ?? 0));
  const hasItems = Array.isArray(tx.billItems) && tx.billItems.length > 0;
  const items: BillLineItem[] = hasItems
    ? sanitizeBillLineItems(tx.billItems!)
    : [
        {
          id: `syn_${tx.id}`,
          name: (tx.note || tx.type || 'Transaction').slice(0, 80),
          qty: 1,
          unitPriceEmr: Math.max(0, round2(derivedEmr - cardTaxEmr)),
          totalEmr: Math.max(0, round2(derivedEmr - cardTaxEmr)),
        },
      ];
  const subtotalEmr = round2(items.reduce((s, it) => s + it.totalEmr, 0));
  const status: TransactionBill['status'] =
    tx.refunded || tx.disputeStatus === 'Refunded' || tx.type === 'Refund'
      ? 'Refunded'
      : 'Paid';

  const isOutgoing = (tx.amountEmr ?? 0) < 0 || (tx.amountIon ?? 0) < 0;
  const buyerDocId = isOutgoing
    ? citizen?.docId || bank.citizenDocId || 'UNKNOWN'
    : tx.counterparty || citizen?.docId || 'CUSTOMER';
  const buyerUsername = isOutgoing
    ? citizen?.username || bank.citizenDocId || 'Citizen'
    : tx.counterparty || 'Customer';

  return {
    id: `syn_${tx.id}`,
    docId: tx.billDocId || `BL-${(tx.txId || tx.id).replace(/[^A-Za-z0-9-]/g, '').slice(-12).toUpperCase()}`,
    txId: tx.txId,
    paymentMode: inferPaymentModeFromTx(tx),
    isCashRegistered: false,
    buyerCitizenDocId: buyerDocId.slice(0, 40),
    buyerUsername: buyerUsername.slice(0, 40),
    sellerMerchantDocId: tx.merchantDocId,
    sellerName: isOutgoing ? tx.merchantName || tx.counterparty : bank.accountLabel || bank.docId,
    sellerCitizenDocId: !isOutgoing ? bank.citizenDocId : undefined,
    branchCode: tx.branchCode || bank.branchCode,
    items,
    subtotalEmr,
    taxEmr: 0,
    cardTaxEmr: cardTaxEmr > 0 ? cardTaxEmr : undefined,
    totalEmr: derivedEmr,
    totalIon: derivedIon > 0 ? derivedIon : undefined,
    status,
    note: (tx.note || '').slice(0, 280),
    madeByMark: tx.tellerMark || bank.madeByMark || 'SYSTEM',
    createdAt: tx.timestamp,
  };
}

export async function createTransactionBill(params: {
  upsertDoc: BillUpsertDocFn;
  txId?: string;
  paymentMode: BillPaymentMode;
  isCashRegistered?: boolean;
  buyerCitizenDocId: string;
  buyerUsername: string;
  sellerMerchantDocId?: string;
  sellerName?: string;
  sellerCitizenDocId?: string;
  branchCode?: string;
  items: BillLineItem[];
  subtotalEmr: number;
  taxEmr: number;
  cardTaxEmr?: number;
  totalEmr: number;
  totalIon?: number;
  status?: 'Paid' | 'Pending' | 'Refunded';
  note?: string;
  madeByMark: string;
  scopeCode?: string;
}): Promise<TransactionBill> {
  const docId = generateDocId('BL', params.scopeCode || (params.isCashRegistered ? 'CSH' : 'TX'));
  const docKey = sanitizeDocKey(`bill_${docId}_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`);
  const cleanItems = sanitizeBillLineItems(params.items);

  const finalItems: BillLineItem[] =
    cleanItems.length > 0
      ? cleanItems
      : [
          {
            id: `li_default_${Date.now()}`,
            name: (params.note || `${params.paymentMode} Transaction`).slice(0, 80),
            qty: 1,
            unitPriceEmr: Math.max(0, round2(params.subtotalEmr || params.totalEmr)),
            totalEmr: Math.max(0, round2(params.subtotalEmr || params.totalEmr)),
          },
        ];

  const payload: Record<string, unknown> = {
    docId: docId.slice(0, 40),
    paymentMode: params.paymentMode,
    isCashRegistered: Boolean(params.isCashRegistered ?? params.paymentMode === 'Cash'),
    buyerCitizenDocId: (params.buyerCitizenDocId || 'UNKNOWN').trim().slice(0, 40),
    buyerUsername: (params.buyerUsername || params.buyerCitizenDocId || 'Citizen').trim().slice(0, 40),
    items: finalItems,
    subtotalEmr: Math.max(0, round2(params.subtotalEmr)),
    taxEmr: Math.max(0, round2(params.taxEmr)),
    totalEmr: Math.max(0, round2(params.totalEmr)),
    status: params.status || 'Paid',
    madeByMark: (params.madeByMark || 'SYSTEM').trim().slice(0, 80),
  };

  if (params.txId) payload.txId = params.txId.trim().slice(0, 48);
  if (params.sellerMerchantDocId) payload.sellerMerchantDocId = params.sellerMerchantDocId.trim().slice(0, 40);
  if (params.sellerName) payload.sellerName = params.sellerName.trim().slice(0, 120);
  if (params.sellerCitizenDocId) payload.sellerCitizenDocId = params.sellerCitizenDocId.trim().slice(0, 40);
  if (params.branchCode) payload.branchCode = params.branchCode.trim().slice(0, 32);
  if (typeof params.cardTaxEmr === 'number' && params.cardTaxEmr >= 0) {
    payload.cardTaxEmr = round2(params.cardTaxEmr);
  }
  if (typeof params.totalIon === 'number' && params.totalIon >= 0) {
    payload.totalIon = roundIonTenths(params.totalIon);
  }
  if (params.note && params.note.trim()) {
    payload.note = params.note.trim().slice(0, 280);
  }

  await params.upsertDoc('bills', docKey, payload, true);

  return {
    id: docKey,
    docId: payload.docId as string,
    txId: payload.txId as string | undefined,
    paymentMode: payload.paymentMode as BillPaymentMode,
    isCashRegistered: payload.isCashRegistered as boolean,
    buyerCitizenDocId: payload.buyerCitizenDocId as string,
    buyerUsername: payload.buyerUsername as string,
    sellerMerchantDocId: payload.sellerMerchantDocId as string | undefined,
    sellerName: payload.sellerName as string | undefined,
    sellerCitizenDocId: payload.sellerCitizenDocId as string | undefined,
    branchCode: payload.branchCode as string | undefined,
    items: finalItems,
    subtotalEmr: payload.subtotalEmr as number,
    taxEmr: payload.taxEmr as number,
    cardTaxEmr: payload.cardTaxEmr as number | undefined,
    totalEmr: payload.totalEmr as number,
    totalIon: payload.totalIon as number | undefined,
    status: payload.status as TransactionBill['status'],
    note: payload.note as string | undefined,
    madeByMark: payload.madeByMark as string,
    createdAt: new Date().toISOString(),
  };
}

export function formatPrintableBillText(bill: TransactionBill): string {
  const tsIso = getBillTimestampIso(bill);
  const tsLabel = tsIso ? new Date(tsIso).toLocaleString() : 'Recorded';
  const lines: string[] = [
    '====================================',
    `CIVIC BILL / RECEIPT  ${bill.docId}`,
    bill.txId ? `TX ID: ${bill.txId}` : 'TX ID: —',
    `Date: ${tsLabel}`,
    `Payment: ${bill.paymentMode}${bill.isCashRegistered ? ' (CASH REGISTERED)' : ''}`,
    `Status: ${bill.status}`,
    '------------------------------------',
    `Buyer: ${bill.buyerUsername} (${bill.buyerCitizenDocId})`,
  ];
  if (bill.sellerName || bill.sellerMerchantDocId) {
    lines.push(
      `Seller: ${bill.sellerName || ''}${bill.sellerMerchantDocId ? ` (${bill.sellerMerchantDocId})` : ''}`.trim()
    );
  }
  lines.push('------------------------------------');
  lines.push('ITEMS:');
  for (const item of bill.items || []) {
    const sizePart = item.sizeOption ? ` [${item.sizeOption}]` : '';
    const metaParts = [item.category, item.subGroup].filter(Boolean);
    const metaPart = metaParts.length > 0 ? ` (${metaParts.join(' / ')})` : '';
    lines.push(
      `  ${item.qty}x ${item.name}${sizePart}${metaPart} @ ${formatPriceValue(item.unitPriceEmr)} EMR = ${formatPriceValue(item.totalEmr)} EMR`
    );
  }
  lines.push('------------------------------------');
  lines.push(`Subtotal:  ${formatPriceValue(bill.subtotalEmr)} EMR`);
  if (bill.taxEmr > 0) {
    lines.push(`Tax:       ${formatPriceValue(bill.taxEmr)} EMR`);
  }
  if ((bill.cardTaxEmr ?? 0) > 0) {
    lines.push(`Card Tax:  ${formatPriceValue(bill.cardTaxEmr ?? 0)} EMR`);
  }
  lines.push(`TOTAL:     ${formatPriceValue(bill.totalEmr)} EMR`);
  if ((bill.totalIon ?? 0) > 0) {
    lines.push(`ION Eqv:   ${formatPriceValue(bill.totalIon ?? 0)} ION`);
  }
  if (bill.note) {
    lines.push('------------------------------------');
    lines.push(`Note: ${bill.note}`);
  }
  lines.push(`Issued By: ${bill.madeByMark}`);
  lines.push('====================================');
  return lines.join('\n');
}

export interface UnifiedCitizenTxRow {
  key: string;
  timestampIso: string;
  txId?: string;
  billDocId?: string;
  title: string;
  counterparty: string;
  paymentMode: BillPaymentMode;
  isCashRegistered: boolean;
  amountEmr: number;
  signedAmountEmr: number;
  amountIon?: number;
  status: 'Paid' | 'Pending' | 'Refunded';
  itemCount: number;
  bill: TransactionBill;
  source: 'bill' | 'bank';
  bankDocId?: string;
  scope: 'personal' | 'business';
  businessName?: string;
  merchantDocId?: string;
}

export function findAllCitizenTransactionsAndBills(params: {
  query: string;
  citizens: Citizen[];
  bankAccounts: FinanceRecord[];
  bills: TransactionBill[];
  merchants?: FinanceRecord[];
  emrPerIon: number;
}): {
  matchedCitizens: Citizen[];
  matchedMerchants: FinanceRecord[];
  rows: UnifiedCitizenTxRow[];
} {
  const q = params.query.trim().toLowerCase();
  if (!q) {
    return { matchedCitizens: [], matchedMerchants: [], rows: [] };
  }

  const allMerchants = params.merchants || [];

  // Exact match preferred when someone types exact CZ ID or username; otherwise substring
  const exactCitizens = params.citizens.filter(
    (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
  );
  const matchedCitizens =
    exactCitizens.length > 0
      ? exactCitizens
      : params.citizens.filter(
          (c) =>
            c.docId.toLowerCase().includes(q) ||
            c.username.toLowerCase().includes(q)
        );

  const matchedDocIds = new Set(matchedCitizens.map((c) => c.docId.toLowerCase()));
  const matchedUsernames = new Set(matchedCitizens.map((c) => c.username.toLowerCase()));
  // Also allow raw query matching directly on bills even if citizen doc isn't loaded yet
  matchedDocIds.add(q);
  matchedUsernames.add(q);

  // Match businesses owned/managed by matched citizens OR directly matching the search query
  const matchedMerchants = allMerchants.filter((m) => {
    const mDocLower = (m.docId || '').toLowerCase();
    const mNameLower = (m.businessName || '').toLowerCase();
    const ownerLower = (m.citizenDocId || '').toLowerCase();
    const isManager = (m.managerCitizenDocIds || []).some((id) =>
      matchedDocIds.has(id.toLowerCase())
    );
    const isOwner = ownerLower && matchedDocIds.has(ownerLower);
    const isDirectQuery =
      mDocLower === q ||
      mNameLower === q ||
      (exactCitizens.length === 0 && (mDocLower.includes(q) || (mNameLower && mNameLower.includes(q))));
    return Boolean(isOwner || isManager || isDirectQuery);
  });

  const merchantByDocId = new Map<string, FinanceRecord>();
  const matchedMerchantDocIds = new Set<string>();
  const matchedMerchantBankIds = new Set<string>();
  const matchedMerchantBankDocIds = new Set<string>();
  for (const m of allMerchants) {
    if (m.docId) merchantByDocId.set(m.docId.toLowerCase(), m);
  }
  for (const m of matchedMerchants) {
    if (m.docId) matchedMerchantDocIds.add(m.docId.toLowerCase());
    if (m.bankAccountId) matchedMerchantBankIds.add(m.bankAccountId);
    if (m.bankDocId) matchedMerchantBankDocIds.add(m.bankDocId.toLowerCase());
  }

  const billsByTxId = new Map<string, TransactionBill>();
  const billsByDocId = new Map<string, TransactionBill>();
  for (const b of params.bills) {
    if (b.txId) billsByTxId.set(b.txId.toLowerCase(), b);
    billsByDocId.set(b.docId.toLowerCase(), b);
  }

  const rows: UnifiedCitizenTxRow[] = [];
  const coveredBillIds = new Set<string>();

  // 1. All matching bank transactions across personal & business banks owned/managed by matched citizens or matched merchants
  for (const bank of params.bankAccounts) {
    const ownerDocIdLower = (bank.citizenDocId || '').toLowerCase();
    const isMatchedOwner = matchedDocIds.has(ownerDocIdLower);
    const isMatchedMerchantBank =
      matchedMerchantBankIds.has(bank.id) ||
      (bank.docId ? matchedMerchantBankDocIds.has(bank.docId.toLowerCase()) : false);
    if (!isMatchedOwner && !isMatchedMerchantBank) continue;

    const ownerCitizen = params.citizens.find((c) => c.docId === bank.citizenDocId);
    const linkedMerchant = allMerchants.find(
      (m) =>
        m.bankAccountId === bank.id ||
        (m.bankDocId && bank.docId && m.bankDocId.toLowerCase() === bank.docId.toLowerCase())
    );
    const isBusinessBank = bank.accountType === 'Business' || Boolean(linkedMerchant);

    for (const tx of bank.transactions || []) {
      const txKey = (tx.txId || '').toLowerCase();
      const billKey = (tx.billDocId || '').toLowerCase();
      const linkedBill =
        (billKey && billsByDocId.get(billKey)) ||
        (txKey && billsByTxId.get(txKey)) ||
        undefined;

      // Only buying/selling transactions (or ones linked to a bill / with billing items) belong in Bills
      if (!isBuySellTransaction({ tx, linkedBill })) {
        continue;
      }

      if (linkedBill) {
        coveredBillIds.add(linkedBill.id);
      }

      const effectiveBill =
        linkedBill ||
        buildSyntheticBillFromTx({
          tx,
          bank,
          citizen: ownerCitizen,
          emrPerIon: params.emrPerIon,
        });

      const billMerchantDocId = (effectiveBill.sellerMerchantDocId || tx.merchantDocId || linkedMerchant?.docId || '').trim();
      const resolvedMerchant = billMerchantDocId
        ? merchantByDocId.get(billMerchantDocId.toLowerCase())
        : linkedMerchant;
      const isBusinessRow =
        isBusinessBank ||
        Boolean(billMerchantDocId) ||
        tx.type === 'MerchantSale' ||
        tx.type === 'QuickPay';
      const businessName =
        resolvedMerchant?.businessName ||
        tx.merchantName ||
        (isBusinessBank ? bank.accountLabel || effectiveBill.sellerName : undefined);

      const signedAmountEmr = round2(tx.amountEmr ?? 0);
      const absEmr = Math.abs(signedAmountEmr) || effectiveBill.totalEmr;
      rows.push({
        key: `bank_${bank.id}_${tx.id}`,
        timestampIso: tx.timestamp || getBillTimestampIso(effectiveBill),
        txId: tx.txId,
        billDocId: effectiveBill.docId,
        title: tx.note || tx.type,
        counterparty:
          tx.counterparty || effectiveBill.sellerName || bank.accountLabel || bank.docId,
        paymentMode: effectiveBill.paymentMode,
        isCashRegistered: effectiveBill.isCashRegistered,
        amountEmr: absEmr,
        signedAmountEmr,
        amountIon: tx.amountIon ?? effectiveBill.totalIon,
        status: effectiveBill.status,
        itemCount: effectiveBill.items?.length || 0,
        bill: effectiveBill,
        source: linkedBill ? 'bill' : 'bank',
        bankDocId: bank.docId,
        scope: isBusinessRow ? 'business' : 'personal',
        businessName: isBusinessRow ? businessName : undefined,
        merchantDocId: billMerchantDocId || undefined,
      });
    }
  }

  // Track all bill txIds covered by a bank row so standalone duplicate bills are skipped
  const coveredBillTxLower = new Set<string>();
  for (const r of rows) {
    if (r.txId) coveredBillTxLower.add(r.txId.toLowerCase());
  }

  // 2. All standalone / cash-registered / business bills matching buyer, seller CZ ID, owned/managed merchant, or business name
  for (const bill of params.bills) {
    if (coveredBillIds.has(bill.id)) continue;
    const txLower = (bill.txId || '').toLowerCase();
    if (txLower && coveredBillTxLower.has(txLower)) continue;

    const buyerIdLower = (bill.buyerCitizenDocId || '').toLowerCase();
    const buyerUserLower = (bill.buyerUsername || '').toLowerCase();
    const sellerIdLower = (bill.sellerCitizenDocId || '').toLowerCase();
    const sellerMerchantLower = (bill.sellerMerchantDocId || '').toLowerCase();
    const sellerNameLower = (bill.sellerName || '').toLowerCase();

    const isBuyerMatch =
      matchedDocIds.has(buyerIdLower) ||
      matchedUsernames.has(buyerUserLower) ||
      (exactCitizens.length === 0 && (buyerIdLower.includes(q) || buyerUserLower.includes(q)));
    const isSellerCitizenMatch =
      Boolean(sellerIdLower) && matchedDocIds.has(sellerIdLower);
    const isSellerMerchantMatch =
      (Boolean(sellerMerchantLower) && matchedMerchantDocIds.has(sellerMerchantLower)) ||
      (exactCitizens.length === 0 &&
        ((Boolean(sellerMerchantLower) && sellerMerchantLower.includes(q)) ||
          (Boolean(sellerNameLower) && sellerNameLower.includes(q))));

    if (!isBuyerMatch && !isSellerCitizenMatch && !isSellerMerchantMatch) continue;

    const resolvedMerchant = sellerMerchantLower
      ? merchantByDocId.get(sellerMerchantLower)
      : undefined;
    const isBusinessRow =
      Boolean(bill.sellerMerchantDocId) ||
      isSellerMerchantMatch ||
      (Boolean(resolvedMerchant));
    const isIncoming = isSellerCitizenMatch || isSellerMerchantMatch;

    const tsIso = getBillTimestampIso(bill);
    rows.push({
      key: `bill_${bill.id}`,
      timestampIso: tsIso,
      txId: bill.txId,
      billDocId: bill.docId,
      title:
        bill.items.length > 0
          ? bill.items.map((i) => `${i.qty}× ${i.name}`).join(', ')
          : bill.note || `${bill.paymentMode} Bill`,
      counterparty: isBuyerMatch
        ? bill.sellerName || bill.sellerMerchantDocId || 'Merchant / Counterparty'
        : `${bill.buyerUsername} (${bill.buyerCitizenDocId})`,
      paymentMode: bill.paymentMode,
      isCashRegistered: bill.isCashRegistered,
      amountEmr: bill.totalEmr,
      signedAmountEmr: isIncoming && !isBuyerMatch ? bill.totalEmr : -bill.totalEmr,
      amountIon: bill.totalIon,
      status: bill.status,
      itemCount: bill.items?.length || 0,
      bill,
      source: 'bill',
      scope: isBusinessRow ? 'business' : 'personal',
      businessName: isBusinessRow
        ? resolvedMerchant?.businessName || bill.sellerName || bill.sellerMerchantDocId
        : undefined,
      merchantDocId: bill.sellerMerchantDocId,
    });
  }

  rows.sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''));
  return { matchedCitizens, matchedMerchants, rows };
}
