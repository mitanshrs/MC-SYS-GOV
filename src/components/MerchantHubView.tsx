import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Landmark,
  Lock,
  Nfc,
  Plus,
  Receipt,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BankTransaction, FinanceRecord } from '../types/civic';
import {
  emrToIon,
  formatMat,
  generateBankTxId,
  generateDocId,
  ionToEmr,
} from '../lib/currency';
import { verifySecret } from '../lib/security';
import {
  DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
  getCardLimits,
  isQuickPayNetworkEligible,
} from '../lib/bankLimits';
import { FindBar } from './FindBar';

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
  taxEmr: number;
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
    quickPayCodes,
    taxBills,
    operatorSession,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const isCitizenScoped = Boolean(scopedCitizenDocId);

  const visibleMerchants = useMemo(() => {
    if (scopedCitizenDocId) {
      return merchants.filter((m) => m.citizenDocId === scopedCitizenDocId);
    }
    return merchants;
  }, [merchants, scopedCitizenDocId]);

  const [selectedMerchantId, setSelectedMerchantId] = useState<string>('');
  const [showRegisterForm, setShowRegisterForm] = useState<boolean>(false);
  const [posMode, setPosMode] = useState<'quickpay' | 'card'>('quickpay');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<PosReceipt | null>(null);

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

  // Extra Business Account / UPI State
  const [showAddBizBank, setShowAddBizBank] = useState(false);
  const [extraBankLabel, setExtraBankLabel] = useState('');
  const [extraBankBranch, setExtraBankBranch] = useState(
    branches[0]?.branchCode || 'BR-MC01-MAIN'
  );
  const [extraUpiSlug, setExtraUpiSlug] = useState('');
  const [extraUpiProvider, setExtraUpiProvider] = useState(BUSINESS_UPI_PROVIDERS[0]);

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

  // Live Card Number + EXP Resolution & Transaction / 50% Remaining Limit Calculation
  const matchedCard = useMemo(() => {
    const digits = normalizeCardDigits(cardNumberInput);
    const exp = cardExpInput.trim();
    if (digits.length < 12 || exp.length < 4) return null;

    const card = bankCards.find(
      (c) =>
        normalizeCardDigits(c.cardNumber || '') === digits &&
        (c.cardExpiry || '').trim().toLowerCase() === exp.toLowerCase()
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

    const halfLimitEmr = Number((remainingLimitEmr * 0.5).toFixed(2));
    return {
      card,
      customer,
      linkedBank,
      cardLimits,
      transactionLimitEmr: cardLimits.transactionLimitEmr,
      remainingLimitEmr,
      halfLimitEmr,
    };
  }, [cardNumberInput, cardExpInput, bankCards, citizens, bankAccounts]);

  const parsedCardAmount = Number(cardAmount) || 0;
  const cardExceedsTxLimit = Boolean(
    matchedCard && parsedCardAmount > matchedCard.transactionLimitEmr
  );
  const cardExceedsFullLimit = Boolean(
    matchedCard &&
      (parsedCardAmount > matchedCard.remainingLimitEmr ||
        parsedCardAmount > matchedCard.transactionLimitEmr)
  );
  const cardRequiresPinForOver50 = Boolean(
    matchedCard &&
      parsedCardAmount > matchedCard.halfLimitEmr &&
      parsedCardAmount <= matchedCard.remainingLimitEmr &&
      parsedCardAmount <= matchedCard.transactionLimitEmr
  );

  // Sales History across merchant business bank account(s)
  const merchantSalesHistory = useMemo(() => {
    if (!merchantPrimaryBank) return [];
    const list: BankTransaction[] = (merchantPrimaryBank.transactions || []).filter(
      (tx) =>
        tx.type === 'MerchantSale' ||
        tx.type === 'UPIPayment' ||
        tx.type === 'QuickPay' ||
        tx.type === 'TaxPayment'
    );
    return list;
  }, [merchantPrimaryBank]);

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
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 30);
  }, [merchantSalesHistory, salesSearch]);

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

    if (amt > effectiveQPayCapEmr) {
      notify(
        `Charge (${amt.toLocaleString()} EMR) exceeds card Quick Pay limit of ${effectiveQPayCapEmr.toLocaleString()} EMR (max 50% of Transaction Limit).`,
        'error'
      );
      return;
    }

    if (amt > cardLimits.transactionLimitEmr) {
      notify(
        `Charge exceeds card Transaction Limit (${cardLimits.transactionLimitEmr.toLocaleString()} EMR).`,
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
      if (amt > avail) {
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
      if ((customerBank.emeraldBalance ?? 0) < amt) {
        notify('Declined — insufficient customer bank balance.', 'error');
        return;
      }
    }

    const taxRate = activeMerchant.taxRatePct ?? 5;
    const taxEmr = Number(((amt * taxRate) / 100).toFixed(2));
    const memoClean = qpNote.trim().slice(0, 100);
    const customerLabel = customer?.username || qp.citizenDocId || 'Customer';
    const actorMark = `MR:${activeMerchant.docId}`;

    setBusy(true);
    try {
      const txId = generateBankTxId('QP', activeMerchant.areaCode || 'POS');
      const timestamp = new Date().toISOString();

      // Debit customer side
      if (card && card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + amt).toFixed(2)),
        });
        if (customerBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_qpc`,
            txId,
            timestamp,
            type: 'QuickPay',
            amountEmr: -amt,
            counterparty: activeMerchant.businessName || activeMerchant.docId,
            branchCode: customerBank.branchCode,
            note:
              memoClean ||
              `Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4} at ${activeMerchant.businessName}`,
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
          amountEmr: -amt,
          counterparty: activeMerchant.businessName || activeMerchant.docId,
          branchCode: customerBank.branchCode,
          note:
            memoClean ||
            `Quick Pay (${qp.codeType}) at ${activeMerchant.businessName}`,
        };
        await upsertDoc('finance', customerBank.id, {
          emeraldBalance: Number(((customerBank.emeraldBalance ?? 0) - amt).toFixed(2)),
          transactions: [custTx, ...(customerBank.transactions || [])].slice(0, 100),
        });
      }

      // Credit Merchant Business Bank Account
      const merchTx: BankTransaction = {
        id: `tx_${Date.now()}_mrx`,
        txId,
        timestamp,
        type: 'MerchantSale',
        amountEmr: amt,
        counterparty: customerLabel,
        branchCode: merchantPrimaryBank.branchCode,
        note: `${memoClean || 'POS Quick Pay Sale'} · ${qp.codeType} Code · Est. tax ${taxEmr} EMR`,
      };
      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(((merchantPrimaryBank.emeraldBalance ?? 0) + amt).toFixed(2)),
        transactions: [merchTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      // Update Merchant Sales & Tax Accrual
      await upsertDoc('finance', activeMerchant.id, {
        totalSalesEmr: Number(((activeMerchant.totalSalesEmr ?? 0) + amt).toFixed(2)),
        totalTaxAccruedEmr: Number(
          ((activeMerchant.totalTaxAccruedEmr ?? 0) + taxEmr).toFixed(2)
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
        await maybeEmitBigPaymentAlert(
          customerBank,
          amt,
          `Big Quick Pay Charge (${amt.toLocaleString()} EMR)`,
          `${amt.toLocaleString()} EMR charged via Quick Pay (${qp.codeType}) at ${activeMerchant.businessName}. Receipt ${txId}.`,
          actorMark
        );
      }

      setReceipt({
        txId,
        merchantName: activeMerchant.businessName || activeMerchant.docId,
        amountEmr: amt,
        taxEmr,
        customerLabel,
        methodLabel: `Quick Pay (${qp.codeType === 'OneTime' ? 'One-Time Tap' : 'Fixed Tap Code'})`,
        note: memoClean || undefined,
        timestamp,
      });
      setQpAmount('');
      setQpCodeInput('');
      setQpNote('');
      notify(`Charged ${amt.toLocaleString()} EMR via Quick Pay (${txId})`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Quick Pay charge failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 4. POS Card Terminal Charge (Card Number + EXP · 50% Remaining Limit Rule)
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
      notify('Invalid Card Number or Expiry Date (MM/YY).', 'error');
      return;
    }

    const {
      card,
      customer,
      linkedBank,
      transactionLimitEmr,
      remainingLimitEmr,
      halfLimitEmr,
    } = matchedCard;

    if (card.status !== 'Active') {
      notify(`Card is ${card.status} and cannot be charged.`, 'error');
      return;
    }

    if (linkedBank && linkedBank.id === merchantPrimaryBank.id) {
      notify('Cannot charge a card linked to your own business bank account.', 'error');
      return;
    }

    if (amt > transactionLimitEmr) {
      notify(
        `Declined — exceeds card Transaction Limit (${transactionLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    if (amt > remainingLimitEmr) {
      notify(
        `Declined — exceeds remaining card limit (${remainingLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    // 50% Remaining Limit Rule:
    // Up to 50% of remaining limit -> Card Number + EXP authorized directly.
    // Over 50% of remaining limit -> Requires Customer Card PIN verification!
    let authMethodLabel = `Card Number + EXP (within 50% cap: ${halfLimitEmr.toLocaleString()} EMR)`;
    if (amt > halfLimitEmr) {
      if (!card.cardPinSet || !card.cardPinHash) {
        notify(
          `Card Number + EXP is limited to 50% of remaining limit (${halfLimitEmr.toLocaleString()} EMR). This card has no Card PIN set — ask customer to use a Quick Pay code or lower the charge.`,
          'error'
        );
        return;
      }
      const cleanPin = cardPinInput.trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        notify(
          `Charge exceeds 50% remaining limit (${halfLimitEmr.toLocaleString()} EMR). Enter the customer's 4–6 digit Card PIN.`,
          'error'
        );
        return;
      }
      const pinOk = await verifySecret(cleanPin, card.cardPinHash);
      if (!pinOk) {
        notify('Incorrect Customer Card PIN. Transaction declined.', 'error');
        return;
      }
      authMethodLabel = 'Card Number + EXP + Card PIN (>50% limit)';
    }

    const taxRate = activeMerchant.taxRatePct ?? 5;
    const taxEmr = Number(((amt * taxRate) / 100).toFixed(2));
    const memoClean = cardNote.trim().slice(0, 100);
    const customerLabel = customer?.username || card.citizenDocId || 'Cardholder';
    const actorMark = `MR:${activeMerchant.docId}`;

    setBusy(true);
    try {
      const txId = generateBankTxId('CC', activeMerchant.areaCode || 'POS');
      const timestamp = new Date().toISOString();

      if (card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + amt).toFixed(2)),
        });
        if (linkedBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_posc`,
            txId,
            timestamp,
            type: 'CreditCardSpend',
            amountEmr: -amt,
            counterparty: activeMerchant.businessName || activeMerchant.docId,
            branchCode: linkedBank.branchCode,
            note:
              memoClean ||
              `${card.cardNetwork} Credit •••• ${card.cardLast4} POS charge at ${activeMerchant.businessName}`,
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
          amountEmr: -amt,
          counterparty: activeMerchant.businessName || activeMerchant.docId,
          branchCode: linkedBank.branchCode,
          note:
            memoClean ||
            `${card.cardNetwork} Debit •••• ${card.cardLast4} POS charge at ${activeMerchant.businessName}`,
        };
        await upsertDoc('finance', linkedBank.id, {
          emeraldBalance: Number(((linkedBank.emeraldBalance ?? 0) - amt).toFixed(2)),
          transactions: [custTx, ...(linkedBank.transactions || [])].slice(0, 100),
        });
      }

      const merchTx: BankTransaction = {
        id: `tx_${Date.now()}_mrs`,
        txId,
        timestamp,
        type: 'MerchantSale',
        amountEmr: amt,
        counterparty: `${customerLabel} (${card.cardNetwork} •••• ${card.cardLast4})`,
        branchCode: merchantPrimaryBank.branchCode,
        note: `${memoClean || 'Card POS Sale'} · ${authMethodLabel} · Est. tax ${taxEmr} EMR`,
      };
      await upsertDoc('finance', merchantPrimaryBank.id, {
        emeraldBalance: Number(((merchantPrimaryBank.emeraldBalance ?? 0) + amt).toFixed(2)),
        transactions: [merchTx, ...(merchantPrimaryBank.transactions || [])].slice(0, 100),
      });

      await upsertDoc('finance', activeMerchant.id, {
        totalSalesEmr: Number(((activeMerchant.totalSalesEmr ?? 0) + amt).toFixed(2)),
        totalTaxAccruedEmr: Number(
          ((activeMerchant.totalTaxAccruedEmr ?? 0) + taxEmr).toFixed(2)
        ),
      });

      if (linkedBank) {
        await maybeEmitBigPaymentAlert(
          linkedBank,
          amt,
          `Big Card POS Charge (${amt.toLocaleString()} EMR)`,
          `${amt.toLocaleString()} EMR charged on ${card.cardNetwork} •••• ${card.cardLast4} at ${activeMerchant.businessName}. Receipt ${txId}.`,
          actorMark
        );
      }

      setReceipt({
        txId,
        merchantName: activeMerchant.businessName || activeMerchant.docId,
        amountEmr: amt,
        taxEmr,
        customerLabel: `${customerLabel} · ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`,
        methodLabel: authMethodLabel,
        note: memoClean || undefined,
        timestamp,
      });
      setCardAmount('');
      setCardNumberInput('');
      setCardExpInput('');
      setCardPinInput('');
      setCardNote('');
      notify(`Card charged ${amt.toLocaleString()} EMR (${txId})`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Card charge failed.', 'error');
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
          ((merchantPrimaryBank.emeraldBalance ?? 0) - unremittedSalesTaxEmr).toFixed(2)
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
        emeraldBalance: Number(((merchantPrimaryBank.emeraldBalance ?? 0) - dueEmr).toFixed(2)),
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

        <button
          type="button"
          onClick={() => setShowRegisterForm((v) => !v)}
          className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>{showRegisterForm && visibleMerchants.length > 0 ? 'Close Registration' : 'Register Business'}</span>
        </button>
      </div>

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
                className="flex-1 min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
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
                    +{receipt.amountEmr.toLocaleString()} EMR{' '}
                    <span className="text-xs font-normal text-emerald-800">
                      (est. {receipt.taxEmr.toLocaleString()} EMR business tax)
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

          {/* Business Summary Strip */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-mono text-emerald-700 font-semibold">
                  {activeMerchant.docId} · {activeMerchant.businessCategory} · {activeMerchant.areaCode}
                </p>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                  {activeMerchant.businessName}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Owner: {merchantOwner?.username || activeMerchant.citizenDocId} · Branch:{' '}
                  {activeMerchant.branchName || activeMerchant.branchCode}
                </p>
              </div>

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
            </div>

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

                  <div className="inline-grid grid-cols-2 bg-slate-100 rounded-xl p-1 gap-1 self-start sm:self-auto w-full sm:w-auto">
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
                  </div>
                </div>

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
                          min="0.01"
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
                        (Number(qpAmount) || 0) <= 0 ||
                        (Number(qpAmount) || 0) > matchedQuickPay.effectiveQPayCapEmr
                      }
                      className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Nfc className="w-4 h-4" />
                      <span>
                        {busy
                          ? 'Charging...'
                          : (Number(qpAmount) || 0) > 0
                            ? `Charge ${(Number(qpAmount) || 0).toLocaleString()} EMR via Quick Pay`
                            : 'Charge Quick Pay'}
                      </span>
                    </button>
                  </form>
                )}

                {/* POS Mode B: Card Terminal (Number + EXP · 50% Remaining Limit Rule) */}
                {posMode === 'card' && (
                  <form onSubmit={(e) => void handleChargeCard(e)} className="space-y-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Charge Amount (EMR)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min="0.01"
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
                          EXP (MM/YY)
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={7}
                          value={cardExpInput}
                          onChange={(e) => setCardExpInput(e.target.value)}
                          placeholder="12/30"
                          autoComplete="off"
                          className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                        />
                      </div>
                    </div>

                    {/* Live Card Verification & 50% Remaining Limit Indicator */}
                    {normalizeCardDigits(cardNumberInput).length >= 12 &&
                      cardExpInput.trim().length >= 4 && (
                        <div
                          className={`rounded-xl p-3.5 text-xs border space-y-1.5 ${
                            !matchedCard || matchedCard.card.status !== 'Active' || cardExceedsFullLimit
                              ? 'bg-red-50 border-red-200 text-red-900'
                              : cardRequiresPinForOver50
                                ? 'bg-amber-50 border-amber-200 text-amber-950'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          }`}
                        >
                          {matchedCard ? (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                                <span>
                                  {matchedCard.card.cardNetwork} {matchedCard.card.cardType} ••••{' '}
                                  {matchedCard.card.cardLast4} ·{' '}
                                  {matchedCard.customer?.username || matchedCard.card.citizenDocId}
                                </span>
                                <span className="font-mono">
                                  Tx Limit: {matchedCard.transactionLimitEmr.toLocaleString()} · Avail:{' '}
                                  {matchedCard.remainingLimitEmr.toLocaleString()} EMR
                                </span>
                              </div>
                              <p className="font-mono text-[11px]">
                                50% Number + EXP Cap: {matchedCard.halfLimitEmr.toLocaleString()} EMR
                                {cardExceedsTxLimit
                                  ? ` · Exceeds Card Transaction Limit (${matchedCard.transactionLimitEmr.toLocaleString()} EMR)!`
                                  : cardExceedsFullLimit
                                    ? ' · Exceeds total remaining limit!'
                                    : cardRequiresPinForOver50
                                      ? ' · Over 50% cap — Customer Card PIN required'
                                      : parsedCardAmount > 0
                                        ? ' · Within 50% cap — Number + EXP approved without PIN'
                                        : ''}
                              </p>
                            </>
                          ) : (
                            <p className="flex items-center gap-1.5">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>No active card matched that Card Number + EXP.</span>
                            </p>
                          )}
                        </div>
                      )}

                    {/* Conditional Customer Card PIN input when transaction > 50% of remaining limit */}
                    {cardRequiresPinForOver50 && (
                      <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                          <Lock className="w-4 h-4 text-amber-700" />
                          <span>Customer Card PIN Required (Exceeds 50% Remaining Limit)</span>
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
                            className="w-full min-h-[44px] px-3.5 py-2 text-center font-mono tracking-[0.4em] bg-white border border-amber-300 rounded-xl focus:outline-none focus:border-amber-600"
                          />
                        ) : (
                          <p className="text-xs text-amber-900">
                            This card has no Card PIN configured. Number + EXP charges are capped at{' '}
                            <strong>{matchedCard?.halfLimitEmr.toLocaleString()} EMR</strong> (50% of remaining limit). Ask the customer to pay via Quick Pay or set a Card PIN.
                          </p>
                        )}
                      </div>
                    )}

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
                        (cardRequiresPinForOver50 &&
                          (!matchedCard.card.cardPinSet || cardPinInput.length < 4))
                      }
                      className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>
                        {busy
                          ? 'Charging Card...'
                          : parsedCardAmount > 0
                            ? `Charge ${parsedCardAmount.toLocaleString()} EMR to Card`
                            : 'Charge Card'}
                      </span>
                    </button>

                    <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        Card Number + EXP works directly up to 50% of remaining card limit; larger charges require Card PIN.
                      </span>
                    </p>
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
                        className="flex-1 min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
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
                      return (
                        <div
                          key={tx.id}
                          className="py-2.5 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {tx.counterparty || tx.type}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{tx.note}</p>
                            <p className="text-[11px] font-mono text-slate-400">
                              {tx.txId || tx.type}
                            </p>
                          </div>
                          <p
                            className={`text-xs font-bold font-mono tabular-nums shrink-0 ${
                              amt >= 0 ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {amt >= 0 ? '+' : ''}
                            {amt.toLocaleString()} EMR
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
