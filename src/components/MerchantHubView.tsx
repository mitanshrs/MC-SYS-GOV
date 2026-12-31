import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Banknote,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Hash,
  Landmark,
  Link2,
  Lock,
  Nfc,
  Plus,
  Receipt,
  Scale,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BankTransaction, BillLineItem, FinanceRecord, TransactionBill } from '../types/civic';
import {
  emrToIon,
  formatMat,
  generateAvailablePaymentNumber,
  formatPriceValue,
  generateBankTxId,
  generateDocId,
  ionToEmr,
  roundEmrPrice,
  roundIonTenths,
} from '../lib/currency';
import { verifySecret } from '../lib/security';
import {
  DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
  getCardLimits,
  isQuickPayNetworkEligible,
} from '../lib/bankLimits';
import {
  CARD_PAYMENT_TAX_PCT,
  CARD_PIN_REQUIRED_THRESHOLD_PCT,
  calculateCardPaymentTax,
  getCardVerificationRequirement,
} from '../lib/bankEconomics';
import { FindBar } from './FindBar';
import { CitizenCodeInput } from './CitizenCodeInput';
import { DynamicUpiQrCard, formatPaymentNumberDisplay } from './DynamicUpiQrCard';
import { queueCardCashbackIfEligible } from '../lib/cardRewards';
import { TransactionRefundControl } from './TransactionRefundControl';
import { BillItemsEditor } from './BillItemsEditor';
import { BillReceiptModal } from './BillReceiptModal';
import { LegalDocsView } from './LegalDocsView';
import { getBusinessPendingLegalDocCount } from '../lib/legalDocs';
import {
  buildSyntheticBillFromTx,
  calculateBillTotals,
  createTransactionBill,
  getBillTimestampIso,
  inferPaymentModeFromTx,
  isBuySellTransaction,
} from '../lib/billReceipts';

const BUSINESS_CATEGORIES = [
  'Retail',
  'Food & Tavern',
  'Services',
  'Logistics',
  'Real Estate',
  'Manufacturing',
  'Other',
];

const BUSINESS_UPI_PROVIDERS = [
  '@mcmerchant',
  '@civicpay',
  '@mcbank',
  '@federalupi',
  '@emeraldpay',
];

const QUICK_POS_AMOUNTS = [10, 25, 50, 100, 250];

interface PosReceipt {
  txId: string;
  merchantName: string;
  amountEmr: number;
  customerTotalEmr: number;
  merchantNetEmr: number;
  taxEmr: number;
  cardTaxEmr: number;
  cardTaxPaidBy: 'Free' | 'Customer' | 'Merchant';
  customerLabel: string;
  methodLabel: string;
  note?: string;
  timestamp: string;
}

interface MerchantHubViewProps {
  scopedCitizenDocId?: string;
}

function normalizeCardDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function MerchantHubView({ scopedCitizenDocId }: MerchantHubViewProps) {
  const {
    registry,
    territories,
    citizens,
    branches,
    bankAccounts,
    bankCards,
    merchants,
    plots,
    mapFeatures,
    quickPayCodes,
    paymentRequests,
    bills,
    taxBills,
    legalDocs,
    operatorSession,
    isRegistryOwner,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const isCitizenScoped = Boolean(scopedCitizenDocId);

  const visibleMerchants = useMemo(() => {
    if (scopedCitizenDocId) {
      const czLower = scopedCitizenDocId.toLowerCase();
      return merchants.filter(
        (m) =>
          (m.citizenDocId || '').toLowerCase() === czLower ||
          (m.managerCitizenDocIds || []).some((id) => id.toLowerCase() === czLower)
      );
    }
    return merchants;
  }, [merchants, scopedCitizenDocId]);

  const [bizBillFilter, setBizBillFilter] = useState<'all' | 'cash' | 'online' | 'pending' | 'refunded'>('all');

  const [selectedMerchantId, setSelectedMerchantId] = useState<string>('');
  const [showRegisterForm, setShowRegisterForm] = useState<boolean>(false);
  const [showLegalDocs, setShowLegalDocs] = useState<boolean>(false);
  const [posMode, setPosMode] = useState<'quickpay' | 'card' | 'paynum' | 'cash'>('quickpay');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);
  const [posItems, setPosItems] = useState<BillLineItem[]>([]);
  const [cashBuyerDocId, setCashBuyerDocId] = useState<string>('');
  const [cashAmount, setCashAmount] = useState<string>('');
  const [cashNote, setCashNote] = useState<string>('');
  const [activeBillModal, setActiveBillModal] = useState<TransactionBill | null>(null);

  // Link Unbilled Incoming UPI / Bank Transaction to a Bill
  const [linkTx, setLinkTx] = useState<BankTransaction | null>(null);
  const [linkTab, setLinkTab] = useState<'new' | 'existing'>('new');
  const [linkBuyerDocId, setLinkBuyerDocId] = useState('');
  const [linkItems, setLinkItems] = useState<BillLineItem[]>([]);
  const [linkTaxPct, setLinkTaxPct] = useState('0');
  const [linkNote, setLinkNote] = useState('');
  const [linkExistingSearch, setLinkExistingSearch] = useState('');

  // Business Registration Form State
  const [regOwnerDocId, setRegOwnerDocId] = useState<string>(
    scopedCitizenDocId || citizens[0]?.docId || ''
  );
  const [regBusinessName, setRegBusinessName] = useState('');
  const [regCategory, setRegCategory] = useState(BUSINESS_CATEGORIES[0]);
  const [regAreaCode, setRegAreaCode] = useState(
    territories.find((t) => t.kind === 'city')?.fullCode ||
      territories[0]?.fullCode ||
      'MC-01'
  );
  const [regBranchCode, setRegBranchCode] = useState(
    branches[0]?.branchCode || 'BR-MC01-MAIN'
  );
  const [regUpiHandle, setRegUpiHandle] = useState('');
  const [regUpiProvider, setRegUpiProvider] = useState(BUSINESS_UPI_PROVIDERS[0]);
  const [regTaxRate, setRegTaxRate] = useState('5');

  // POS Quick Pay State
  const [qpAmount, setQpAmount] = useState('');
  const [qpCodeInput, setQpCodeInput] = useState('');
  const [qpNote, setQpNote] = useState('');

  // POS Card Terminal State
  const [cardAmount, setCardAmount] = useState('');
  const [cardNumberInput, setCardNumberInput] = useState('');
  const [cardExpInput, setCardExpInput] = useState('');
  const [cardPinInput, setCardPinInput] = useState('');
  const [cardNote, setCardNote] = useState('');

  // Shared POS tick-box: Charge card payment tax to customer vs merchant absorbs it
  const [chargeCardPaymentTax, setChargeCardPaymentTax] = useState(false);

  // POS Payment Number & Dynamic UPI Request State
  const [pnAmount, setPnAmount] = useState('');
  const [pnNote, setPnNote] = useState('');
  const [pnTargetUpi, setPnTargetUpi] = useState('');

  // Extra Business Account / UPI State
  const [showAddBizBank, setShowAddBizBank] = useState(false);
  const [extraBankLabel, setExtraBankLabel] = useState('');
  const [extraBankBranch, setExtraBankBranch] = useState(
    branches[0]?.branchCode || 'BR-MC01-MAIN'
  );
  const [extraUpiSlug, setExtraUpiSlug] = useState('');
  const [extraUpiProvider, setExtraUpiProvider] = useState(BUSINESS_UPI_PROVIDERS[0]);

  // Business Ownership Transfer State
  const [showTransferBiz, setShowTransferBiz] = useState(false);
  const [transferNewOwnerCzId, setTransferNewOwnerCzId] = useState('');

  // Gov Business Tax Assessment State (non-scoped mode)
  const [govTaxIon, setGovTaxIon] = useState('25');

  // Sales History Search
  const [salesSearch, setSalesSearch] = useState('');

  const activeMerchant = useMemo(() => {
    if (visibleMerchants.length === 0) return null;
    return (
      visibleMerchants.find((m) => m.id === selectedMerchantId) ||
      visibleMerchants[0]
    );
  }, [visibleMerchants, selectedMerchantId]);

  const merchantOwner = useMemo(
    () =>
      activeMerchant
        ? citizens.find((c) => c.docId === activeMerchant.citizenDocId) || null
        : null,
    [activeMerchant, citizens]
  );

  const merchantPrimaryBank = useMemo(() => {
    if (!activeMerchant) return null;
    return (
      bankAccounts.find((b) => b.id === activeMerchant.bankAccountId) ||
      bankAccounts.find((b) => b.docId === activeMerchant.bankDocId) ||
      null
    );
  }, [activeMerchant, bankAccounts]);

  const ownerBusinessBanks = useMemo(() => {
    if (!activeMerchant) return [];
    return bankAccounts.filter(
      (b) =>
        b.citizenDocId === activeMerchant.citizenDocId &&
        b.accountType === 'Business'
    );
  }, [activeMerchant, bankAccounts]);

  const merchantBusinessTaxes = useMemo(() => {
    if (!activeMerchant) return [];
    return taxBills.filter(
      (t) =>
        t.citizenDocId === activeMerchant.citizenDocId &&
        (t.category === 'Business' || t.linkedPlotDocId === activeMerchant.docId)
    );
  }, [activeMerchant, taxBills]);

  const unpaidBusinessTaxes = useMemo(
    () => merchantBusinessTaxes.filter((t) => t.status !== 'Paid'),
    [merchantBusinessTaxes]
  );

  // Shop / Business Plot Assets legally owned under this Business Name (transfer automatically with business)
  const linkedBusinessPlots = useMemo(() => {
    if (!activeMerchant) return [];
    const bizId = activeMerchant.docId.toLowerCase();
    const bizName = (activeMerchant.businessName || '').trim().toLowerCase();
    return plots.filter(
      (pl) =>
        (pl.ownerBusinessDocId && pl.ownerBusinessDocId.toLowerCase() === bizId) ||
        (pl.ownershipType === 'private_business' &&
          bizName &&
          (pl.ownerBusinessName || '').trim().toLowerCase() === bizName)
    );
  }, [activeMerchant, plots]);

  const linkedBusinessFeatures = useMemo(() => {
    if (!activeMerchant) return [];
    const bizId = activeMerchant.docId.toLowerCase();
    return mapFeatures.filter(
      (mf) =>
        (mf.merchantDocId && mf.merchantDocId.toLowerCase() === bizId) ||
        (mf.ownerBusinessDocId && mf.ownerBusinessDocId.toLowerCase() === bizId)
    );
  }, [activeMerchant, mapFeatures]);

  // Live Quick Pay Code Resolution (Visa & Mastercard Q Pay Enabled Only)
  const matchedQuickPay = useMemo(() => {
    const clean = qpCodeInput.replace(/\D/g, '');
    if (clean.length < 6) return null;
    const exact = quickPayCodes.find((q) => q.quickPayCode === clean);
    if (!exact) return null;
    const customer = citizens.find((c) => c.docId === exact.citizenDocId) || null;
    const card = exact.cardId
      ? bankCards.find((c) => c.id === exact.cardId) || null
      : null;
    const bank =
      bankAccounts.find((b) => b.id === exact.bankAccountId) ||
      (card ? bankAccounts.find((b) => b.id === card.bankAccountId) : null) ||
      null;
    const cardLimits = card ? getCardLimits(card) : null;
    const cardEligible = Boolean(
      card && card.status === 'Active' && isQuickPayNetworkEligible(card)
    );
    const qPayEnabled = Boolean(cardEligible && cardLimits?.quickPayEnabled);
    const effectiveQPayCapEmr = cardLimits
      ? exact.maxAmountEmr && exact.maxAmountEmr > 0
        ? Math.min(exact.maxAmountEmr, cardLimits.quickPayLimitEmr)
        : cardLimits.quickPayLimitEmr
      : 0;
    return {
      record: exact,
      customer,
      card,
      bank,
      cardLimits,
      cardEligible,
      qPayEnabled,
      effectiveQPayCapEmr,
    };
  }, [qpCodeInput, quickPayCodes, citizens, bankCards, bankAccounts]);

  // Live Card Resolution by Card Number first (so below user-set EXP % threshold, EXP is optional!)
  const matchedCard = useMemo(() => {
    const digits = normalizeCardDigits(cardNumberInput);
    if (digits.length < 12) return null;

    const card = bankCards.find(
      (c) => normalizeCardDigits(c.cardNumber || '') === digits
    );
    if (!card) return null;

    const customer = citizens.find((c) => c.docId === card.citizenDocId) || null;
    const linkedBank =
      bankAccounts.find((b) => b.id === card.bankAccountId) ||
      bankAccounts.find((b) => b.docId === card.bankDocId) ||
      null;
    const cardLimits = getCardLimits(card);

    let remainingLimitEmr = 0;
    if (card.cardType === 'Credit') {
      remainingLimitEmr = Math.max(
        0,
        cardLimits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0)
      );
    } else {
      const bankBal = Math.max(0, linkedBank?.emeraldBalance ?? 0);
      remainingLimitEmr = Math.min(bankBal, cardLimits.transactionLimitEmr);
    }

    const expMatches =
      cardExpInput.trim().length >= 4 &&
      (card.cardExpiry || '').trim().toLowerCase() ===
        cardExpInput.trim().toLowerCase();

    return {
      card,
      customer,
      linkedBank,
      cardLimits,
      transactionLimitEmr: cardLimits.transactionLimitEmr,
      remainingLimitEmr,
      expMatches,
    };
  }, [cardNumberInput, cardExpInput, bankCards, citizens, bankAccounts]);

  const parsedQpAmount = Number(qpAmount) || 0;
  const qpCardTaxPreview = useMemo(
    () =>
      calculateCardPaymentTax(
        parsedQpAmount,
        matchedQuickPay?.card?.cardNetwork,
        chargeCardPaymentTax
      ),
    [parsedQpAmount, matchedQuickPay?.card?.cardNetwork, chargeCardPaymentTax]
  );

  const parsedCardAmount = Number(cardAmount) || 0;
  const posCardTaxPreview = useMemo(
    () =>
      calculateCardPaymentTax(
        parsedCardAmount,
        matchedCard?.card.cardNetwork,
        chargeCardPaymentTax
      ),
    [parsedCardAmount, matchedCard?.card.cardNetwork, chargeCardPaymentTax]
  );

  const cardAuthCheck = useMemo(() => {
    if (!matchedCard) return null;
    return getCardVerificationRequirement(
      matchedCard.card,
      posCardTaxPreview.customerTotalEmr
    );
  }, [matchedCard, posCardTaxPreview.customerTotalEmr]);

  const cardExceedsTxLimit = Boolean(
    matchedCard &&
      posCardTaxPreview.customerTotalEmr > matchedCard.transactionLimitEmr
  );
  const cardExceedsFullLimit = Boolean(
    matchedCard &&
      (posCardTaxPreview.customerTotalEmr > matchedCard.remainingLimitEmr ||
        posCardTaxPreview.customerTotalEmr > matchedCard.transactionLimitEmr)
  );
  const cardRequiresExp = Boolean(
    matchedCard &&
      cardAuthCheck?.requiresExp &&
      parsedCardAmount > 0 &&
      !cardExceedsFullLimit
  );
  const cardRequiresPin = Boolean(
    matchedCard &&
      cardAuthCheck?.requiresPin &&
      parsedCardAmount > 0 &&
      !cardExceedsFullLimit
  );

  // Merchant Payment Numbers (dynamic QR / request links)
  const merchantPaymentRequests = useMemo(() => {
    if (!activeMerchant) return [];
    return paymentRequests.filter(
      (r) =>
        r.merchantId === activeMerchant.id ||
        r.merchantDocId === activeMerchant.docId ||
        r.bankAccountId === activeMerchant.bankAccountId
    );
  }, [paymentRequests, activeMerchant]);

  const resolvedPnTarget = useMemo(() => {
    const raw = pnTargetUpi.trim().toLowerCase();
    if (!raw) return null;
    const bankByUpi = bankAccounts.find(
      (b) =>
        (b.status || 'Active') === 'Active' &&
        (b.upiIds || []).some((u) => u.toLowerCase() === raw)
    );
    if (bankByUpi) {
      const cz = citizens.find((c) => c.docId === bankByUpi.citizenDocId) || null;
      return {
        citizen: cz,
        bank: bankByUpi,
        upiId: (bankByUpi.upiIds || []).find((u) => u.toLowerCase() === raw) || raw,
      };
    }
    const cz = citizens.find(
      (c) => c.docId.toLowerCase() === raw || c.username.toLowerCase() === raw
    );
    if (cz) {
      const defBank =
        bankAccounts.find(
          (b) =>
            b.citizenDocId === cz.docId &&
            (b.status || 'Active') === 'Active' &&
            b.isDefaultUsernameReceive
        ) ||
        bankAccounts.find(
          (b) => b.citizenDocId === cz.docId && (b.status || 'Active') === 'Active'
        ) ||
        null;
      return {
        citizen: cz,
        bank: defBank,
        upiId: defBank?.upiIds?.[0] || `${cz.username.toLowerCase()}@civicpay`,
      };
    }
    return null;
  }, [pnTargetUpi, bankAccounts, citizens]);

  // Sales History across merchant business bank account(s), including incoming bank/UPI transfers
  const merchantSalesHistory = useMemo(() => {
    if (!merchantPrimaryBank) return [];
    const list: BankTransaction[] = (merchantPrimaryBank.transactions || []).filter((tx) => {
      if (
        tx.type === 'MerchantSale' ||
        tx.type === 'UPIPayment' ||
        tx.type === 'QuickPay' ||
        tx.type === 'PaymentRequest' ||
        tx.type === 'TaxPayment' ||
        tx.type === 'Refund'
      ) {
        return true;
      }
      if (
        (tx.type === 'Transfer' || tx.type === 'BranchTransfer') &&
        ((tx.amountEmr ?? 0) > 0 || (tx.amountIon ?? 0) > 0)
      ) {
        return true;
      }
      return false;
    });
    return list;
  }, [merchantPrimaryBank]);

  const linkedStoreMenuItems = useMemo(() => {
    if (!activeMerchant) return [];
    const matching = mapFeatures.filter(
      (mf) =>
        mf.merchantDocId === activeMerchant.docId ||
        (activeMerchant.chainGroup &&
          mf.chainGroup &&
          mf.chainGroup.toLowerCase() === activeMerchant.chainGroup.toLowerCase())
    );
    const seen = new Set<string>();
    const out = [];
    for (const mf of matching) {
      for (const item of mf.menuItems || []) {
        const key = `${item.name.toLowerCase()}_${item.priceEmr ?? 0}_${item.priceIon ?? 0}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  }, [activeMerchant, mapFeatures]);

  const merchantBills = useMemo(() => {
    if (!activeMerchant) return [];
    const mDocLower = activeMerchant.docId.toLowerCase();
    const mNameLower = (activeMerchant.businessName || '').trim().toLowerCase();
    return bills
      .filter((b) => {
        if (b.sellerMerchantDocId && b.sellerMerchantDocId.toLowerCase() === mDocLower) {
          return true;
        }
        if (
          !b.sellerMerchantDocId &&
          mNameLower &&
          (b.sellerName || '').trim().toLowerCase() === mNameLower
        ) {
          return true;
        }
        return false;
      })
      .sort((a, b) => getBillTimestampIso(b).localeCompare(getBillTimestampIso(a)));
  }, [activeMerchant, bills]);

  const filteredMerchantBills = useMemo(() => {
    return merchantBills.filter((b) => {
      if (bizBillFilter === 'cash') return b.isCashRegistered || b.paymentMode === 'Cash';
      if (bizBillFilter === 'online') return !b.isCashRegistered && b.paymentMode !== 'Cash';
      if (bizBillFilter === 'pending') return b.status === 'Pending';
      if (bizBillFilter === 'refunded') return b.status === 'Refunded';
      return true;
    });
  }, [merchantBills, bizBillFilter]);

  const handlePosItemsChange = (next: BillLineItem[]) => {
    setPosItems(next);
    const sub = roundEmrPrice(next.reduce((s, it) => s + it.totalEmr, 0));
    if (sub > 0) {
      if (posMode === 'quickpay') setQpAmount(String(sub));
      if (posMode === 'card') setCardAmount(String(sub));
      if (posMode === 'cash') setCashAmount(String(sub));
      if (posMode === 'paynum') setPnAmount(String(sub));
    }
  };

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    if (!q) return merchantSalesHistory.slice(0, 20);
    return merchantSalesHistory
      .filter((tx) =>
        [
          tx.txId || '',
          tx.type,
          tx.counterparty || '',
          tx.upiId || '',
          tx.note || '',
          String(tx.amountEmr ?? ''),
          String(tx.amountIon ?? ''),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 30);
  }, [merchantSalesHistory, salesSearch]);

  const allBankTxIdsLower = useMemo(() => {
    const set = new Set<string>();
    for (const b of bankAccounts) {
      for (const t of b.transactions || []) {
        if (t.txId) set.add(t.txId.toLowerCase());
      }
    }
    return set;
  }, [bankAccounts]);

  const linkableExistingBills = useMemo(() => {
    const q = linkExistingSearch.trim().toLowerCase();
    return merchantBills.filter((b) => {
      const isPending = b.status === 'Pending';
      const hasBankTx = Boolean(b.txId && allBankTxIdsLower.has(b.txId.toLowerCase()));
      const eligible = isPending || !b.txId || !hasBankTx;
      if (!eligible) return false;
      if (!q) return true;
      return [
        b.docId,
        b.buyerUsername,
        b.buyerCitizenDocId,
        b.note || '',
        String(b.totalEmr),
        b.items.map((i) => i.name).join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [merchantBills, allBankTxIdsLower, linkExistingSearch]);

  const resolveBuyerForTx = (tx: BankTransaction) => {
    const cp = (tx.counterparty || '').trim();
    const cpLower = cp.toLowerCase();
    const cpFirstToken = cpLower.split(/\s*\(/)[0]?.trim() || '';
    const upiLower = (tx.upiId || '').trim().toLowerCase();

    if (upiLower) {
      const senderBank = bankAccounts.find((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === upiLower)
      );
      if (senderBank?.citizenDocId) {
        const cz = citizens.find((c) => c.docId === senderBank.citizenDocId);
        if (cz) return cz;
      }
    }
    if (tx.txId) {
      const senderBankByTx = bankAccounts.find(
        (b) =>
          b.id !== merchantPrimaryBank?.id &&
          (b.transactions || []).some((t) => t.txId === tx.txId)
      );
      if (senderBankByTx?.citizenDocId) {
        const cz = citizens.find((c) => c.docId === senderBankByTx.citizenDocId);
        if (cz) return cz;
      }
    }
    return (
      citizens.find(
        (c) =>
          c.docId.toLowerCase() === cpLower ||
          c.username.toLowerCase() === cpLower ||
          (cpFirstToken && c.username.toLowerCase() === cpFirstToken)
      ) || null
    );
  };

  const openLinkBillModal = (tx: BankTransaction) => {
    const guessedBuyer = resolveBuyerForTx(tx);
    setLinkTx(tx);
    setLinkTab('new');
    setLinkBuyerDocId(guessedBuyer?.docId || '');
    setLinkItems([]);
    setLinkTaxPct(String(activeMerchant?.taxRatePct ?? 0));
    setLinkNote(tx.note || '');
    setLinkExistingSearch('');
  };

  const patchBillLinkAcrossBanks = async (
    targetTx: BankTransaction,
    billDocId: string,
    billItems: BillLineItem[]
  ) => {
    if (!activeMerchant || !merchantPrimaryBank) return;
    const matchTx = (t: BankTransaction) =>
      t.id === targetTx.id || (Boolean(targetTx.txId) && t.txId === targetTx.txId);

    const patchFields = {
      billDocId,
      billItems,
      merchantId: activeMerchant.id,
      merchantDocId: activeMerchant.docId,
      merchantName: activeMerchant.businessName || activeMerchant.docId,
    };

    const merchantBankUpdated = (merchantPrimaryBank.transactions || []).map((t) =>
      matchTx(t) ? { ...t, ...patchFields } : t
    );
    await upsertDoc('finance', merchantPrimaryBank.id, {
      transactions: merchantBankUpdated,
    });

    if (targetTx.txId) {
      const otherBanks = bankAccounts.filter(
        (b) =>
          b.id !== merchantPrimaryBank.id &&
          (b.transactions || []).some((t) => t.txId === targetTx.txId)
      );
      for (const other of otherBanks) {
        const updatedOtherTxs = (other.transactions || []).map((t) =>
          t.txId === targetTx.txId ? { ...t, ...patchFields } : t
        );
        await upsertDoc('finance', other.id, {
          transactions: updatedOtherTxs,
        });
      }
    }
  };

  const handleLinkCreateNewBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkTx || !activeMerchant || !merchantPrimaryBank || busy) return;
    const txEmrAmt =
      (linkTx.amountEmr ?? 0) > 0
        ? roundEmrPrice(linkTx.amountEmr!)
        : (linkTx.amountIon ?? 0) > 0
        ? roundEmrPrice(ionToEmr(linkTx.amountIon!, emrPerIon))
        : 0;
    const txIonAmt = (linkTx.amountIon ?? 0) > 0 ? roundIonTenths(linkTx.amountIon!) : undefined;
    const taxRate = Math.max(0, Math.min(100, Number(linkTaxPct) || 0));
    const effectiveItems: BillLineItem[] =
      linkItems.length > 0
        ? linkItems
        : [
            {
              id: `li_lnk_${Date.now()}`,
              name: (linkNote.trim() || linkTx.note || 'UPI Purchase').slice(0, 80),
              qty: 1,
              unitPriceEmr: txEmrAmt,
              ...(txIonAmt !== undefined ? { unitPriceIon: txIonAmt, totalIon: txIonAmt } : {}),
              totalEmr: txEmrAmt,
            },
          ];
    const totals = calculateBillTotals(effectiveItems, taxRate, 0, emrPerIon);
    const chosenBuyer = linkBuyerDocId
      ? citizens.find((c) => c.docId.toLowerCase() === linkBuyerDocId.trim().toLowerCase()) ||
        null
      : resolveBuyerForTx(linkTx);

    setBusy(true);
    try {
      const createdBill = await createTransactionBill({
        upsertDoc,
        txId: linkTx.txId,
        paymentMode: inferPaymentModeFromTx(linkTx),
        isCashRegistered: false,
        buyerCitizenDocId: chosenBuyer?.docId || linkBuyerDocId.trim() || 'CUSTOMER',
        buyerUsername: chosenBuyer?.username || linkTx.counterparty || 'Customer',
        sellerMerchantDocId: activeMerchant.docId,
        sellerName: activeMerchant.businessName || activeMerchant.docId,
        sellerCitizenDocId: activeMerchant.citizenDocId,
        branchCode: merchantPrimaryBank.branchCode,
        items: effectiveItems,
        subtotalEmr: totals.subtotalEmr,
        taxEmr: totals.taxEmr,
        totalEmr: totals.totalEmr > 0 ? totals.totalEmr : txEmrAmt,
        totalIon: txIonAmt ?? (totals.totalIon > 0 ? totals.totalIon : undefined),
        status: 'Paid',
        note: linkNote.trim() || linkTx.note || `Linked to ${linkTx.txId || linkTx.type}`,
        madeByMark:
          operatorSession?.officialMark || `MR-${activeMerchant.docId}`,
        scopeCode: 'LNK',
      });

      await patchBillLinkAcrossBanks(linkTx, createdBill.docId, createdBill.items);

      setLinkTx(null);
      setActiveBillModal(createdBill);
      notify(`Created & linked bill ${createdBill.docId} to ${linkTx.txId || 'transaction'}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create & link bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleLinkToExistingBill = async (bill: TransactionBill) => {
    if (!linkTx || !activeMerchant || !merchantPrimaryBank || busy) return;
    const guessedBuyer = resolveBuyerForTx(linkTx);
    const shouldReplaceBuyer =
      !bill.buyerCitizenDocId ||
      bill.buyerCitizenDocId === 'PENDING' ||
      bill.buyerCitizenDocId === 'UNKNOWN';

    const updatePayload: Record<string, unknown> = {
      status: 'Paid',
    };
    if (linkTx.txId) {
      updatePayload.txId = linkTx.txId.slice(0, 48);
    }
    if (bill.status === 'Pending' || bill.paymentMode === 'Other') {
      updatePayload.paymentMode = inferPaymentModeFromTx(linkTx);
    }
    if (shouldReplaceBuyer && (guessedBuyer || linkTx.counterparty)) {
      updatePayload.buyerCitizenDocId = (guessedBuyer?.docId || 'CUSTOMER').slice(0, 40);
      updatePayload.buyerUsername = (guessedBuyer?.username || linkTx.counterparty || 'Customer').slice(0, 40);
    }

    setBusy(true);
    try {
      await upsertDoc('bills', bill.id, updatePayload);
      await patchBillLinkAcrossBanks(linkTx, bill.docId, bill.items);

      const updatedBill: TransactionBill = {
        ...bill,
        txId: (updatePayload.txId as string) || bill.txId,
        status: 'Paid',
        paymentMode: (updatePayload.paymentMode as TransactionBill['paymentMode']) || bill.paymentMode,
        buyerCitizenDocId: (updatePayload.buyerCitizenDocId as string) || bill.buyerCitizenDocId,
        buyerUsername: (updatePayload.buyerUsername as string) || bill.buyerUsername,
      };
      setLinkTx(null);
      setActiveBillModal(updatedBill);
      notify(`Linked transaction ${linkTx.txId || ''} to bill ${bill.docId}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to link bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    notify(`${label} copied: ${val}`, 'success');
  };

  const maybeEmitBigPaymentAlert = async (
    targetBank: FinanceRecord,
    amountEmr: number,
    title: string,
    message: string,
    actorMark: string
  ) => {
    const threshold = targetBank.bigPaymentAlertEmr ?? 500;
    if (threshold <= 0 || amountEmr < threshold) return;
    const alrDocId = generateDocId('ALR', targetBank.branchCode || 'BNK');
    await upsertDoc(
      'finance',
      `alr_${alrDocId.toLowerCase()}`,
      {
        kind: 'bank_alert',
        docId: alrDocId.slice(0, 40),
        citizenDocId: (targetBank.citizenDocId || '').slice(0, 40),
        bankAccountId: targetBank.id.slice(0, 128),
        bankDocId: targetBank.docId.slice(0, 40),
        branchCode: (targetBank.branchCode || 'BR-MAIN').slice(0, 32),
        alertType: 'BigPayment',
        severity: 'high',
        title: title.slice(0, 120),
        message: message.slice(0, 320),
        amountEmr,
        read: false,
        status: 'Active',
        madeByMark: actorMark.slice(0, 80),
      },
      true
    );
  };

  // ---------------------------------------------------------------------------
  // 1. Register New Business (Merchant + Business Bank + Business UPI + Business Tax)
  // ---------------------------------------------------------------------------
  const handleRegisterBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const ownerDocId = scopedCitizenDocId || regOwnerDocId;
    const owner = citizens.find((c) => c.docId === ownerDocId);
    if (!owner) {
      notify('Select a valid Citizen ID (CZ) owner for this business.', 'error');
      return;
    }

    const cleanName = regBusinessName.trim();
    if (cleanName.length < 2) {
      notify('Enter a business name (at least 2 characters).', 'error');
      return;
    }

    const rawSlug = (
      regUpiHandle.trim() || cleanName.toLowerCase().replace(/[^a-z0-9]/g, '')
    )
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 32);

    if (rawSlug.length < 2) {
      notify('Enter a valid Business UPI handle (letters/numbers).', 'error');
      return;
    }

    const fullUpiId = `${rawSlug}${regUpiProvider}`;
    const upiTaken =
      bankAccounts.some((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === fullUpiId.toLowerCase())
      ) ||
      merchants.some(
        (m) => (m.businessUpiId || '').toLowerCase() === fullUpiId.toLowerCase()
      );
    if (upiTaken) {
      notify(`Business UPI ID "${fullUpiId}" is already taken. Try another handle.`, 'error');
      return;
    }

    const parsedTaxRate = Math.min(25, Math.max(0, Number(regTaxRate) || 5));
    const chosenBranch =
      branches.find((b) => b.branchCode === regBranchCode) || branches[0];
    const branchCode = (chosenBranch?.branchCode || regBranchCode || 'BR-MC01-MAIN').slice(0, 32);
    const branchName = (chosenBranch?.branchName || 'Civic Central Main Branch').slice(0, 120);
    const areaCode = (regAreaCode || owner.homeAreaCode || 'MC-01').slice(0, 40);

    const actorMark = operatorSession
      ? operatorSession.officialMark
      : `CZ:${owner.username}`;

    setBusy(true);
    try {
      const bankDocId = generateDocId('BK', branchCode);
      const bankKey = `bank_${bankDocId.toLowerCase()}`;

      // 1. Provision dedicated Business Bank Account with Business UPI ID
      await upsertDoc(
        'finance',
        bankKey,
        {
          kind: 'bank',
          docId: bankDocId.slice(0, 40),
          citizenDocId: owner.docId.slice(0, 40),
          branchCode,
          branchName,
          areaCode,
          accountType: 'Business',
          accountLabel: `${cleanName} Business`.slice(0, 100),
          upiIds: [fullUpiId],
          isDefaultUsernameReceive: false,
          usernameWithdrawLimitEmr: 500,
          appCodeWithdrawLimitEmr: 2000,
          upiPayLimitEmr: DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
          bigPaymentAlertEmr: 500,
          emeraldBalance: 0,
          matVaultIon: 0,
          transactions: [],
          status: 'Active',
          madeByMark: actorMark.slice(0, 80),
          approvedByMark: 'GOV-MERCHANT-REG',
          approvalStatus: 'Approved',
        },
        true
      );

      // 2. Provision Merchant Record
      const merchantDocId = generateDocId('MR', areaCode);
      const merchantKey = `mr_${merchantDocId.toLowerCase()}`;
      await upsertDoc(
        'finance',
        merchantKey,
        {
          kind: 'merchant',
          docId: merchantDocId.slice(0, 40),
          citizenDocId: owner.docId.slice(0, 40),
          businessName: cleanName.slice(0, 100),
          businessCategory: regCategory.slice(0, 40),
          areaCode,
          branchCode,
          branchName,
          bankAccountId: bankKey.slice(0, 128),
          bankDocId: bankDocId.slice(0, 40),
          businessUpiId: fullUpiId.slice(0, 80),
          taxRatePct: parsedTaxRate,
          totalSalesEmr: 0,
          totalTaxAccruedEmr: 0,
          totalTaxPaidEmr: 0,
          status: 'Active',
          madeByMark: actorMark.slice(0, 80),
          approvedByMark: 'GOV-MERCHANT-REG',
          approvalStatus: 'Approved',
        },
        true
      );

      // 3. Issue Initial Business Registration Tax Bill (25 ION)
      const taxDocId = generateDocId('TX', 'BIZ');
      await upsertDoc(
        'finance',
        `tax_${taxDocId.toLowerCase()}`,
        {
          kind: 'tax',
          docId: taxDocId.slice(0, 40),
          citizenDocId: owner.docId.slice(0, 40),
          category: 'Business',
          linkedPlotDocId: merchantDocId.slice(0, 40),
          amountIon: 25,
          status: 'Unpaid',
          madeByMark: actorMark.slice(0, 80),
          approvedByMark: 'GOV-TREASURY',
          approvalStatus: 'Approved',
        },
        true
      );

      setSelectedMerchantId(merchantKey);
      setShowRegisterForm(false);
      setRegBusinessName('');
      setRegUpiHandle('');
      notify(
        `Registered "${cleanName}" (${merchantDocId}) with Business Bank ${bankDocId}, UPI ${fullUpiId}, and Business Tax ${taxDocId}.`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Business registration failed.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 2. Open Additional Business Bank Account & Business UPI ID
  // ---------------------------------------------------------------------------
  const handleAddExtraBusinessAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || busy) return;
    const label = extraBankLabel.trim();
    if (label.length < 2) {
      notify('Enter a label for the new business bank account.', 'error');
      return;
    }
    const slug = extraUpiSlug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '')
      .slice(0, 32);
    const upi = slug ? `${slug}${extraUpiProvider}` : '';
    if (upi) {
      const taken = bankAccounts.some((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === upi.toLowerCase())
      );
      if (taken) {
        notify(`UPI ID "${upi}" is already in use.`, 'error');
        return;
      }
    }

    const chosenBranch =
      branches.find((b) => b.branchCode === extraBankBranch) || branches[0];
    const branchCode = (chosenBranch?.branchCode || activeMerchant.branchCode || 'BR-MC01-MAIN').slice(0, 32);
    const branchName = (chosenBranch?.branchName || activeMerchant.branchName || 'Main Branch').slice(0, 120);
    const actorMark = operatorSession
      ? operatorSession.officialMark
      : `CZ:${merchantOwner?.username || activeMerchant.citizenDocId}`;

    setBusy(true);
    try {
      const bankDocId = generateDocId('BK', branchCode);
      await upsertDoc(
        'finance',
        `bank_${bankDocId.toLowerCase()}`,
        {
          kind: 'bank',
          docId: bankDocId.slice(0, 40),
          citizenDocId: (activeMerchant.citizenDocId || '').slice(0, 40),
          branchCode,
          branchName,
          areaCode: (activeMerchant.areaCode || 'MC-01').slice(0, 40),
          accountType: 'Business',
          accountLabel: `${activeMerchant.businessName} · ${label}`.slice(0, 100),
          upiIds: upi ? [upi] : [],
          isDefaultUsernameReceive: false,
          usernameWithdrawLimitEmr: 500,
          appCodeWithdrawLimitEmr: 2000,
          upiPayLimitEmr: DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
          bigPaymentAlertEmr: 500,
          emeraldBalance: 0,
          matVaultIon: 0,
          transactions: [],
          status: 'Active',
          madeByMark: actorMark.slice(0, 80),
          approvedByMark: 'GOV-MERCHANT-REG',
          approvalStatus: 'Approved',
        },
        true
      );
      setExtraBankLabel('');
      setExtraUpiSlug('');
      setShowAddBizBank(false);
      notify(
        `Opened extra Business Account ${bankDocId}${upi ? ` (${upi})` : ''}.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to open business account.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 2b. Transfer Entire Business (Merchant + Linked Business Bank Accounts + Cards + Unpaid Business Taxes)
  // ---------------------------------------------------------------------------
  const canTransferMerchant = Boolean(
    activeMerchant &&
      operatorSession?.type !== 'agent' &&
      (Boolean(scopedCitizenDocId && activeMerchant.citizenDocId === scopedCitizenDocId) ||
        Boolean(operatorSession?.canDeleteOrTransfer) ||
        isRegistryOwner)
  );

  const handleTransferMerchantBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || !canTransferMerchant || busy) return;
    const newOwner = citizens.find((c) => c.docId === transferNewOwnerCzId);
    if (!newOwner) {
      notify('Select a valid recipient Citizen ID (CZ) to transfer this business to.', 'error');
      return;
    }
    if (newOwner.docId === activeMerchant.citizenDocId) {
      notify('That citizen already owns this business.', 'error');
      return;
    }

    const oldOwnerId = activeMerchant.citizenDocId || 'Unknown';
    const actorMark = operatorSession
      ? operatorSession.officialMark
      : `CZ:${merchantOwner?.username || oldOwnerId}`;

    setBusy(true);
    try {
      const txId = generateBankTxId('TR', activeMerchant.areaCode || 'BIZ');
      const timestamp = new Date().toISOString();

      // 1. Transfer Merchant Record
      await upsertDoc('finance', activeMerchant.id, {
        citizenDocId: newOwner.docId.slice(0, 40),
      });

      // 2. Transfer all linked Business Bank Accounts & their cards
      const targetBizBanks = bankAccounts.filter(
        (b) =>
          b.id === activeMerchant.bankAccountId ||
          b.docId === activeMerchant.bankDocId ||
          (b.accountType === 'Business' &&
            b.citizenDocId === oldOwnerId &&
            (b.accountLabel || '').toLowerCase().includes((activeMerchant.businessName || '').toLowerCase()))
      );
      const bizBankIds = new Set(targetBizBanks.map((b) => b.id));
      for (const b of targetBizBanks) {
        const logTx: BankTransaction = {
          id: `tx_${Date.now()}_biztr`,
          txId,
          timestamp,
          type: 'Transfer',
          amountEmr: 0,
          counterparty: `${newOwner.username} (${newOwner.docId})`,
          branchCode: b.branchCode,
          note: `Business ownership transferred ${oldOwnerId} → ${newOwner.docId} by ${actorMark}`,
        };
        await upsertDoc('finance', b.id, {
          citizenDocId: newOwner.docId.slice(0, 40),
          isDefaultUsernameReceive: false,
          transactions: [logTx, ...(b.transactions || [])].slice(0, 100),
        });
      }

      // 3. Transfer cards linked to those Business accounts
      for (const card of bankCards.filter(
        (c) => c.bankAccountId && bizBankIds.has(c.bankAccountId)
      )) {
        await upsertDoc('finance', card.id, {
          citizenDocId: newOwner.docId.slice(0, 40),
        });
      }

      // 4. Transfer unpaid Business tax bills directly tied to this merchant
      for (const tax of unpaidBusinessTaxes.filter(
        (t) => t.linkedPlotDocId === activeMerchant.docId
      )) {
        await upsertDoc('finance', tax.id, {
          citizenDocId: newOwner.docId.slice(0, 40),
        });
      }

      // 5. Transfer all Business-owned Shop / Commercial Plots & Map Parcels (ownership stays under Business Name!)
      const safeBizName = (activeMerchant.businessName || activeMerchant.docId).slice(0, 100);
      for (const pl of linkedBusinessPlots) {
        await upsertDoc('plots', pl.id, {
          citizenDocId: newOwner.docId.slice(0, 40),
          ownershipType: 'private_business',
          ownerBusinessDocId: activeMerchant.docId.slice(0, 40),
          ownerBusinessName: safeBizName,
        });
      }
      for (const mf of linkedBusinessFeatures) {
        await upsertDoc('mapFeatures', mf.id, {
          ownerCitizenDocId: newOwner.docId.slice(0, 40),
          ownershipType: 'private_business',
          ownerBusinessDocId: activeMerchant.docId.slice(0, 40),
          ownerBusinessName: safeBizName,
        });
      }

      // 6. Notify new owner
      if (merchantPrimaryBank) {
        await upsertDoc(
          'finance',
          `alr_tr_${Date.now()}`,
          {
            kind: 'bank_alert',
            docId: generateDocId('ALR', activeMerchant.areaCode || 'BIZ'),
            citizenDocId: newOwner.docId.slice(0, 40),
            bankAccountId: merchantPrimaryBank.id.slice(0, 128),
            bankDocId: merchantPrimaryBank.docId.slice(0, 40),
            branchCode: (activeMerchant.branchCode || 'BR-MAIN').slice(0, 32),
            alertType: 'BranchChange',
            severity: 'info',
            title: `Business Transferred to You: ${activeMerchant.businessName}`.slice(0, 120),
            message: `${activeMerchant.businessName} (${activeMerchant.docId}), ${targetBizBanks.length} Business account(s), and ${linkedBusinessPlots.length} shop/business plot asset(s) were transferred to ${newOwner.username}.`.slice(
              0,
              320
            ),
            read: false,
            status: 'Active',
            madeByMark: actorMark.slice(0, 80),
          },
          true
        );
      }

      setShowTransferBiz(false);
      setTransferNewOwnerCzId('');
      notify(
        `Transferred "${activeMerchant.businessName}" (${activeMerchant.docId}), ${targetBizBanks.length} Business account(s), and ${linkedBusinessPlots.length} business plot asset(s) to ${newOwner.username} (${newOwner.docId}).`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to transfer business ownership.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 3. POS Charge via Quick Pay (One-Time or Fixed 6-8 Digit Tap Code)
  // ---------------------------------------------------------------------------
  const handleChargeQuickPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || !merchantPrimaryBank || busy) return;

    const amt = Number(qpAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR charge amount.', 'error');
      return;
    }

    if (!matchedQuickPay) {
      notify('No matching Quick Pay code found. Check the 6–8 digit code.', 'error');
      return;
    }

    const {
      record: qp,
      customer,
      card,
      bank: customerBank,
      cardLimits,
      cardEligible,
      qPayEnabled,
      effectiveQPayCapEmr,
    } = matchedQuickPay;
    if (qp.status !== 'Active') {
      notify(`This Quick Pay code is ${qp.status} and cannot be charged.`, 'error');
      return;
    }

    if (!card || !cardEligible || !cardLimits) {
      notify(
        'Declined — Quick Pay (Q Pay) is strictly available on active Visa and Mastercard cards only.',
        'error'
      );
      return;
    }

    if (!qPayEnabled) {
      notify(
        `Declined — Quick Pay is disabled on customer's ${card.cardNetwork} •••• ${card.cardLast4}. Customer must enable Q Pay in their Bank App.`,
        'error'
      );
      return;
    }

    const cardTaxCalc = calculateCardPaymentTax(
      amt,
      card.cardNetwork,
      chargeCardPaymentTax
    );
    const customerChargeEmr = cardTaxCalc.customerTotalEmr;
    const merchantNetEmr = cardTaxCalc.merchantNetEmr;

    if (customerChargeEmr > effectiveQPayCapEmr) {
      notify(
        `Total charge (${customerChargeEmr.toLocaleString()} EMR) exceeds card Quick Pay limit of ${effectiveQPayCapEmr.toLocaleString()} EMR (max 50% of Transaction Limit).`,
        'error'
      );
      return;
    }

    if (customerChargeEmr > cardLimits.transactionLimitEmr) {
      notify(
        `Total charge exceeds card Transaction Limit (${cardLimits.transactionLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    if (customerBank && customerBank.id === merchantPrimaryBank.id) {
      notify('Cannot charge your own business bank account via Quick Pay.', 'error');
      return;
    }

    if (card.cardType === 'Credit') {
      const avail = Math.max(0, cardLimits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0));
      if (customerChargeEmr > avail) {
        notify(
          `Declined — exceeds customer's available card credit (${avail.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
    } else {
      if (!customerBank) {
        notify('Linked customer bank account not found.', 'error');
        return;
      }
      if ((customerBank.emeraldBalance ?? 0) < customerChargeEmr) {
        notify('Declined — insufficient customer bank balance.', 'error');
        return;
      }
    }

    const taxRate = activeMerchant.taxRatePct ?? 5;
    const taxEmr = Number(((amt * taxRate) / 100).toFixed(2));
    const memoClean = qpNote.trim().slice(0, 100);
    const customerLabel = customer?.username || qp.citizenDocId || 'Customer';
    const actorMark = `MR:${activeMerchant.docId}`;
    const taxSuffix =
      cardTaxCalc.cardTaxEmr > 0
        ? ` · Card Tax ${cardTaxCalc.cardTaxEmr} EMR (${cardTaxCalc.paidBy})`
        : ' · 0% Card Tax (Free)';

    setBusy(true);
    try {
      const txId = generateBankTxId('QP', activeMerchant.areaCode || 'POS');
      const timestamp = new Date().toISOString();

      // Debit customer side
      if (card && card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + customerChargeEmr).toFixed(2)),
        });
        if (customerBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_qpc`,
            txId,
            timestamp,
            type: 'QuickPay',
            amountEmr: -customerChargeEmr,
            counterparty: activeMerchant.businessName || activeMerchant.docId,
            branchCode: customerBank.branchCode,
            cardId: card.id,
            cardLast4: card.cardLast4,
            cardNetwork: card.cardNetwork,
            merchantId: activeMerchant.id,
            merchantDocId: activeMerchant.docId,
            merchantName: activeMerchant.businessName,
            paymentMethod: 'QuickPay',
            cardTaxEmr: cardTaxCalc.cardTaxEmr,
            cardTaxPaidBy: cardTaxCalc.paidBy,
            note: `${
              memoClean ||
              `Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4} at ${activeMerchant.businessName}`
            }${taxSuffix}`,
          };
          await upsertDoc('finance', customerBank.id, {
            transactions: [custTx, ...(customerBank.transactions || [])].slice(0, 100),
          });
        }
      } else if (customerBank) {
        const custTx: BankTransaction = {
          id: `tx_${Date.now()}_qpb`,
          txId,
          timestamp,
          type: 'QuickPay',
          amountEmr: -customerChargeEmr,
          counterparty: activeMerchant.businessName || activeMerchant.docId,
          branchCode: customerBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          merchantId: activeMerchant.id,
          merchantDocId: activeMerchant.docId,
          merchantName: activeMerchant.businessName,
          paymentMethod: 'QuickPay',
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          cardTaxPaidBy: cardTaxCalc.paidBy,
          note: `${
            memoClean ||
            `Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4} at ${activeMerchant.businessName}`
          }${taxSuffix}`,
        };
        await upsertDoc('finance', customerBank.id, {
          emeraldBalance: Number(Math.max(0, (customerBank.emeraldBalance ?? 0) - customerChargeEmr).toFixed(2)),
          transactions: [custTx, ...(customerBank.transactions || [])].slice(0, 100),
        });
      }

      if (card && customerBank && (card.cardNetwork === 'Visa' || card.cardNetwork === 'Mastercard')) {
        await queueCardCashbackIfEligible({
          upsertDoc,
          card,
          bankAccount: customerBank,
          txId,
          amountEmr: customerChargeEmr,
          merchantDocId: activeMerchant.docId,
          merchantName: activeMerchant.businessName,
          merchantCategory: activeMerchant.businessCategory,
          merchantChainGroup: activeMerchant.chainGroup,
          registry,
          earnedAtIso: timestamp,
        });
      }

      // Credit Merchant Business Bank Account (net after merchant-absorbed card payment tax if unticked)
      const merchTx: BankTransaction = {
        id: `tx_${Date.now()}_mrx`,
        txId,
        timestamp,
        type: 'MerchantSale',
        amountEmr: merchantNetEmr,
        counterparty: customerLabel,
        branchCode: merchantPrimaryBank.branchCode,
        cardId: card.id,
        cardLast4: card.cardLast4,
        cardNetwork: card.cardNetwork,
        paymentMethod: 'QuickPay',
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        note: `${memoClean || 'POS Quick Pay Sale'} · ${qp.codeType} Code · Sales tax ${taxEmr} EMR${taxSuffix}`,
      };
      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(((merchantPrimaryBank.emeraldBalance ?? 0) + merchantNetEmr).toFixed(2)),
        transactions: [merchTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      // Update Merchant Sales, Business Sales Tax & Card Payment Tax totals
      await upsertDoc('finance', activeMerchant.id, {
        totalSalesEmr: Number(((activeMerchant.totalSalesEmr ?? 0) + amt).toFixed(2)),
        totalTaxAccruedEmr: Number(
          ((activeMerchant.totalTaxAccruedEmr ?? 0) + taxEmr).toFixed(2)
        ),
        cardTaxCollectedEmr: Number(
          (
            (activeMerchant.cardTaxCollectedEmr ?? 0) +
            (cardTaxCalc.paidBy === 'Customer' ? cardTaxCalc.cardTaxEmr : 0)
          ).toFixed(2)
        ),
        cardTaxPaidEmr: Number(
          (
            (activeMerchant.cardTaxPaidEmr ?? 0) +
            (cardTaxCalc.paidBy === 'Merchant' ? cardTaxCalc.cardTaxEmr : 0)
          ).toFixed(2)
        ),
      });

      // Mark OneTime code Used or increment Fixed code usage counter
      await upsertDoc('finance', qp.id, {
        status: qp.codeType === 'OneTime' ? 'Used' : 'Active',
        usesCount: (qp.usesCount ?? 0) + 1,
        lastUsedAt: timestamp.slice(0, 40),
        lastMerchantName: (activeMerchant.businessName || activeMerchant.docId).slice(0, 100),
      });

      if (customerBank) {
        try {
          await maybeEmitBigPaymentAlert(
            customerBank,
            customerChargeEmr,
            `Big Quick Pay Charge (${customerChargeEmr.toLocaleString()} EMR)`,
            `${customerChargeEmr.toLocaleString()} EMR charged via Quick Pay (${qp.codeType}) at ${activeMerchant.businessName}. Receipt ${txId}. (Non-refundable unless fraud proven)`,
            actorMark
          );
        } catch {
          // Do not fail completed Quick Pay charge if secondary alert write fails
        }
      }

      let createdBill: TransactionBill | null = null;
      try {
        const qpLineItems: BillLineItem[] =
          posItems.length > 0
            ? posItems
            : [
                {
                  id: `li_qp_${Date.now()}`,
                  name: memoClean || `Quick Pay (${qp.codeType}) Purchase`,
                  qty: 1,
                  unitPriceEmr: amt,
                  totalEmr: amt,
                },
              ];
        createdBill = await createTransactionBill({
          upsertDoc,
          txId,
          paymentMode: 'QuickPay',
          isCashRegistered: false,
          buyerCitizenDocId: customer?.docId || qp.citizenDocId || 'UNKNOWN',
          buyerUsername: customerLabel,
          sellerMerchantDocId: activeMerchant.docId,
          sellerName: activeMerchant.businessName || activeMerchant.docId,
          sellerCitizenDocId: activeMerchant.citizenDocId,
          branchCode: merchantPrimaryBank.branchCode,
          items: qpLineItems,
          subtotalEmr: amt,
          taxEmr,
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          totalEmr: customerChargeEmr,
          totalIon: emrPerIon > 0 ? emrToIon(customerChargeEmr, emrPerIon) : 0,
          status: 'Paid',
          note: memoClean || `Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4}`,
          madeByMark: actorMark,
          scopeCode: activeMerchant.areaCode || 'POS',
        });
      } catch {
        // Do not fail completed Quick Pay charge if secondary bill write fails
      }

      setReceipt({
        txId,
        merchantName: activeMerchant.businessName || activeMerchant.docId,
        amountEmr: amt,
        customerTotalEmr: customerChargeEmr,
        merchantNetEmr,
        taxEmr,
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        customerLabel,
        methodLabel: `Quick Pay (${qp.codeType === 'OneTime' ? 'One-Time Tap' : 'Fixed Tap Code'} · Non-Refundable)`,
        note: memoClean || undefined,
        timestamp,
      });
      if (createdBill) {
        setActiveBillModal(createdBill);
      }
      setQpAmount('');
      setQpCodeInput('');
      setQpNote('');
      setPosItems([]);
      notify(
        `Charged ${customerChargeEmr.toLocaleString()} EMR via Quick Pay (${txId}) · Bill ${createdBill?.docId || 'saved'}`,
        'success'
      );
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('{'))) {
        notify(err instanceof Error ? err.message : 'Quick Pay charge failed.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 4. POS Card Terminal Charge (Tiered: <EXP% Number Only · EXP%–49% EXP · >=50% EXP + PIN)
  // ---------------------------------------------------------------------------
  const handleChargeCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || !merchantPrimaryBank || busy) return;

    const amt = Number(cardAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR charge amount.', 'error');
      return;
    }

    if (!matchedCard) {
      notify('No card matched that Card Number. Check the 16-digit card number.', 'error');
      return;
    }

    const {
      card,
      customer,
      linkedBank,
      transactionLimitEmr,
      remainingLimitEmr,
      expMatches,
    } = matchedCard;

    if (card.status !== 'Active') {
      notify(`Card is ${card.status} and cannot be charged.`, 'error');
      return;
    }

    if (linkedBank && linkedBank.id === merchantPrimaryBank.id) {
      notify('Cannot charge a card linked to your own business bank account.', 'error');
      return;
    }

    const cardTaxCalc = calculateCardPaymentTax(
      amt,
      card.cardNetwork,
      chargeCardPaymentTax
    );
    const customerChargeEmr = cardTaxCalc.customerTotalEmr;
    const merchantNetEmr = cardTaxCalc.merchantNetEmr;

    if (customerChargeEmr > transactionLimitEmr) {
      notify(
        `Declined — total (${customerChargeEmr.toLocaleString()} EMR) exceeds card Transaction Limit (${transactionLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    if (customerChargeEmr > remainingLimitEmr) {
      notify(
        `Declined — total (${customerChargeEmr.toLocaleString()} EMR) exceeds remaining card limit (${remainingLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    if (card.cardType !== 'Credit') {
      if (!linkedBank) {
        notify('Linked customer bank account not found.', 'error');
        return;
      }
      if ((linkedBank.emeraldBalance ?? 0) < customerChargeEmr) {
        notify(
          `Declined — insufficient customer bank balance (${(linkedBank.emeraldBalance ?? 0).toLocaleString()} EMR available, need ${customerChargeEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
    }

    const authCheck = getCardVerificationRequirement(card, customerChargeEmr);
    let authMethodLabel = `Card Number (< ${authCheck.expThresholdPct}% of limit)`;

    // EXP Required at user-set threshold (11%–30%, default 20%) and above
    if (authCheck.requiresExp) {
      if (!expMatches) {
        notify(
          `Charge is ${authCheck.pctOfLimit}% of total limit (≥ ${authCheck.expThresholdPct}%). Enter the valid Expiry Date (MM/YY) to authorize.`,
          'error'
        );
        return;
      }
      authMethodLabel = `Card Number + EXP (≥ ${authCheck.expThresholdPct}% limit)`;
    }

    // Card PIN Required at >= 50% of total limit
    if (authCheck.requiresPin) {
      if (!card.cardPinSet || !card.cardPinHash) {
        notify(
          `Charge is ${authCheck.pctOfLimit}% of limit (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}%). Customer Card PIN is required, but this card has no PIN set yet.`,
          'error'
        );
        return;
      }
      const cleanPin = cardPinInput.trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        notify(
          `Charge is ≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% of total limit (${authCheck.pinThresholdEmr.toLocaleString()} EMR). Enter the customer's 4–6 digit Card PIN.`,
          'error'
        );
        return;
      }
      const pinOk = await verifySecret(cleanPin, card.cardPinHash);
      if (!pinOk) {
        notify('Incorrect Customer Card PIN. Transaction declined.', 'error');
        return;
      }
      authMethodLabel = `Card Number + EXP + Card PIN (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% limit)`;
    }

    const taxRate = activeMerchant.taxRatePct ?? 5;
    const taxEmr = Number(((amt * taxRate) / 100).toFixed(2));
    const memoClean = cardNote.trim().slice(0, 100);
    const customerLabel = customer?.username || card.citizenDocId || 'Cardholder';
    const actorMark = `MR:${activeMerchant.docId}`;
    const cardTaxSuffix =
      cardTaxCalc.cardTaxEmr > 0
        ? ` · Card Tax ${cardTaxCalc.cardTaxEmr} EMR (${cardTaxCalc.paidBy})`
        : ' · RuPay 0% Card Tax (Free)';

    setBusy(true);
    try {
      const txId = generateBankTxId('CC', activeMerchant.areaCode || 'POS');
      const timestamp = new Date().toISOString();

      if (card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + customerChargeEmr).toFixed(2)),
        });
        if (linkedBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_posc`,
            txId,
            timestamp,
            type: 'CreditCardSpend',
            amountEmr: -customerChargeEmr,
            counterparty: activeMerchant.businessName || activeMerchant.docId,
            branchCode: linkedBank.branchCode,
            cardId: card.id,
            cardLast4: card.cardLast4,
            cardNetwork: card.cardNetwork,
            merchantId: activeMerchant.id,
            merchantDocId: activeMerchant.docId,
            merchantName: activeMerchant.businessName,
            paymentMethod: 'CardPOS',
            cardTaxEmr: cardTaxCalc.cardTaxEmr,
            cardTaxPaidBy: cardTaxCalc.paidBy,
            note: `${
              memoClean ||
              `${card.cardNetwork} Credit •••• ${card.cardLast4} POS charge at ${activeMerchant.businessName}`
            }${cardTaxSuffix}`,
          };
          await upsertDoc('finance', linkedBank.id, {
            transactions: [custTx, ...(linkedBank.transactions || [])].slice(0, 100),
          });
        }
      } else {
        if (!linkedBank) {
          notify('Card linked bank account not found.', 'error');
          return;
        }
        const custTx: BankTransaction = {
          id: `tx_${Date.now()}_posd`,
          txId,
          timestamp,
          type: 'CreditCardSpend',
          amountEmr: -customerChargeEmr,
          counterparty: activeMerchant.businessName || activeMerchant.docId,
          branchCode: linkedBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          merchantId: activeMerchant.id,
          merchantDocId: activeMerchant.docId,
          merchantName: activeMerchant.businessName,
          paymentMethod: 'CardPOS',
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          cardTaxPaidBy: cardTaxCalc.paidBy,
          note: `${
            memoClean ||
            `${card.cardNetwork} Debit •••• ${card.cardLast4} POS charge at ${activeMerchant.businessName}`
          }${cardTaxSuffix}`,
        };
        await upsertDoc('finance', linkedBank.id, {
          emeraldBalance: Number(Math.max(0, (linkedBank.emeraldBalance ?? 0) - customerChargeEmr).toFixed(2)),
          transactions: [custTx, ...(linkedBank.transactions || [])].slice(0, 100),
        });
      }

      if (card && linkedBank && (card.cardNetwork === 'Visa' || card.cardNetwork === 'Mastercard')) {
        await queueCardCashbackIfEligible({
          upsertDoc,
          card,
          bankAccount: linkedBank,
          txId,
          amountEmr: customerChargeEmr,
          merchantDocId: activeMerchant.docId,
          merchantName: activeMerchant.businessName,
          merchantCategory: activeMerchant.businessCategory,
          merchantChainGroup: activeMerchant.chainGroup,
          registry,
          earnedAtIso: timestamp,
        });
      }

      const merchTx: BankTransaction = {
        id: `tx_${Date.now()}_mrs`,
        txId,
        timestamp,
        type: 'MerchantSale',
        amountEmr: merchantNetEmr,
        counterparty: `${customerLabel} (${card.cardNetwork} •••• ${card.cardLast4})`,
        branchCode: merchantPrimaryBank.branchCode,
        cardId: card.id,
        cardLast4: card.cardLast4,
        cardNetwork: card.cardNetwork,
        paymentMethod: 'CardPOS',
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        note: `${memoClean || 'Card POS Sale'} · ${authMethodLabel} · Sales tax ${taxEmr} EMR${cardTaxSuffix}`,
      };
      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(((merchantPrimaryBank.emeraldBalance ?? 0) + merchantNetEmr).toFixed(2)),
        transactions: [merchTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      await upsertDoc('finance', activeMerchant.id, {
        totalSalesEmr: Number(((activeMerchant.totalSalesEmr ?? 0) + amt).toFixed(2)),
        totalTaxAccruedEmr: Number(
          ((activeMerchant.totalTaxAccruedEmr ?? 0) + taxEmr).toFixed(2)
        ),
        cardTaxCollectedEmr: Number(
          (
            (activeMerchant.cardTaxCollectedEmr ?? 0) +
            (cardTaxCalc.paidBy === 'Customer' ? cardTaxCalc.cardTaxEmr : 0)
          ).toFixed(2)
        ),
        cardTaxPaidEmr: Number(
          (
            (activeMerchant.cardTaxPaidEmr ?? 0) +
            (cardTaxCalc.paidBy === 'Merchant' ? cardTaxCalc.cardTaxEmr : 0)
          ).toFixed(2)
        ),
      });

      if (linkedBank) {
        try {
          await maybeEmitBigPaymentAlert(
            linkedBank,
            customerChargeEmr,
            `Big Card POS Charge (${customerChargeEmr.toLocaleString()} EMR)`,
            `${customerChargeEmr.toLocaleString()} EMR charged on ${card.cardNetwork} •••• ${card.cardLast4} at ${activeMerchant.businessName}. Receipt ${txId}.`,
            actorMark
          );
        } catch {
          // Do not fail completed Card POS charge if secondary alert write fails
        }
      }

      let createdBill: TransactionBill | null = null;
      try {
        const cardLineItems: BillLineItem[] =
          posItems.length > 0
            ? posItems
            : [
                {
                  id: `li_cc_${Date.now()}`,
                  name: memoClean || `${card.cardNetwork} ${card.cardType} POS Purchase`,
                  qty: 1,
                  unitPriceEmr: amt,
                  totalEmr: amt,
                },
              ];
        createdBill = await createTransactionBill({
          upsertDoc,
          txId,
          paymentMode: card.cardType === 'Credit' ? 'CreditCard' : 'DebitCard',
          isCashRegistered: false,
          buyerCitizenDocId: customer?.docId || card.citizenDocId || 'UNKNOWN',
          buyerUsername: customerLabel,
          sellerMerchantDocId: activeMerchant.docId,
          sellerName: activeMerchant.businessName || activeMerchant.docId,
          sellerCitizenDocId: activeMerchant.citizenDocId,
          branchCode: merchantPrimaryBank.branchCode,
          items: cardLineItems,
          subtotalEmr: amt,
          taxEmr,
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          totalEmr: customerChargeEmr,
          totalIon: emrPerIon > 0 ? emrToIon(customerChargeEmr, emrPerIon) : 0,
          status: 'Paid',
          note: memoClean || `${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4} POS`,
          madeByMark: actorMark,
          scopeCode: activeMerchant.areaCode || 'POS',
        });
      } catch {
        // Do not fail completed Card POS charge if secondary bill write fails
      }

      setReceipt({
        txId,
        merchantName: activeMerchant.businessName || activeMerchant.docId,
        amountEmr: amt,
        customerTotalEmr: customerChargeEmr,
        merchantNetEmr,
        taxEmr,
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        customerLabel: `${customerLabel} · ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`,
        methodLabel: authMethodLabel,
        note: memoClean || undefined,
        timestamp,
      });
      if (createdBill) {
        setActiveBillModal(createdBill);
      }
      setCardAmount('');
      setCardNumberInput('');
      setCardExpInput('');
      setCardPinInput('');
      setCardNote('');
      setPosItems([]);
      notify(
        `Card charged ${customerChargeEmr.toLocaleString()} EMR (${txId}) · Bill ${createdBill?.docId || 'saved'}`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Card charge failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 4c. Mandatory Cash Transaction / Itemized Bill Registration
  // ---------------------------------------------------------------------------
  const handleRegisterCashSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || busy) return;

    const rawBuyer = cashBuyerDocId.trim();
    if (!rawBuyer) {
      notify('Select or enter the buyer Citizen ID (CZ-...) or MC username.', 'error');
      return;
    }

    const matchedBuyer =
      citizens.find(
        (c) =>
          c.docId.toLowerCase() === rawBuyer.toLowerCase() ||
          c.username.toLowerCase() === rawBuyer.toLowerCase()
      ) || null;

    const parsedManualAmt = roundEmrPrice(Number(cashAmount));
    const hasItems = posItems.length > 0;
    const taxRate = activeMerchant.taxRatePct ?? 5;
    const effectiveItems: BillLineItem[] = hasItems
      ? posItems
      : Number.isFinite(parsedManualAmt) && parsedManualAmt > 0
      ? [
          {
            id: `li_cash_${Date.now()}`,
            name: (cashNote.trim() || `Cash Sale at ${activeMerchant.businessName || activeMerchant.docId}`).slice(0, 80),
            qty: 1,
            unitPriceEmr: parsedManualAmt,
            totalEmr: parsedManualAmt,
          },
        ]
      : [];

    if (effectiveItems.length === 0) {
      notify('Add at least 1 bill item or enter a cash EMR amount greater than 0.', 'error');
      return;
    }

    const totals = calculateBillTotals(effectiveItems, taxRate, 0, emrPerIon);
    const txId = generateBankTxId('TR', 'CSH');
    const actorMark = operatorSession
      ? operatorSession.officialMark
      : `MR:${activeMerchant.docId}`;

    setBusy(true);
    try {
      const createdBill = await createTransactionBill({
        upsertDoc,
        txId,
        paymentMode: 'Cash',
        isCashRegistered: true,
        buyerCitizenDocId: matchedBuyer?.docId || rawBuyer.toUpperCase().slice(0, 40),
        buyerUsername: matchedBuyer?.username || rawBuyer.slice(0, 40),
        sellerMerchantDocId: activeMerchant.docId,
        sellerName: activeMerchant.businessName || activeMerchant.docId,
        sellerCitizenDocId: activeMerchant.citizenDocId,
        branchCode: merchantPrimaryBank?.branchCode,
        items: effectiveItems,
        subtotalEmr: totals.subtotalEmr,
        taxEmr: totals.taxEmr,
        totalEmr: totals.totalEmr,
        totalIon: totals.totalIon,
        status: 'Paid',
        note: cashNote.trim() || 'Registered Cash Transaction',
        madeByMark: actorMark,
        scopeCode: activeMerchant.areaCode || 'CSH',
      });

      await upsertDoc('finance', activeMerchant.id, {
        totalSalesEmr: Number(((activeMerchant.totalSalesEmr ?? 0) + totals.subtotalEmr).toFixed(2)),
        totalTaxAccruedEmr: Number(
          ((activeMerchant.totalTaxAccruedEmr ?? 0) + totals.taxEmr).toFixed(2)
        ),
      });

      setActiveBillModal(createdBill);
      setPosItems([]);
      setCashAmount('');
      setCashNote('');
      setCashBuyerDocId('');
      notify(
        `Registered cash bill ${createdBill.docId} for ${createdBill.buyerUsername} (${totals.totalEmr.toLocaleString()} EMR incl. ${totals.taxEmr.toLocaleString()} tax).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to register cash bill.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 4b. Generate Payment Number & Dynamic UPI Payment Request (Seller POS)
  // ---------------------------------------------------------------------------
  const handleCreatePaymentNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || !merchantPrimaryBank || busy) return;
    const amt = roundEmrPrice(Number(pnAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR amount greater than 0.', 'error');
      return;
    }

    const noteClean = pnNote.trim();
    const targetInput = pnTargetUpi.trim();
    const requestedFromUpiId = resolvedPnTarget
      ? resolvedPnTarget.upiId
      : targetInput || undefined;
    const requestedFromCitizenDocId = resolvedPnTarget?.citizen?.docId;

    const paymentNumber = generateAvailablePaymentNumber(
      paymentRequests.map((p) => p.paymentNumber || '')
    );
    const docId = `PN-${paymentNumber}`;
    const recordId = `pn_${paymentNumber}_${Date.now()}`;
    const actorMark = operatorSession
      ? operatorSession.officialMark
      : `MR:${activeMerchant.docId}`;

    setBusy(true);
    try {
      await upsertDoc(
        'finance',
        recordId,
        {
          kind: 'payment_request',
          docId: docId.slice(0, 40),
          paymentNumber,
          citizenDocId: (activeMerchant.citizenDocId || '').slice(0, 40),
          bankAccountId: merchantPrimaryBank.id.slice(0, 128),
          bankDocId: merchantPrimaryBank.docId.slice(0, 40),
          branchCode: (merchantPrimaryBank.branchCode || activeMerchant.branchCode || 'BR-MAIN').slice(0, 32),
          merchantId: activeMerchant.id.slice(0, 128),
          merchantDocId: activeMerchant.docId.slice(0, 40),
          merchantName: (activeMerchant.businessName || activeMerchant.docId).slice(0, 100),
          payeeName: (activeMerchant.businessName || activeMerchant.docId).slice(0, 100),
          payeeUpiId: (activeMerchant.businessUpiId || merchantPrimaryBank.upiIds?.[0] || '').slice(0, 80),
          amountEmr: amt,
          paymentNote: noteClean.slice(0, 200),
          ...(requestedFromUpiId
            ? { requestedFromUpiId: requestedFromUpiId.slice(0, 80) }
            : {}),
          ...(requestedFromCitizenDocId
            ? { requestedFromCitizenDocId: requestedFromCitizenDocId.slice(0, 40) }
            : {}),
          status: 'Pending',
          madeByMark: actorMark.slice(0, 80),
        },
        true
      );

      if (resolvedPnTarget?.bank && resolvedPnTarget.citizen) {
        try {
          const alrDocId = generateDocId('ALR', resolvedPnTarget.bank.branchCode || 'BNK');
          await upsertDoc(
            'finance',
            `alr_${alrDocId.toLowerCase()}`,
            {
              kind: 'bank_alert',
              docId: alrDocId.slice(0, 40),
              citizenDocId: resolvedPnTarget.citizen.docId.slice(0, 40),
              bankAccountId: resolvedPnTarget.bank.id.slice(0, 128),
              bankDocId: resolvedPnTarget.bank.docId.slice(0, 40),
              branchCode: (resolvedPnTarget.bank.branchCode || 'BR-MAIN').slice(0, 32),
              alertType: 'PaymentRequest',
              severity: 'warning',
              title: `Payment Request ${formatPaymentNumberDisplay(paymentNumber)} (${amt.toLocaleString()} EMR)`.slice(0, 120),
              message: `${activeMerchant.businessName} requested ${amt.toLocaleString()} EMR${noteClean ? ` for "${noteClean}"` : ''}. Pay with Payment # ${paymentNumber} in Civic Bank Pay.`.slice(0, 320),
              amountEmr: amt,
              read: false,
              status: 'Active',
              madeByMark: actorMark.slice(0, 80),
            },
            true
          );
        } catch {
          // Do not fail request creation if alert emission fails
        }
      }

      const bill = await createTransactionBill({
        upsertDoc,
        txId: docId,
        paymentMode: 'PaymentNumber',
        isCashRegistered: false,
        buyerCitizenDocId: requestedFromCitizenDocId || 'PAYER',
        buyerUsername: resolvedPnTarget?.citizen?.username || requestedFromUpiId || 'Payer',
        sellerMerchantDocId: activeMerchant.docId,
        sellerName: activeMerchant.businessName || activeMerchant.docId,
        sellerCitizenDocId: activeMerchant.citizenDocId,
        branchCode: merchantPrimaryBank.branchCode || activeMerchant.branchCode,
        items:
          posItems.length > 0
            ? posItems
            : [
                {
                  id: `li_pn_${Date.now()}`,
                  name: noteClean || `Payment Request ${formatPaymentNumberDisplay(paymentNumber)}`,
                  qty: 1,
                  unitPriceEmr: amt,
                  totalEmr: amt,
                },
              ],
        subtotalEmr: posItems.length > 0 ? roundEmrPrice(posItems.reduce((s, i) => s + i.totalEmr, 0)) : amt,
        taxEmr: 0,
        totalEmr: amt,
        status: 'Pending',
        note: noteClean || `Payment # ${paymentNumber}`,
        madeByMark: actorMark,
        scopeCode: activeMerchant.docId,
      });

      setPnAmount('');
      setPnNote('');
      setPnTargetUpi('');
      setPosItems([]);
      setActiveBillModal(bill);
      notify(
        requestedFromUpiId
          ? `Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR) & bill ${bill.docId} sent to ${requestedFromUpiId}!`
          : `Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR) & bill ${bill.docId} generated!`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to create Payment Number.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPaymentNumber = async (req: FinanceRecord) => {
    if (busy || req.status !== 'Pending') return;
    setBusy(true);
    try {
      await removeDoc('finance', req.id);
      notify(`Cancelled and freed Payment # ${formatPaymentNumberDisplay(req.paymentNumber || req.docId)}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel Payment Number.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 5. Business Tax Remittance & Gov Business Tax Assessment
  // ---------------------------------------------------------------------------
  const unremittedSalesTaxEmr = activeMerchant
    ? Number(
        Math.max(
          0,
          (activeMerchant.totalTaxAccruedEmr ?? 0) - (activeMerchant.totalTaxPaidEmr ?? 0)
        ).toFixed(2)
      )
    : 0;

  const handleRemitSalesTax = async () => {
    if (!activeMerchant || !merchantPrimaryBank || busy || unremittedSalesTaxEmr <= 0) return;
    if ((merchantPrimaryBank.emeraldBalance ?? 0) < unremittedSalesTaxEmr) {
      notify(
        `Insufficient EMR in ${merchantPrimaryBank.docId} to remit ${unremittedSalesTaxEmr.toLocaleString()} EMR business sales tax.`,
        'error'
      );
      return;
    }

    setBusy(true);
    try {
      const txId = generateBankTxId('MR', 'TAX');
      const timestamp = new Date().toISOString();
      const taxDocId = generateDocId('TX', 'BIZ');
      const amountIon = Math.max(1, emrToIon(unremittedSalesTaxEmr, emrPerIon));

      const taxTx: BankTransaction = {
        id: `tx_${Date.now()}_btax`,
        txId,
        timestamp,
        type: 'TaxPayment',
        amountEmr: -unremittedSalesTaxEmr,
        counterparty: 'Federal Business Treasury',
        branchCode: merchantPrimaryBank.branchCode,
        note: `Business sales tax remittance (${taxDocId}) for ${activeMerchant.businessName}`,
      };

      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(
          Math.max(0, (merchantPrimaryBank.emeraldBalance ?? 0) - unremittedSalesTaxEmr).toFixed(2)
        ),
        transactions: [taxTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      await upsertDoc('finance', activeMerchant.id, {
        totalTaxPaidEmr: Number(
          ((activeMerchant.totalTaxPaidEmr ?? 0) + unremittedSalesTaxEmr).toFixed(2)
        ),
      });

      await upsertDoc(
        'finance',
        `tax_${taxDocId.toLowerCase()}`,
        {
          kind: 'tax',
          docId: taxDocId.slice(0, 40),
          citizenDocId: (activeMerchant.citizenDocId || '').slice(0, 40),
          category: 'Business',
          linkedPlotDocId: activeMerchant.docId.slice(0, 40),
          amountIon,
          status: 'Paid',
          paidCurrency: 'EMR',
          madeByMark: `MR:${activeMerchant.docId}`.slice(0, 80),
          approvedByMark: 'GOV-TREASURY',
          approvalStatus: 'Approved',
        },
        true
      );

      notify(
        `Remitted ${unremittedSalesTaxEmr.toLocaleString()} EMR business sales tax (${taxDocId}).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Tax remittance failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePayBusinessTaxBill = async (tax: FinanceRecord) => {
    if (!merchantPrimaryBank || !activeMerchant || busy) return;
    const dueEmr = ionToEmr(tax.amountIon ?? 0, emrPerIon);
    if ((merchantPrimaryBank.emeraldBalance ?? 0) < dueEmr) {
      notify(
        `Insufficient balance in ${merchantPrimaryBank.docId} (need ${dueEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    setBusy(true);
    try {
      const txId = generateBankTxId('MR', 'TAX');
      const timestamp = new Date().toISOString();
      const taxTx: BankTransaction = {
        id: `tx_${Date.now()}_btb`,
        txId,
        timestamp,
        type: 'TaxPayment',
        amountEmr: -dueEmr,
        counterparty: `Federal Treasury (${tax.docId})`,
        branchCode: merchantPrimaryBank.branchCode,
        note: `Paid Business Tax ${tax.docId} for ${activeMerchant.businessName}`,
      };

      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(Math.max(0, (merchantPrimaryBank.emeraldBalance ?? 0) - dueEmr).toFixed(2)),
        transactions: [taxTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      await upsertDoc('finance', tax.id, {
        status: 'Paid',
        paidCurrency: 'EMR',
      });

      notify(`Business Tax bill ${tax.docId} paid (${dueEmr.toLocaleString()} EMR).`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Tax payment failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleGovAssessBusinessTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMerchant || busy) return;
    const ion = Math.max(1, Math.round(Number(govTaxIon) || 0));
    setBusy(true);
    try {
      const taxDocId = generateDocId('TX', 'BIZ');
      await upsertDoc(
        'finance',
        `tax_${taxDocId.toLowerCase()}`,
        {
          kind: 'tax',
          docId: taxDocId.slice(0, 40),
          citizenDocId: (activeMerchant.citizenDocId || '').slice(0, 40),
          category: 'Business',
          linkedPlotDocId: activeMerchant.docId.slice(0, 40),
          amountIon: ion,
          status: 'Unpaid',
          madeByMark: (operatorSession?.officialMark || 'GOV-TAX').slice(0, 80),
          approvedByMark: (operatorSession?.officialMark || 'GOV-TAX').slice(0, 80),
          approvalStatus: 'Approved',
        },
        true
      );
      notify(`Issued Business Tax ${taxDocId} (${formatMat(ion)}) to ${activeMerchant.businessName}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not issue business tax.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const shouldShowRegistration = showRegisterForm || visibleMerchants.length === 0;

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            {isCitizenScoped ? 'Merchant & Business POS' : 'Merchant Registry & Business Tax'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Register businesses with dedicated Business Bank accounts, Business UPI IDs, Business Taxes, Card POS &amp; Quick Pay
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {activeMerchant && (
            <button
              type="button"
              onClick={() => setShowLegalDocs((v) => !v)}
              className={`min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl border flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                showLegalDocs
                  ? 'bg-indigo-700 text-white border-indigo-700'
                  : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
              }`}
            >
              <Scale className="w-4 h-4" />
              <span>{showLegalDocs ? 'Close Legal Docs' : 'Legal Docs'}</span>
              {getBusinessPendingLegalDocCount(legalDocs, activeMerchant) > 0 && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-500 text-white">
                  {getBusinessPendingLegalDocCount(legalDocs, activeMerchant)}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowRegisterForm((v) => !v)}
            className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{showRegisterForm && visibleMerchants.length > 0 ? 'Close Registration' : 'Register Business'}</span>
          </button>
        </div>
      </div>

      {/* Business Legal Docs Panel */}
      {showLegalDocs && activeMerchant && (
        <div className="bg-slate-50 border border-indigo-200 rounded-2xl p-4 sm:p-5">
          <LegalDocsView
            portalMode="business"
            scopedMerchant={activeMerchant}
            compact
          />
        </div>
      )}

      {/* Business Registration Form */}
      {shouldShowRegistration && (
        <form
          onSubmit={(e) => void handleRegisterBusiness(e)}
          className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Register a New Business (Merchant License)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Automatically provisions a Business Bank Account, Business UPI ID, POS Card &amp; Quick Pay Terminal, and Business Tax registration.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {!isCitizenScoped && (
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Business Owner (CZ)
                </label>
                <select
                  required
                  value={regOwnerDocId}
                  onChange={(e) => setRegOwnerDocId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value="">Select citizen...</option>
                  {citizens.map((c) => (
                    <option key={c.id} value={c.docId}>
                      {c.docId} · {c.username}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Business Name
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={regBusinessName}
                onChange={(e) => setRegBusinessName(e.target.value)}
                placeholder="e.g. Emerald Forge Supply"
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Category
              </label>
              <select
                value={regCategory}
                onChange={(e) => setRegCategory(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
              >
                {BUSINESS_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Operating City / Area
              </label>
              <select
                value={regAreaCode}
                onChange={(e) => setRegAreaCode(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
              >
                {territories.map((t) => (
                  <option key={t.id} value={t.fullCode}>
                    {t.fullCode} · {t.name}
                  </option>
                ))}
                {territories.length === 0 && <option value="MC-01">MC-01</option>}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Home Bank Branch
              </label>
              <select
                value={regBranchCode}
                onChange={(e) => setRegBranchCode(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
              >
                {branches.map((br) => (
                  <option key={br.id} value={br.branchCode || br.docId}>
                    {br.branchCode} · {br.branchName}
                  </option>
                ))}
                {branches.length === 0 && (
                  <option value="BR-MC01-MAIN">BR-MC01-MAIN · Main Branch</option>
                )}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Business Sales Tax Rate (%)
              </label>
              <input
                type="number"
                min="0"
                max="25"
                step="0.5"
                value={regTaxRate}
                onChange={(e) => setRegTaxRate(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          {/* Business UPI ID Builder */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Business UPI ID
            </label>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                maxLength={32}
                value={regUpiHandle}
                onChange={(e) =>
                  setRegUpiHandle(
                    e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')
                  )
                }
                placeholder={
                  regBusinessName
                    ? regBusinessName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'myshop'
                    : 'myshop'
                }
                className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
              />
              <select
                value={regUpiProvider}
                onChange={(e) => setRegUpiProvider(e.target.value)}
                className="min-h-[44px] px-3 py-2 text-xs font-mono font-semibold bg-slate-50 border border-slate-300 rounded-xl"
              >
                {BUSINESS_UPI_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] font-mono text-slate-500">
              Preview:{' '}
              {(regUpiHandle || regBusinessName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'yourshop')}
              {regUpiProvider} · Includes 25 ION Business License Tax
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            {visibleMerchants.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRegisterForm(false)}
                className="min-h-[42px] px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-5 py-2.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center gap-2 cursor-pointer"
            >
              <Building2 className="w-4 h-4" />
              <span>{busy ? 'Registering...' : 'Register Business & Provision Accounts'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Registered Merchants Selector */}
      {visibleMerchants.length > 0 && activeMerchant && (
        <>
          {visibleMerchants.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {visibleMerchants.map((m) => {
                const selected = m.id === activeMerchant.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMerchantId(m.id)}
                    className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {m.businessName} · <span className="font-mono opacity-80">{m.docId}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* POS Receipt Banner */}
          {receipt && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <p className="text-sm font-bold text-emerald-950">POS Payment Approved</p>
                    <span className="text-xs font-mono font-semibold text-emerald-800">
                      {receipt.txId}
                    </span>
                  </div>
                  <p className="text-base font-bold font-mono tabular-nums text-emerald-900">
                    +{receipt.merchantNetEmr.toLocaleString()} EMR net{' '}
                    <span className="text-xs font-normal text-emerald-800">
                      (customer paid {receipt.customerTotalEmr.toLocaleString()} EMR · sales tax{' '}
                      {receipt.taxEmr.toLocaleString()} EMR · card tax{' '}
                      {receipt.cardTaxEmr > 0
                        ? `${receipt.cardTaxEmr.toLocaleString()} EMR by ${receipt.cardTaxPaidBy}`
                        : '0 EMR Free'}
                      )
                    </span>
                  </p>
                  <p className="text-xs text-emerald-900/80">
                    {receipt.customerLabel} → {receipt.merchantName} · {receipt.methodLabel}
                  </p>
                  {receipt.note && (
                    <p className="text-xs text-emerald-800/80">Item: {receipt.note}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(receipt.txId, 'POS Receipt ID')}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy ID</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReceipt(null)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-emerald-800 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Fraud Flag Warning Banner (if flagged by Bank Manager) */}
          {activeMerchant.fraudFlagged && (
            <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-red-950">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Business Flagged for Fraud Review</p>
                <p className="text-red-900 mt-0.5">
                  {activeMerchant.fraudReason ||
                    'Flagged by Bank Manager following a verified dispute. Quick Pay transactions with this business are eligible for citizen refunds.'}
                </p>
              </div>
            </div>
          )}

          {/* Business Summary Strip */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-emerald-700 font-semibold">
                  {activeMerchant.docId} · {activeMerchant.businessCategory} · {activeMerchant.areaCode}
                  {activeMerchant.fraudFlagged && (
                    <span className="text-red-700"> · FRAUD FLAGGED</span>
                  )}
                </p>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                  {activeMerchant.businessName}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Owner: {merchantOwner?.username || activeMerchant.citizenDocId} · Branch:{' '}
                  {activeMerchant.branchName || activeMerchant.branchCode} · UPI &amp; RuPay: 0% Tax Free
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeMerchant.businessUpiId && (
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(activeMerchant.businessUpiId || '', 'Business UPI ID')
                    }
                    className="min-h-[40px] px-3.5 py-2 text-xs font-mono font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100/70 rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <span>{activeMerchant.businessUpiId}</span>
                    <Copy className="w-3.5 h-3.5 text-emerald-700" />
                  </button>
                )}
                {canTransferMerchant && (
                  <button
                    type="button"
                    onClick={() => setShowTransferBiz((v) => !v)}
                    className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>{showTransferBiz ? 'Close Transfer' : 'Transfer Business'}</span>
                  </button>
                )}
              </div>
            </div>

            {showTransferBiz && canTransferMerchant && (
              <form
                onSubmit={(e) => void handleTransferMerchantBusiness(e)}
                className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-3"
              >
                <div>
                  <p className="text-xs font-bold text-indigo-950">
                    Transfer Business Ownership ({activeMerchant.docId})
                  </p>
                  <p className="text-[11px] text-indigo-900/80 mt-0.5">
                    Transfers this business, its Business Bank Account(s), linked debit/credit cards, unpaid business tax bills, and{' '}
                    <strong>{linkedBusinessPlots.length} linked shop/business plot asset(s)</strong> (plus {linkedBusinessFeatures.length} map parcel(s)) to another citizen CZ ID. Plot deeds remain registered under <strong>{activeMerchant.businessName || activeMerchant.docId}</strong>.
                  </p>
                  {linkedBusinessPlots.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {linkedBusinessPlots.map((pl) => (
                        <span
                          key={pl.id}
                          className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-white border border-indigo-200 text-indigo-900 rounded"
                        >
                          {pl.plotCode ? `${pl.plotCode} · ` : ''}{pl.docId} ({pl.name})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-8">
                    <CitizenCodeInput
                      label="New Owner Citizen CZ ID or MC Username"
                      value={transferNewOwnerCzId}
                      onChange={(czId) => setTransferNewOwnerCzId(czId)}
                      requireAgentAuth={false}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !transferNewOwnerCzId ||
                      transferNewOwnerCzId === activeMerchant.citizenDocId
                    }
                    className="sm:col-span-4 min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-40 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {busy ? 'Transferring...' : 'Confirm Transfer'}
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100">
              <div>
                <p className="text-xs text-slate-500">Business Account</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {(merchantPrimaryBank?.emeraldBalance ?? 0).toLocaleString()} EMR
                </p>
                <p className="text-[11px] font-mono text-slate-400">
                  {merchantPrimaryBank?.docId || activeMerchant.bankDocId}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Total POS Sales</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {(activeMerchant.totalSalesEmr ?? 0).toLocaleString()} EMR
                </p>
                <p className="text-[11px] font-mono text-slate-400">
                  {ownerBusinessBanks.length} business account{ownerBusinessBanks.length === 1 ? '' : 's'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Sales Tax ({activeMerchant.taxRatePct ?? 5}%)</p>
                <p className="text-lg font-bold font-mono tabular-nums text-amber-800 mt-0.5">
                  {unremittedSalesTaxEmr.toLocaleString()} EMR
                </p>
                <p className="text-[11px] font-mono text-slate-400">
                  Paid {(activeMerchant.totalTaxPaidEmr ?? 0).toLocaleString()} EMR
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Business Tax Bills</p>
                <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {unpaidBusinessTaxes.length} unpaid
                </p>
                <p className="text-[11px] font-mono text-slate-400">
                  {unpaidBusinessTaxes
                    .reduce((s, t) => s + ionToEmr(t.amountIon ?? 0, emrPerIon), 0)
                    .toLocaleString()}{' '}
                  EMR due
                </p>
              </div>
            </div>
          </div>

          {/* 12-Column Responsive POS & Business Operations */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* POS Terminal (7 cols) */}
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Point-of-Sale (POS) Charge Terminal
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Accept Quick Pay tap codes or charge Debit/Credit cards directly
                    </p>
                  </div>

                  <div className="inline-grid grid-cols-2 sm:grid-cols-4 bg-slate-100 rounded-xl p-1 gap-1 self-start sm:self-auto w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setPosMode('quickpay')}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        posMode === 'quickpay'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Nfc className="w-3.5 h-3.5" />
                      <span>Quick Pay</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosMode('card')}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        posMode === 'card'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Charge Card</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosMode('paynum')}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        posMode === 'paynum'
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Hash className="w-3.5 h-3.5" />
                      <span>Pay #</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosMode('cash')}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                        posMode === 'cash'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>Cash Bill</span>
                    </button>
                  </div>
                </div>

                {/* Shared Itemized Line Items Builder (ALL POS payment methods: Quick Pay, Card, Payment #, Cash Bill) */}
                <BillItemsEditor
                  items={posItems}
                  onChange={handlePosItemsChange}
                  menuItems={linkedStoreMenuItems}
                  emrPerIon={emrPerIon}
                  title={
                    posMode === 'cash'
                      ? 'Cash Bill Items (Optional if entering manual amount)'
                      : posMode === 'paynum'
                      ? 'Payment # Bill Items (Auto-fills Request Amount)'
                      : 'Itemized Bill Items (Auto-fills Charge Amount)'
                  }
                  compact
                />

                {/* POS Mode A: Quick Pay Tap Code */}
                {posMode === 'quickpay' && (
                  <form onSubmit={(e) => void handleChargeQuickPay(e)} className="space-y-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Charge Amount (EMR)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min="0.0001"
                          step="any"
                          required
                          inputMode="decimal"
                          value={qpAmount}
                          onChange={(e) => setQpAmount(e.target.value)}
                          placeholder="0"
                          className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                          EMR
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {QUICK_POS_AMOUNTS.map((inc) => (
                          <button
                            key={inc}
                            type="button"
                            onClick={() =>
                              setQpAmount(
                                String(Number(((Number(qpAmount) || 0) + inc).toFixed(2)))
                              )
                            }
                            className="min-h-[36px] px-3 py-1 text-xs font-mono font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                          >
                            +{inc}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Customer Quick Pay Code (6–8 digits — One-Time or Fixed)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        maxLength={10}
                        value={qpCodeInput}
                        onChange={(e) =>
                          setQpCodeInput(e.target.value.replace(/[^\d\s]/g, '').slice(0, 10))
                        }
                        placeholder="Enter 6–8 digit tap code..."
                        autoComplete="off"
                        className="w-full min-h-[48px] px-4 py-2.5 text-lg font-mono tracking-[0.2em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                      />

                      {qpCodeInput.replace(/\D/g, '').length >= 6 && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
                            matchedQuickPay?.record.status === 'Active' &&
                            matchedQuickPay.qPayEnabled &&
                            (Number(qpAmount) || 0) <= matchedQuickPay.effectiveQPayCapEmr
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                              : 'bg-amber-50 border-amber-200 text-amber-950'
                          }`}
                        >
                          <Nfc className="w-4 h-4 shrink-0" />
                          {matchedQuickPay ? (
                            matchedQuickPay.record.status !== 'Active' ? (
                              <span>
                                Code found, but status is{' '}
                                <strong>{matchedQuickPay.record.status}</strong> (cannot be charged).
                              </span>
                            ) : !matchedQuickPay.cardEligible ? (
                              <span>
                                Quick Pay is only supported on active{' '}
                                <strong>Visa</strong> and <strong>Mastercard</strong> cards.
                              </span>
                            ) : !matchedQuickPay.qPayEnabled ? (
                              <span>
                                Customer&apos;s {matchedQuickPay.card?.cardNetwork} ••••{' '}
                                {matchedQuickPay.card?.cardLast4} has{' '}
                                <strong>Q Pay Disabled</strong>.
                              </span>
                            ) : (Number(qpAmount) || 0) > matchedQuickPay.effectiveQPayCapEmr ? (
                              <span>
                                Exceeds Q Pay cap of{' '}
                                <strong>
                                  {matchedQuickPay.effectiveQPayCapEmr.toLocaleString()} EMR
                                </strong>{' '}
                                (50% of Transaction Limit max).
                              </span>
                            ) : (
                              <span>
                                Ready ·{' '}
                                <strong>
                                  {matchedQuickPay.customer?.username ||
                                    matchedQuickPay.record.citizenDocId}
                                </strong>{' '}
                                · {matchedQuickPay.record.codeType} ·{' '}
                                {matchedQuickPay.card?.cardNetwork} ••••{' '}
                                {matchedQuickPay.card?.cardLast4} · Q Pay Cap{' '}
                                {matchedQuickPay.effectiveQPayCapEmr.toLocaleString()} EMR
                              </span>
                            )
                          ) : (
                            <span>No Quick Pay code matched those digits.</span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Card Payment Tax Tick-Box (Quick Pay) */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <span className="text-xs font-semibold text-slate-900">
                            Charge card payment tax
                          </span>
                          <p className="text-[11px] text-slate-500">
                            Visa {CARD_PAYMENT_TAX_PCT.Visa}% · Mastercard {CARD_PAYMENT_TAX_PCT.Mastercard}% · RuPay &amp; UPI 0% Free. Tick to add to customer total; untick for business to pay.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={chargeCardPaymentTax}
                          onChange={(e) => setChargeCardPaymentTax(e.target.checked)}
                          className="w-4 h-4 accent-emerald-700 cursor-pointer shrink-0"
                        />
                      </label>
                      {matchedQuickPay?.card && parsedQpAmount > 0 && (
                        <p className="text-[11px] font-mono tabular-nums text-slate-700 pt-1.5 border-t border-slate-200/80">
                          {qpCardTaxPreview.isFreeNetwork ? (
                            <span className="text-emerald-700 font-semibold">
                              0% Card Payment Tax (Free) · Customer pays {parsedQpAmount.toLocaleString()} EMR
                            </span>
                          ) : (
                            <>
                              Card Tax ({qpCardTaxPreview.taxRatePct}% {matchedQuickPay.card.cardNetwork}):{' '}
                              <strong>{qpCardTaxPreview.cardTaxEmr.toLocaleString()} EMR</strong> · Customer pays{' '}
                              <strong>{qpCardTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong> · You receive{' '}
                              <strong className="text-emerald-700">
                                {qpCardTaxPreview.merchantNetEmr.toLocaleString()} EMR
                              </strong>
                            </>
                          )}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Item / Receipt Note <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={qpNote}
                        onChange={(e) => setQpNote(e.target.value)}
                        placeholder="e.g. 2x Enchanted Pickaxe, Lunch order..."
                        className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        !matchedQuickPay ||
                        matchedQuickPay.record.status !== 'Active' ||
                        !matchedQuickPay.qPayEnabled ||
                        parsedQpAmount <= 0 ||
                        qpCardTaxPreview.customerTotalEmr > matchedQuickPay.effectiveQPayCapEmr
                      }
                      className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Nfc className="w-4 h-4" />
                      <span>
                        {busy
                          ? 'Charging...'
                          : parsedQpAmount > 0
                            ? `Charge ${qpCardTaxPreview.customerTotalEmr.toLocaleString()} EMR via Quick Pay`
                            : 'Charge Quick Pay'}
                      </span>
                    </button>

                    <p className="text-[11px] text-amber-800 text-center">
                      Quick Pay transactions are non-refundable unless merchant fraud or non-user proof is verified.
                    </p>
                  </form>
                )}

                {/* POS Mode B: Card Terminal (Tiered: <EXP% Number Only · EXP%–49% EXP · >=50% EXP + PIN) */}
                {posMode === 'card' && (
                  <form onSubmit={(e) => void handleChargeCard(e)} className="space-y-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Charge Amount (EMR)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min="0.0001"
                          step="any"
                          required
                          inputMode="decimal"
                          value={cardAmount}
                          onChange={(e) => setCardAmount(e.target.value)}
                          placeholder="0"
                          className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                        />
                        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                          EMR
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {QUICK_POS_AMOUNTS.map((inc) => (
                          <button
                            key={inc}
                            type="button"
                            onClick={() =>
                              setCardAmount(
                                String(Number(((Number(cardAmount) || 0) + inc).toFixed(2)))
                              )
                            }
                            className="min-h-[36px] px-3 py-1 text-xs font-mono font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                          >
                            +{inc}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-8 space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700">
                          Card Number (16 digits)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={23}
                          value={cardNumberInput}
                          onChange={(e) => setCardNumberInput(e.target.value)}
                          placeholder="6070 1234 5678 9012"
                          autoComplete="off"
                          className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                        />
                      </div>
                      <div className="sm:col-span-4 space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700">
                          EXP (MM/YY){' '}
                          <span className="font-normal text-slate-400">
                            {cardRequiresExp ? '(Required)' : '(Optional < EXP%)'}
                          </span>
                        </label>
                        <input
                          type="text"
                          required={cardRequiresExp}
                          maxLength={7}
                          value={cardExpInput}
                          onChange={(e) => setCardExpInput(e.target.value)}
                          placeholder="12/30"
                          autoComplete="off"
                          className={`w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border rounded-xl focus:bg-white focus:outline-none ${
                            cardRequiresExp && !matchedCard?.expMatches
                              ? 'border-amber-400 focus:border-amber-600'
                              : 'border-slate-300 focus:border-emerald-700'
                          }`}
                        />
                      </div>
                    </div>

                    {/* Live Tiered Card Verification Status */}
                    {normalizeCardDigits(cardNumberInput).length >= 12 && (
                      <div
                        className={`rounded-xl p-3.5 text-xs border space-y-1.5 ${
                          !matchedCard || matchedCard.card.status !== 'Active' || cardExceedsFullLimit
                            ? 'bg-red-50 border-red-200 text-red-900'
                            : cardRequiresPin || (cardRequiresExp && !matchedCard.expMatches)
                              ? 'bg-amber-50 border-amber-200 text-amber-950'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        }`}
                      >
                        {matchedCard && cardAuthCheck ? (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                              <span>
                                {matchedCard.card.cardNetwork} {matchedCard.card.cardType} ••••{' '}
                                {matchedCard.card.cardLast4} ·{' '}
                                {matchedCard.customer?.username || matchedCard.card.citizenDocId}
                              </span>
                              <span className="font-mono tabular-nums">
                                Tx Limit: {matchedCard.transactionLimitEmr.toLocaleString()} · Avail:{' '}
                                {matchedCard.remainingLimitEmr.toLocaleString()} EMR
                              </span>
                            </div>
                            <p className="font-mono text-[11px] tabular-nums">
                              EXP ≥ {cardAuthCheck.expThresholdPct}% ({cardAuthCheck.expThresholdEmr.toLocaleString()} EMR) ·
                              PIN ≥ {CARD_PIN_REQUIRED_THRESHOLD_PCT}% ({cardAuthCheck.pinThresholdEmr.toLocaleString()} EMR)
                              {parsedCardAmount > 0 && (
                                <>
                                  {' · '}Current: <strong>{cardAuthCheck.pctOfLimit}%</strong>
                                </>
                              )}
                            </p>
                            <p className="text-[11px] font-medium">
                              {cardExceedsTxLimit
                                ? `Declined: Exceeds Card Transaction Limit (${matchedCard.transactionLimitEmr.toLocaleString()} EMR).`
                                : cardExceedsFullLimit
                                  ? 'Declined: Exceeds available card balance / credit limit.'
                                  : cardRequiresPin
                                    ? `≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% of total limit — Valid EXP + Customer Card PIN required.`
                                    : cardRequiresExp
                                      ? matchedCard.expMatches
                                        ? `EXP verified (${cardAuthCheck.pctOfLimit}% of limit) — Ready to charge.`
                                        : `≥ ${cardAuthCheck.expThresholdPct}% of total limit — Enter valid EXP (MM/YY) to authorize.`
                                      : parsedCardAmount > 0
                                        ? `Below ${cardAuthCheck.expThresholdPct}% threshold — Card Number approved without EXP or PIN.`
                                        : 'Enter amount to check required verification tier.'}
                            </p>
                          </>
                        ) : (
                          <p className="flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4 shrink-0" />
                            <span>No active card matched that Card Number.</span>
                          </p>
                        )}
                      </div>
                    )}

                    {/* Conditional Customer Card PIN input when charge >= 50% of total limit */}
                    {cardRequiresPin && (
                      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                          <Lock className="w-4 h-4 text-amber-700" />
                          <span>
                            Customer Card PIN Required (≥ {CARD_PIN_REQUIRED_THRESHOLD_PCT}% of Card Limit)
                          </span>
                        </div>
                        {matchedCard?.card.cardPinSet ? (
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            required
                            value={cardPinInput}
                            onChange={(e) =>
                              setCardPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                            }
                            placeholder="Customer 4–6 digit Card PIN"
                            autoComplete="off"
                            className="w-full min-h-[44px] px-3.5 py-2 text-center font-mono tracking-[0.2em] sm:tracking-[0.4em] bg-white border border-amber-300 rounded-xl focus:outline-none focus:border-amber-600"
                          />
                        ) : (
                          <p className="text-xs text-amber-900">
                            This card has no Card PIN configured. Charges ≥ {CARD_PIN_REQUIRED_THRESHOLD_PCT}% ({cardAuthCheck?.pinThresholdEmr.toLocaleString()} EMR) require a Card PIN set in the Bank App.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Card Payment Tax Tick-Box (Charge Card) */}
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                      <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                          <span className="text-xs font-semibold text-slate-900">
                            Charge card payment tax
                          </span>
                          <p className="text-[11px] text-slate-500">
                            RuPay &amp; UPI: 0% Free · Visa: {CARD_PAYMENT_TAX_PCT.Visa}% · Mastercard: {CARD_PAYMENT_TAX_PCT.Mastercard}%. Tick to pass tax to customer, or untick for business to pay.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          checked={chargeCardPaymentTax}
                          onChange={(e) => setChargeCardPaymentTax(e.target.checked)}
                          className="w-4 h-4 accent-emerald-700 cursor-pointer shrink-0"
                        />
                      </label>
                      {matchedCard && parsedCardAmount > 0 && (
                        <p className="text-[11px] font-mono tabular-nums text-slate-700 pt-1.5 border-t border-slate-200/80">
                          {posCardTaxPreview.isFreeNetwork ? (
                            <span className="text-emerald-700 font-semibold">
                              {matchedCard.card.cardNetwork} — 0% Card Payment Tax (Free) · Total {parsedCardAmount.toLocaleString()} EMR
                            </span>
                          ) : (
                            <>
                              Card Tax ({posCardTaxPreview.taxRatePct}% {matchedCard.card.cardNetwork}):{' '}
                              <strong>{posCardTaxPreview.cardTaxEmr.toLocaleString()} EMR</strong> · Customer pays{' '}
                              <strong>{posCardTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong> · You receive{' '}
                              <strong className="text-emerald-700">
                                {posCardTaxPreview.merchantNetEmr.toLocaleString()} EMR
                              </strong>
                            </>
                          )}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        Item / Receipt Note <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <input
                        type="text"
                        maxLength={100}
                        value={cardNote}
                        onChange={(e) => setCardNote(e.target.value)}
                        placeholder="Invoice #, item name..."
                        className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        !matchedCard ||
                        matchedCard.card.status !== 'Active' ||
                        parsedCardAmount <= 0 ||
                        cardExceedsFullLimit ||
                        (cardRequiresExp && !matchedCard.expMatches) ||
                        (cardRequiresPin &&
                          (!matchedCard.card.cardPinSet || cardPinInput.length < 4))
                      }
                      className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>
                        {busy
                          ? 'Charging Card...'
                          : parsedCardAmount > 0
                            ? `Charge ${posCardTaxPreview.customerTotalEmr.toLocaleString()} EMR to Card`
                            : 'Charge Card'}
                      </span>
                    </button>

                    <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        EXP is required at user-set 11%–30% (20% default); Card PIN is required at ≥ 50% of card limit.
                      </span>
                    </p>
                  </form>
                )}

                {/* POS Mode C: Payment Number & Dynamic UPI Request QR */}
                {posMode === 'paynum' && (
                  <div className="space-y-5">
                    <form onSubmit={(e) => void handleCreatePaymentNumber(e)} className="space-y-4">
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          Invoice / Request Amount (EMR)
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min="0.01"
                            step="any"
                            required
                            inputMode="decimal"
                            value={pnAmount}
                            onChange={(e) => setPnAmount(e.target.value)}
                            placeholder="0"
                            className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                            EMR
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {QUICK_POS_AMOUNTS.map((inc) => (
                            <button
                              key={inc}
                              type="button"
                              onClick={() =>
                                setPnAmount(
                                  String(Number(((Number(pnAmount) || 0) + inc).toFixed(2)))
                                )
                              }
                              className="min-h-[36px] px-3 py-1 text-xs font-mono font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                            >
                              +{inc}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold text-slate-700">
                            Seller Note / Description
                          </label>
                          <input
                            type="text"
                            maxLength={160}
                            value={pnNote}
                            onChange={(e) => setPnNote(e.target.value)}
                            placeholder="e.g. Netherite Pickaxe + Delivery..."
                            className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold text-slate-700">
                            Send to Buyer UPI ID <span className="font-normal text-slate-400">(optional)</span>
                          </label>
                          <input
                            type="text"
                            maxLength={80}
                            value={pnTargetUpi}
                            onChange={(e) => setPnTargetUpi(e.target.value)}
                            placeholder="buyer@civicpay or MC username / CZ..."
                            className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                          />
                        </div>
                      </div>

                      {pnTargetUpi.trim() && (
                        <div
                          className={`rounded-xl px-3.5 py-2 text-xs border ${
                            resolvedPnTarget?.citizen
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          {resolvedPnTarget?.citizen ? (
                            <span>
                              Dynamic UPI Request will push live to{' '}
                              <strong>{resolvedPnTarget.citizen.username}</strong> (
                              {resolvedPnTarget.citizen.docId}) · UPI{' '}
                              <span className="font-mono">{resolvedPnTarget.upiId}</span>
                            </span>
                          ) : (
                            <span>
                              Request tagged for <span className="font-mono">{pnTargetUpi.trim()}</span> — anyone with the Payment Number can also pay it.
                            </span>
                          )}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={busy || !(Number(pnAmount) > 0)}
                        className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <Hash className="w-4 h-4" />
                        <span>
                          {busy
                            ? 'Generating...'
                            : Number(pnAmount) > 0
                              ? `Generate Payment # (${Number(pnAmount).toLocaleString()} EMR)`
                              : 'Generate Payment Number'}
                        </span>
                      </button>
                    </form>

                    {/* Active & Recent Payment Numbers */}
                    {merchantPaymentRequests.length > 0 && (
                      <div className="space-y-3 pt-4 border-t border-slate-100">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-bold text-slate-900">
                            Active Payment Numbers ({merchantPaymentRequests.length})
                          </p>
                          <span className="text-[11px] text-slate-500">
                            Share code to pay in Civic Bank Pay (freed after pay/cancel)
                          </span>
                        </div>
                        <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                          {merchantPaymentRequests.slice(0, 8).map((pr) => (
                            <DynamicUpiQrCard
                              key={pr.id}
                              request={pr}
                              onCopy={(val, label) => handleCopy(val, label)}
                              onCancel={
                                pr.status === 'Pending'
                                  ? () => void handleCancelPaymentNumber(pr)
                                  : undefined
                              }
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* POS Mode D: Mandatory Cash Transaction Registration */}
                {posMode === 'cash' && (
                  <form onSubmit={(e) => void handleRegisterCashSale(e)} className="space-y-4">
                    <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs text-amber-950">
                      <strong>Cash Transactions Must Be Registered:</strong> Every cash sale creates an official itemized bill (<span className="font-mono">BL-XXXX</span>) under the buyer&apos;s Citizen ID / MC Username so it appears in their transaction history and business tax records.
                    </div>

                    <div className="space-y-1.5">
                      <CitizenCodeInput
                        label="Buyer Citizen ID (CZ-...) or MC Username *"
                        value={cashBuyerDocId}
                        onChange={(docId) => setCashBuyerDocId(docId)}
                        placeholder="Type buyer CZ ID or exact MC username..."
                        requireAgentAuth={false}
                        required
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700">
                          Cash Amount (EMR) {posItems.length > 0 ? '(from items)' : '*'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={
                            posItems.length > 0
                              ? String(roundEmrPrice(posItems.reduce((s, i) => s + i.totalEmr, 0)))
                              : cashAmount
                          }
                          disabled={posItems.length > 0}
                          onChange={(e) => setCashAmount(e.target.value)}
                          placeholder="Enter total cash EMR..."
                          className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl disabled:opacity-70"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700">
                          Receipt Note <span className="font-normal text-slate-400">(optional)</span>
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={cashNote}
                          onChange={(e) => setCashNote(e.target.value)}
                          placeholder="e.g. Counter cash purchase..."
                          className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                    </div>

                    {(() => {
                      const sub =
                        posItems.length > 0
                          ? posItems.reduce((s, i) => s + i.totalEmr, 0)
                          : Math.max(0, Number(cashAmount) || 0);
                      const taxRate = activeMerchant.taxRatePct ?? 5;
                      const taxEmr = Number(((sub * taxRate) / 100).toFixed(2));
                      const totalEmr = Number((sub + taxEmr).toFixed(2));
                      if (sub <= 0) return null;
                      return (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-mono flex flex-wrap items-center justify-between gap-2">
                          <span>Subtotal: {sub.toLocaleString()} EMR</span>
                          <span>Tax ({taxRate}%): {taxEmr.toLocaleString()} EMR</span>
                          <strong className="text-emerald-800">
                            Total Bill: {totalEmr.toLocaleString()} EMR
                          </strong>
                        </div>
                      );
                    })()}

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        !cashBuyerDocId.trim() ||
                        (posItems.length === 0 && (Number(cashAmount) || 0) <= 0)
                      }
                      className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Banknote className="w-4 h-4" />
                      <span>{busy ? 'Registering Cash Bill...' : 'Register Cash Sale & Issue Bill'}</span>
                    </button>
                  </form>
                )}
              </div>

              {/* Extra Business Bank Accounts & UPI Management */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-emerald-700" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Business Bank Accounts &amp; UPI IDs
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAddBizBank((v) => !v)}
                    className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                  >
                    {showAddBizBank ? 'Cancel' : '+ Add Business Account'}
                  </button>
                </div>

                {showAddBizBank && (
                  <form
                    onSubmit={(e) => void handleAddExtraBusinessAccount(e)}
                    className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        required
                        maxLength={60}
                        value={extraBankLabel}
                        onChange={(e) => setExtraBankLabel(e.target.value)}
                        placeholder="Account label (e.g. Payroll / Store #2)"
                        className="min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                      <select
                        value={extraBankBranch}
                        onChange={(e) => setExtraBankBranch(e.target.value)}
                        className="min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        {branches.map((br) => (
                          <option key={br.id} value={br.branchCode || br.docId}>
                            {br.branchCode} · {br.branchName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        maxLength={32}
                        value={extraUpiSlug}
                        onChange={(e) =>
                          setExtraUpiSlug(
                            e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '')
                          )
                        }
                        placeholder="Optional extra Business UPI handle"
                        className="flex-1 min-w-0 min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                      <select
                        value={extraUpiProvider}
                        onChange={(e) => setExtraUpiProvider(e.target.value)}
                        className="min-h-[40px] px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      >
                        {BUSINESS_UPI_PROVIDERS.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={busy}
                        className="min-h-[40px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Create Account
                      </button>
                    </div>
                  </form>
                )}

                <div className="divide-y divide-slate-100">
                  {ownerBusinessBanks.map((b) => (
                    <div
                      key={b.id}
                      className="py-3 first:pt-1 last:pb-1 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {b.accountLabel || 'Business Account'} ·{' '}
                          <span className="font-mono text-slate-600">{b.docId}</span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {b.branchCode} · UPI: {(b.upiIds || []).join(', ') || 'None'}
                        </p>
                      </div>
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Business Tax + Recent POS Sales (5 cols) */}
            <div className="lg:col-span-5 space-y-5">
              {/* Business Tax Panel */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-emerald-700" />
                    <h3 className="text-sm font-bold text-slate-900">Business Taxes</h3>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    Rate: {activeMerchant.taxRatePct ?? 5}%
                  </span>
                </div>

                {/* Card Payment Tax Summary (RuPay/UPI Free vs Visa/Mastercard) */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">Card Payment Tax (MDR)</span>
                    <span className="text-[11px] font-mono text-emerald-700 font-semibold">
                      RuPay &amp; UPI: 0% Free
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Visa {CARD_PAYMENT_TAX_PCT.Visa}% · Mastercard {CARD_PAYMENT_TAX_PCT.Mastercard}% per card transaction
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] tabular-nums">
                    <div>
                      <span className="block font-sans text-slate-500">Paid by Business</span>
                      <strong className="text-slate-900">
                        {(activeMerchant.cardTaxPaidEmr ?? 0).toLocaleString()} EMR
                      </strong>
                    </div>
                    <div>
                      <span className="block font-sans text-slate-500">Charged to Customers</span>
                      <strong className="text-emerald-700">
                        {(activeMerchant.cardTaxCollectedEmr ?? 0).toLocaleString()} EMR
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Accrued Sales Tax Remittance */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-800">
                        Accrued POS Sales Tax
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Auto-calculated from POS card &amp; Quick Pay sales
                      </p>
                    </div>
                    <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                      {unremittedSalesTaxEmr.toLocaleString()} EMR
                    </p>
                  </div>
                  {unremittedSalesTaxEmr > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRemitSalesTax()}
                      className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      Remit {unremittedSalesTaxEmr.toLocaleString()} EMR from Business Account
                    </button>
                  )}
                </div>

                {/* Unpaid Business License / Gov Tax Bills */}
                {unpaidBusinessTaxes.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-600">
                      Unpaid Business Tax Bills ({unpaidBusinessTaxes.length})
                    </p>
                    <div className="divide-y divide-slate-100">
                      {unpaidBusinessTaxes.map((tax) => {
                        const emrDue = ionToEmr(tax.amountIon ?? 0, emrPerIon);
                        return (
                          <div
                            key={tax.id}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-mono font-semibold text-slate-900">
                                {tax.docId} · Business Tax
                              </p>
                              <p className="text-[11px] font-mono text-slate-500">
                                {emrDue.toLocaleString()} EMR · {formatMat(tax.amountIon ?? 0)}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePayBusinessTaxBill(tax)}
                              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              Pay Bill
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Gov Officer Business Tax Assessment (only in Gov/Admin view) */}
                {!isCitizenScoped && (
                  <form
                    onSubmit={(e) => void handleGovAssessBusinessTax(e)}
                    className="pt-3 border-t border-slate-100 flex items-center gap-2"
                  >
                    <input
                      type="number"
                      min="1"
                      required
                      value={govTaxIon}
                      onChange={(e) => setGovTaxIon(e.target.value)}
                      className="w-24 min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
                      placeholder="ION"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      Assess Business Tax (ION)
                    </button>
                  </form>
                )}
              </div>

              {/* Searchable Merchant Sales Ledger */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">Business Ledger</h3>
                  <span className="text-xs font-mono text-slate-500">
                    {merchantSalesHistory.length} entries
                  </span>
                </div>

                <FindBar
                  value={salesSearch}
                  onChange={setSalesSearch}
                  placeholder="Find receipt ID, customer, card..."
                  matchCount={filteredSales.length}
                  totalCount={merchantSalesHistory.length}
                  compact
                />

                {filteredSales.length === 0 ? (
                  <p className="text-xs text-slate-500 py-5 text-center">
                    No POS sales or business transactions yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto pr-1">
                    {filteredSales.map((tx) => {
                      const amt = tx.amountEmr ?? 0;
                      const amtIon = tx.amountIon ?? 0;
                      const isIncoming = amt > 0 || amtIon > 0;
                      const matchedBill = bills.find(
                        (b) =>
                          (tx.billDocId && b.docId === tx.billDocId) ||
                          (tx.txId && b.txId === tx.txId)
                      );
                      const canLinkBill =
                        !matchedBill &&
                        isIncoming &&
                        tx.type !== 'Refund' &&
                        tx.type !== 'TaxPayment';
                      const showViewBill = isBuySellTransaction({ tx, linkedBill: matchedBill });
                      return (
                        <div
                          key={tx.id}
                          className="py-2.5 space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="text-xs font-semibold text-slate-900 truncate">
                                  {tx.counterparty || tx.type}
                                </p>
                                {(tx.refunded || tx.disputeStatus === 'Refunded') && (
                                  <span className="text-[10px] font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1">
                                    REFUNDED
                                  </span>
                                )}
                                {matchedBill && (
                                  <span className="text-[10px] font-mono font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1">
                                    {matchedBill.docId}
                                  </span>
                                )}
                                {canLinkBill && (
                                  <span className="text-[10px] font-mono font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded px-1">
                                    UNBILLED
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 truncate">{tx.note}</p>
                              <p className="text-[11px] font-mono text-slate-400">
                                {tx.txId || tx.type}
                                {tx.upiId ? ` · ${tx.upiId}` : ''}
                              </p>
                            </div>
                            <p
                              className={`text-xs font-bold font-mono tabular-nums shrink-0 ${
                                isIncoming ? 'text-emerald-700' : 'text-slate-900'
                              }`}
                            >
                              {tx.amountEmr !== undefined
                                ? `${amt >= 0 ? '+' : ''}${amt.toLocaleString()} EMR`
                                : tx.amountIon !== undefined
                                ? `${amtIon >= 0 ? '+' : ''}${formatMat(amtIon)}`
                                : '—'}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            {showViewBill && (
                              <button
                                type="button"
                                onClick={() => {
                                  const billToShow =
                                    matchedBill ||
                                    (merchantPrimaryBank
                                      ? buildSyntheticBillFromTx({
                                          tx,
                                          bank: merchantPrimaryBank,
                                          citizen: merchantOwner || undefined,
                                          emrPerIon,
                                        })
                                      : null);
                                  if (billToShow) setActiveBillModal(billToShow);
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 hover:text-slate-900 underline cursor-pointer"
                              >
                                <Receipt className="w-3 h-3" />
                                <span>View Bill</span>
                              </button>
                            )}
                            {canLinkBill && (
                              <button
                                type="button"
                                onClick={() => openLinkBillModal(tx)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-md cursor-pointer"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>Link / Create Bill</span>
                              </button>
                            )}
                            {merchantPrimaryBank && isIncoming && (
                              <TransactionRefundControl
                                tx={tx}
                                sourceBank={merchantPrimaryBank}
                                bankAccounts={bankAccounts}
                                bankCards={bankCards}
                                merchants={merchants}
                                upsertDoc={upsertDoc}
                                notify={notify}
                                actorRole="business"
                                actorMark={
                                  operatorSession?.officialMark ||
                                  (activeMerchant ? `MR-${activeMerchant.docId}` : 'MERCHANT')
                                }
                                allowBusinessQuickPayRefund={true}
                                businessRefundOnly={true}
                                label="Refund Customer"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900">
                      All Business Bills ({merchantBills.length})
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          { id: 'all', label: 'All' },
                          { id: 'cash', label: 'Cash' },
                          { id: 'online', label: 'Online' },
                          { id: 'pending', label: 'Pending' },
                          { id: 'refunded', label: 'Refunded' },
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setBizBillFilter(chip.id)}
                          className={`px-2 py-0.5 text-[10px] font-semibold rounded cursor-pointer ${
                            bizBillFilter === chip.id
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {filteredMerchantBills.length === 0 ? (
                    <p className="text-[11px] text-slate-500 py-3 text-center bg-slate-50 border border-slate-200 rounded-xl">
                      No business bills match this filter yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto bg-slate-50/60 border border-slate-200 rounded-xl px-3">
                      {filteredMerchantBills.slice(0, 40).map((b) => {
                        const isCash = b.isCashRegistered || b.paymentMode === 'Cash';
                        return (
                          <div
                            key={b.id}
                            className="py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-semibold text-slate-900 truncate">
                                  {b.buyerUsername} ({b.buyerCitizenDocId})
                                </p>
                                {isCash && (
                                  <span className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">
                                    CASH
                                  </span>
                                )}
                                {b.status === 'Pending' && (
                                  <span className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                                    PENDING
                                  </span>
                                )}
                                {b.status === 'Refunded' && (
                                  <span className="text-[9px] font-mono font-semibold px-1 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                    REFUNDED
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] font-mono text-slate-500 truncate">
                                {b.docId} · {b.paymentMode} · {b.items.length} item{b.items.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                {formatPriceValue(b.totalEmr)} EMR
                              </span>
                              <button
                                type="button"
                                onClick={() => setActiveBillModal(b)}
                                className="px-2 py-1 text-[10px] font-semibold bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                Bill
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {linkTx && activeMerchant && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-emerald-700" />
                  <span>Link UPI / Bank Payment to Bill</span>
                </h3>
                <p className="text-xs font-mono text-slate-600 mt-0.5 truncate">
                  {linkTx.txId || linkTx.type} ·{' '}
                  {linkTx.amountEmr !== undefined
                    ? `${Math.abs(linkTx.amountEmr).toLocaleString()} EMR`
                    : linkTx.amountIon !== undefined
                    ? formatMat(Math.abs(linkTx.amountIon))
                    : '—'}{' '}
                  from {linkTx.counterparty || linkTx.upiId || 'Sender'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLinkTx(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex gap-2 border-b border-slate-100 bg-slate-50/70">
              <button
                type="button"
                onClick={() => setLinkTab('new')}
                className={`px-3 py-2 text-xs font-semibold border-b-2 cursor-pointer ${
                  linkTab === 'new'
                    ? 'border-emerald-700 text-emerald-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Create New Bill
              </button>
              <button
                type="button"
                onClick={() => setLinkTab('existing')}
                className={`px-3 py-2 text-xs font-semibold border-b-2 cursor-pointer ${
                  linkTab === 'existing'
                    ? 'border-emerald-700 text-emerald-800'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                Link Existing Bill ({linkableExistingBills.length})
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {linkTab === 'new' ? (
                <form onSubmit={(e) => void handleLinkCreateNewBill(e)} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <CitizenCodeInput
                        label="Buyer CZ ID / Username"
                        value={linkBuyerDocId}
                        onChange={(docId) => setLinkBuyerDocId(docId)}
                        placeholder="CZ-... or exact MC username"
                        requireAgentAuth={false}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Tax % <span className="font-normal text-slate-400">(0 if included)</span>
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        value={linkTaxPct}
                        onChange={(e) => setLinkTaxPct(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      Bill Note
                    </label>
                    <input
                      type="text"
                      maxLength={280}
                      value={linkNote}
                      onChange={(e) => setLinkNote(e.target.value)}
                      placeholder="Pre-paid order, items picked up later..."
                      className="w-full min-h-[40px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>

                  <BillItemsEditor
                    items={linkItems}
                    onChange={setLinkItems}
                    menuItems={linkedStoreMenuItems}
                    emrPerIon={emrPerIon}
                    title="Bill Items for This Payment"
                    showStorePicker={linkedStoreMenuItems.length === 0}
                  />

                  {(() => {
                    const paidEmr =
                      (linkTx.amountEmr ?? 0) > 0
                        ? roundEmrPrice(linkTx.amountEmr!)
                        : (linkTx.amountIon ?? 0) > 0
                        ? roundEmrPrice(ionToEmr(linkTx.amountIon!, emrPerIon))
                        : 0;
                    const totals =
                      linkItems.length > 0
                        ? calculateBillTotals(linkItems, Number(linkTaxPct) || 0, 0, emrPerIon)
                        : { subtotalEmr: paidEmr, taxEmr: 0, totalEmr: paidEmr };
                    const diff = roundEmrPrice(totals.totalEmr - paidEmr);
                    return (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <p className="text-slate-600">
                            Received Payment:{' '}
                            <span className="font-mono font-bold text-emerald-700">
                              {formatPriceValue(paidEmr)} EMR
                            </span>
                          </p>
                          <p className="text-slate-700">
                            Bill Total:{' '}
                            <span className="font-mono font-bold text-slate-900">
                              {formatPriceValue(totals.totalEmr)} EMR
                            </span>
                            {totals.taxEmr > 0 ? ` (incl. ${formatPriceValue(totals.taxEmr)} tax)` : ''}
                          </p>
                        </div>
                        {Math.abs(diff) > 0.009 && (
                          <span
                            className={`text-[11px] font-mono font-semibold px-2 py-1 rounded-lg border ${
                              diff > 0
                                ? 'bg-amber-50 text-amber-900 border-amber-200'
                                : 'bg-blue-50 text-blue-900 border-blue-200'
                            }`}
                          >
                            {diff > 0
                              ? `Balance due: ${formatPriceValue(diff)} EMR`
                              : `Overpaid: ${formatPriceValue(Math.abs(diff))} EMR`}
                          </span>
                        )}
                      </div>
                    );
                  })()}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setLinkTx(null)}
                      className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl cursor-pointer"
                    >
                      {busy ? 'Linking...' : 'Create & Link Bill'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500">
                    Choose a Pending bill or a bill not yet matched to a bank transaction. Both your business ledger and the buyer&apos;s bank history will be linked to it.
                  </p>
                  <FindBar
                    value={linkExistingSearch}
                    onChange={setLinkExistingSearch}
                    placeholder="Search bill ID, buyer, item..."
                    matchCount={linkableExistingBills.length}
                    totalCount={merchantBills.length}
                    compact
                  />
                  {linkableExistingBills.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center bg-slate-50 border border-slate-200 rounded-xl">
                      No pending or unlinked business bills found. Switch to &ldquo;Create New Bill&rdquo; to make one now.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-72 overflow-y-auto">
                      {linkableExistingBills.map((b) => (
                        <div
                          key={b.id}
                          className="p-3 flex items-center justify-between gap-3 text-xs hover:bg-slate-50"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900">{b.docId}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                {b.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 truncate">
                              {b.buyerUsername} ({b.buyerCitizenDocId}) · {b.items.length} item
                              {b.items.length === 1 ? '' : 's'}
                            </p>
                            {b.note && (
                              <p className="text-[10px] text-slate-400 truncate">{b.note}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono font-bold text-slate-900 tabular-nums">
                              {formatPriceValue(b.totalEmr)} EMR
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleLinkToExistingBill(b)}
                              className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
                            >
                              Link This Bill
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <BillReceiptModal
        bill={activeBillModal}
        onClose={() => setActiveBillModal(null)}
        onNotify={notify}
      />
    </div>
  );
}
