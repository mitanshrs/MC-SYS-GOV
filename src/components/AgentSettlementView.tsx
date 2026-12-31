import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  Coins,
  Copy,
  CreditCard,
  Hash,
  Landmark,
  Lock,
  Nfc,
  Receipt,
  Scale,
  Store,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useCivic } from '../context/CivicContext';
import {
  emrToIon,
  generateAvailablePaymentNumber,
  generateBankTxId,
  generateDocId,
  ionToEmr,
} from '../lib/currency';
import { verifySecret } from '../lib/security';
import { getCardLimits, isQuickPayNetworkEligible } from '../lib/bankLimits';
import {
  CARD_PAYMENT_TAX_PCT,
  CARD_PIN_REQUIRED_THRESHOLD_PCT,
  calculateCardPaymentTax,
  getCardVerificationRequirement,
} from '../lib/bankEconomics';
import {
  AgentSettlementChannel,
  AgentSettlementLog,
  AgentSettlementMode,
  BankTransaction,
  FinanceRecord,
  StaffRecord,
} from '../types/civic';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { FindBar } from './FindBar';
import { DynamicUpiQrCard, formatPaymentNumberDisplay } from './DynamicUpiQrCard';
import { queueCardCashbackIfEligible } from '../lib/cardRewards';

const REGISTRY_ID = 'main';
const QUICK_POS_AMOUNTS = [10, 25, 50, 100, 250];

interface AgentPosReceipt {
  txId: string;
  shopName: string;
  amountEmr: number;
  customerTotalEmr: number;
  govCreditEmr: number;
  govCreditIon: number;
  commissionIon: number;
  cardTaxEmr: number;
  cardTaxPaidBy: 'Free' | 'Customer' | 'Merchant';
  customerLabel: string;
  methodLabel: string;
  note?: string;
  timestamp: string;
}

function normalizeCardDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function AgentSettlementView({
  compactShopId,
}: {
  compactShopId?: string;
}) {
  const {
    registry,
    citizens,
    shops,
    approvals,
    bankAccounts,
    bankCards,
    quickPayCodes,
    paymentRequests,
    operatorSession,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;

  const visibleShops = useMemo(() => {
    if (compactShopId) {
      return shops.filter((s) => s.id === compactShopId);
    }
    if (operatorSession?.type === 'agent' && operatorSession.shopId) {
      const own = shops.filter((s) => s.id === operatorSession.shopId);
      return own.length > 0 ? own : shops;
    }
    return shops;
  }, [shops, compactShopId, operatorSession]);

  const [selectedShopId, setSelectedShopId] = useState<string>(visibleShops[0]?.id || '');
  const activeShop: StaffRecord | undefined =
    visibleShops.find((s) => s.id === selectedShopId) || visibleShops[0];

  const [viewTab, setViewTab] = useState<'pos' | 'settle'>(
    compactShopId ? 'settle' : 'pos'
  );
  const [posMode, setPosMode] = useState<'quickpay' | 'card' | 'paynum'>('quickpay');

  // Agent POS State (all collected revenue credits Government Treasury directly)
  const [qpAmount, setQpAmount] = useState('');
  const [qpCodeInput, setQpCodeInput] = useState('');
  const [qpNote, setQpNote] = useState('');

  const [cardAmount, setCardAmount] = useState('');
  const [cardNumberInput, setCardNumberInput] = useState('');
  const [cardExpInput, setCardExpInput] = useState('');
  const [cardPinInput, setCardPinInput] = useState('');
  const [cardNote, setCardNote] = useState('');

  const [chargeCardPaymentTax, setChargeCardPaymentTax] = useState(false);

  const [pnAmount, setPnAmount] = useState('');
  const [pnNote, setPnNote] = useState('');
  const [pnTargetUpi, setPnTargetUpi] = useState('');

  const [posBusy, setPosBusy] = useState(false);
  const [posReceipt, setPosReceipt] = useState<AgentPosReceipt | null>(null);

  // Settlement State
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [remitIonInput, setRemitIonInput] = useState<string>('');
  const [collectIonInput, setCollectIonInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [historyFind, setHistoryFind] = useState<string>('');
  const [busySettle, setBusySettle] = useState(false);

  const eligibleBanks = useMemo<FinanceRecord[]>(() => {
    if (!activeShop) return [];
    const ownerCz = activeShop.ownerCitizenDocId;
    const sellerCz = operatorSession?.linkedCitizenDocId;
    const seen = new Set<string>();
    return bankAccounts.filter((b) => {
      if (b.status === 'Suspended' || b.status === 'Revoked' || b.status === 'Frozen') return false;
      const matches =
        (ownerCz && b.citizenDocId === ownerCz) ||
        (sellerCz && b.citizenDocId === sellerCz);
      if (!matches || seen.has(b.id)) return false;
      seen.add(b.id);
      return true;
    });
  }, [activeShop, bankAccounts, operatorSession?.linkedCitizenDocId]);

  const activeBank =
    eligibleBanks.find((b) => b.id === selectedBankId) || eligibleBanks[0] || null;

  const stats = useMemo(() => {
    if (!activeShop) {
      return {
        cashCollected: 0,
        cashRemitted: 0,
        cashOwed: 0,
        onlineSales: 0,
        commissionEarned: 0,
        commissionPaid: 0,
        commissionDue: 0,
        netBalanceIon: 0,
      };
    }
    const cashCollected = activeShop.cashCollectedIon ?? 0;
    const cashRemitted = activeShop.cashRemittedIon ?? 0;
    const cashOwed = Math.max(0, cashCollected - cashRemitted);
    const onlineSales = activeShop.onlineSalesIon ?? 0;
    const commissionEarned = activeShop.commissionEarnedIon ?? 0;
    const commissionPaid = activeShop.commissionPaidIon ?? 0;
    const commissionDue = Math.max(0, commissionEarned - commissionPaid);
    const netBalanceIon = commissionDue - cashOwed;
    return {
      cashCollected,
      cashRemitted,
      cashOwed,
      onlineSales,
      commissionEarned,
      commissionPaid,
      commissionDue,
      netBalanceIon,
    };
  }, [activeShop]);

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

  // Live Card Resolution by Card Number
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

  // Payment Number Target Resolution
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

  const shopPaymentRequests = useMemo(() => {
    if (!activeShop) return [];
    return paymentRequests.filter(
      (r) =>
        (r.branchCode === 'GOV-AGENT' || r.bankDocId === 'GOV-TREASURY') &&
        (r.merchantId === activeShop.id || r.merchantDocId === activeShop.docId)
    );
  }, [paymentRequests, activeShop]);

  const shopApprovals = useMemo(() => {
    if (!activeShop) return [];
    return approvals
      .filter((a) => a.isAgentSubmission && a.shopId === activeShop.id && a.status === 'Approved')
      .slice(0, 12);
  }, [approvals, activeShop]);

  const filteredHistory = useMemo(() => {
    const logs = activeShop?.settlementHistory || [];
    const q = historyFind.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((l) =>
      [l.txId, l.mode, l.cashChannel, l.commissionChannel, l.bankDocId || '', l.actorMark, l.note]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeShop?.settlementHistory, historyFind]);

  const agentShopUpiHandle = useMemo(() => {
    if (!activeShop) return 'treasury@gov.agent';
    const slug = (activeShop.code || activeShop.docId)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    return `gov@${slug || 'agent'}.treasury`;
  }, [activeShop]);

  const handleCopy = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    notify(`${label} copied: ${value}`, 'success');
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
  // A1. Agent POS Quick Pay (Direct to Government Treasury — No Agent Bank Credit)
  // ---------------------------------------------------------------------------
  const handleAgentQuickPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShop || posBusy) return;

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
    const govNetEmr = cardTaxCalc.merchantNetEmr;

    if (customerChargeEmr > effectiveQPayCapEmr) {
      notify(
        `Total charge (${customerChargeEmr.toLocaleString()} EMR) exceeds card Quick Pay limit of ${effectiveQPayCapEmr.toLocaleString()} EMR.`,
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

    const memoClean = qpNote.trim().slice(0, 100);
    const customerLabel = customer?.username || qp.citizenDocId || 'Customer';
    const actorMark = operatorSession?.officialMark || activeShop.officialMark;
    const govCounterparty = `Government Treasury (${activeShop.name} · ${activeShop.docId})`;
    const taxSuffix =
      cardTaxCalc.cardTaxEmr > 0
        ? ` · Card Tax ${cardTaxCalc.cardTaxEmr} EMR (${cardTaxCalc.paidBy})`
        : ' · 0% Card Tax (Free)';

    setPosBusy(true);
    try {
      const txId = generateBankTxId('QP', activeShop.code || 'GOV');
      const timestamp = new Date().toISOString();

      // 1. Debit Customer Card / Bank Account
      if (card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + customerChargeEmr).toFixed(2)),
        });
        if (customerBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_agqpc`,
            txId,
            timestamp,
            type: 'QuickPay',
            amountEmr: -customerChargeEmr,
            counterparty: govCounterparty,
            branchCode: customerBank.branchCode,
            cardId: card.id,
            cardLast4: card.cardLast4,
            cardNetwork: card.cardNetwork,
            merchantId: activeShop.id,
            merchantDocId: activeShop.docId,
            merchantName: `${activeShop.name} (Gov Agent)`,
            paymentMethod: 'QuickPay',
            cardTaxEmr: cardTaxCalc.cardTaxEmr,
            cardTaxPaidBy: cardTaxCalc.paidBy,
            note: `${
              memoClean ||
              `Gov POS Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4} at ${activeShop.name}`
            }${taxSuffix}`,
          };
          await upsertDoc('finance', customerBank.id, {
            lastMovementAt: timestamp,
            transactions: [custTx, ...(customerBank.transactions || [])].slice(0, 100),
          });
        }
      } else if (customerBank) {
        const custTx: BankTransaction = {
          id: `tx_${Date.now()}_agqpb`,
          txId,
          timestamp,
          type: 'QuickPay',
          amountEmr: -customerChargeEmr,
          counterparty: govCounterparty,
          branchCode: customerBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          merchantId: activeShop.id,
          merchantDocId: activeShop.docId,
          merchantName: `${activeShop.name} (Gov Agent)`,
          paymentMethod: 'QuickPay',
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          cardTaxPaidBy: cardTaxCalc.paidBy,
          note: `${
            memoClean ||
            `Gov POS Quick Pay (${qp.codeType}) via ${card.cardNetwork} •••• ${card.cardLast4} at ${activeShop.name}`
          }${taxSuffix}`,
        };
        await upsertDoc('finance', customerBank.id, {
          emeraldBalance: Number(
            Math.max(0, (customerBank.emeraldBalance ?? 0) - customerChargeEmr).toFixed(2)
          ),
          lastMovementAt: timestamp,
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
          merchantDocId: activeShop.docId,
          merchantName: `${activeShop.name} (Gov Agent)`,
          registry,
          earnedAtIso: timestamp,
        });
      }

      // 2. Credit Government Treasury directly via Agent Shop onlineSalesIon (NO private/agent bank account credited!)
      const govCreditIon = Math.max(1, emrToIon(govNetEmr, emrPerIon));
      const commIon = Math.max(
        1,
        Math.round(govCreditIon * (activeShop.commissionRate ?? 0.05))
      );
      await upsertDoc('staff', activeShop.id, {
        onlineSalesIon: stats.onlineSales + govCreditIon,
        commissionEarnedIon: stats.commissionEarned + commIon,
      });

      // 3. Mark OneTime code Used or increment Fixed code usage counter
      await upsertDoc('finance', qp.id, {
        status: qp.codeType === 'OneTime' ? 'Used' : 'Active',
        usesCount: (qp.usesCount ?? 0) + 1,
        lastUsedAt: timestamp.slice(0, 40),
        lastMerchantName: `${activeShop.name} (Gov Agent)`.slice(0, 100),
      });

      if (customerBank) {
        try {
          await maybeEmitBigPaymentAlert(
            customerBank,
            customerChargeEmr,
            `Big Gov Agent Quick Pay (${customerChargeEmr.toLocaleString()} EMR)`,
            `${customerChargeEmr.toLocaleString()} EMR paid to Government Treasury via Agent ${activeShop.name}. Receipt ${txId}.`,
            actorMark
          );
        } catch {
          // Non-fatal
        }
      }

      setPosReceipt({
        txId,
        shopName: `${activeShop.name} (${activeShop.docId})`,
        amountEmr: amt,
        customerTotalEmr: customerChargeEmr,
        govCreditEmr: govNetEmr,
        govCreditIon,
        commissionIon: commIon,
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        customerLabel,
        methodLabel: `Quick Pay (${qp.codeType}) → Government Treasury`,
        note: memoClean || undefined,
        timestamp,
      });
      setQpAmount('');
      setQpCodeInput('');
      setQpNote('');
      notify(
        `Received ${customerChargeEmr.toLocaleString()} EMR directly to Government (${govCreditIon} ION · +${commIon} ION 5% comm)`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Quick Pay charge failed.', 'error');
    } finally {
      setPosBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // A2. Agent POS Charge Card (Direct to Government Treasury)
  // ---------------------------------------------------------------------------
  const handleAgentChargeCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShop || posBusy) return;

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

    const cardTaxCalc = calculateCardPaymentTax(
      amt,
      card.cardNetwork,
      chargeCardPaymentTax
    );
    const customerChargeEmr = cardTaxCalc.customerTotalEmr;
    const govNetEmr = cardTaxCalc.merchantNetEmr;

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

    const authCheck = getCardVerificationRequirement(card, customerChargeEmr);
    let authMethodLabel = `Card Number (< ${authCheck.expThresholdPct}% of limit)`;

    if (authCheck.requiresExp) {
      if (!expMatches) {
        notify(
          `Charge is ${authCheck.pctOfLimit}% of total limit (≥ ${authCheck.expThresholdPct}%). Enter valid EXP (MM/YY) to authorize.`,
          'error'
        );
        return;
      }
      authMethodLabel = `Card Number + EXP (≥ ${authCheck.expThresholdPct}% limit)`;
    }

    if (authCheck.requiresPin) {
      if (!card.cardPinSet || !card.cardPinHash) {
        notify(
          `Charge is ${authCheck.pctOfLimit}% of limit (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}%). Customer Card PIN is required, but none is set.`,
          'error'
        );
        return;
      }
      const cleanPin = cardPinInput.trim();
      if (!/^\d{4,6}$/.test(cleanPin)) {
        notify(
          `Charge is ≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% (${authCheck.pinThresholdEmr.toLocaleString()} EMR). Enter the customer's 4–6 digit Card PIN.`,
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

    const memoClean = cardNote.trim().slice(0, 100);
    const customerLabel = customer?.username || card.citizenDocId || 'Cardholder';
    const actorMark = operatorSession?.officialMark || activeShop.officialMark;
    const govCounterparty = `Government Treasury (${activeShop.name} · ${activeShop.docId})`;
    const cardTaxSuffix =
      cardTaxCalc.cardTaxEmr > 0
        ? ` · Card Tax ${cardTaxCalc.cardTaxEmr} EMR (${cardTaxCalc.paidBy})`
        : ' · RuPay 0% Card Tax (Free)';

    setPosBusy(true);
    try {
      const txId = generateBankTxId('CC', activeShop.code || 'GOV');
      const timestamp = new Date().toISOString();

      if (card.cardType === 'Credit') {
        await upsertDoc('finance', card.id, {
          creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + customerChargeEmr).toFixed(2)),
        });
        if (linkedBank) {
          const custTx: BankTransaction = {
            id: `tx_${Date.now()}_agcc`,
            txId,
            timestamp,
            type: 'CreditCardSpend',
            amountEmr: -customerChargeEmr,
            counterparty: govCounterparty,
            branchCode: linkedBank.branchCode,
            cardId: card.id,
            cardLast4: card.cardLast4,
            cardNetwork: card.cardNetwork,
            merchantId: activeShop.id,
            merchantDocId: activeShop.docId,
            merchantName: `${activeShop.name} (Gov Agent)`,
            paymentMethod: 'CardPOS',
            cardTaxEmr: cardTaxCalc.cardTaxEmr,
            cardTaxPaidBy: cardTaxCalc.paidBy,
            note: `${
              memoClean ||
              `Gov POS ${card.cardNetwork} Credit •••• ${card.cardLast4} at ${activeShop.name}`
            }${cardTaxSuffix}`,
          };
          await upsertDoc('finance', linkedBank.id, {
            lastMovementAt: timestamp,
            transactions: [custTx, ...(linkedBank.transactions || [])].slice(0, 100),
          });
        }
      } else {
        if (!linkedBank) {
          notify('Card linked bank account not found.', 'error');
          return;
        }
        const custTx: BankTransaction = {
          id: `tx_${Date.now()}_agcd`,
          txId,
          timestamp,
          type: 'CreditCardSpend',
          amountEmr: -customerChargeEmr,
          counterparty: govCounterparty,
          branchCode: linkedBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          merchantId: activeShop.id,
          merchantDocId: activeShop.docId,
          merchantName: `${activeShop.name} (Gov Agent)`,
          paymentMethod: 'CardPOS',
          cardTaxEmr: cardTaxCalc.cardTaxEmr,
          cardTaxPaidBy: cardTaxCalc.paidBy,
          note: `${
            memoClean ||
            `Gov POS ${card.cardNetwork} Debit •••• ${card.cardLast4} at ${activeShop.name}`
          }${cardTaxSuffix}`,
        };
        await upsertDoc('finance', linkedBank.id, {
          emeraldBalance: Number(
            Math.max(0, (linkedBank.emeraldBalance ?? 0) - customerChargeEmr).toFixed(2)
          ),
          lastMovementAt: timestamp,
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
          merchantDocId: activeShop.docId,
          merchantName: `${activeShop.name} (Gov Agent)`,
          registry,
          earnedAtIso: timestamp,
        });
      }

      // Credit Government Treasury directly (NO agent/merchant bank credit)
      const govCreditIon = Math.max(1, emrToIon(govNetEmr, emrPerIon));
      const commIon = Math.max(
        1,
        Math.round(govCreditIon * (activeShop.commissionRate ?? 0.05))
      );
      await upsertDoc('staff', activeShop.id, {
        onlineSalesIon: stats.onlineSales + govCreditIon,
        commissionEarnedIon: stats.commissionEarned + commIon,
      });

      if (linkedBank) {
        try {
          await maybeEmitBigPaymentAlert(
            linkedBank,
            customerChargeEmr,
            `Big Gov Card Charge (${customerChargeEmr.toLocaleString()} EMR)`,
            `${customerChargeEmr.toLocaleString()} EMR paid on ${card.cardNetwork} •••• ${card.cardLast4} to Government Treasury via Agent ${activeShop.name}. Receipt ${txId}.`,
            actorMark
          );
        } catch {
          // Non-fatal
        }
      }

      setPosReceipt({
        txId,
        shopName: `${activeShop.name} (${activeShop.docId})`,
        amountEmr: amt,
        customerTotalEmr: customerChargeEmr,
        govCreditEmr: govNetEmr,
        govCreditIon,
        commissionIon: commIon,
        cardTaxEmr: cardTaxCalc.cardTaxEmr,
        cardTaxPaidBy: cardTaxCalc.paidBy,
        customerLabel: `${customerLabel} · ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`,
        methodLabel: `${authMethodLabel} → Government Treasury`,
        note: memoClean || undefined,
        timestamp,
      });
      setCardAmount('');
      setCardNumberInput('');
      setCardExpInput('');
      setCardPinInput('');
      setCardNote('');
      notify(
        `Charged ${customerChargeEmr.toLocaleString()} EMR → Government Treasury (${govCreditIon} ION · +${commIon} ION 5% comm)`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Card charge failed.', 'error');
    } finally {
      setPosBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // A3. Generate Agent Government Payment Number & Dynamic UPI Request
  // ---------------------------------------------------------------------------
  const handleAgentCreatePaymentNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShop || posBusy) return;

    const amt = Number(Number(pnAmount).toFixed(2));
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
    const actorMark = operatorSession?.officialMark || activeShop.officialMark;

    setPosBusy(true);
    try {
      await upsertDoc(
        'finance',
        recordId,
        {
          kind: 'payment_request',
          docId: docId.slice(0, 40),
          paymentNumber,
          citizenDocId: (activeShop.ownerCitizenDocId || '').slice(0, 40),
          bankDocId: 'GOV-TREASURY',
          branchCode: 'GOV-AGENT',
          merchantId: activeShop.id.slice(0, 128),
          merchantDocId: activeShop.docId.slice(0, 40),
          merchantName: `${activeShop.name} (Gov Agent)`.slice(0, 100),
          payeeName: `Government Treasury (${activeShop.name})`.slice(0, 100),
          payeeUpiId: agentShopUpiHandle.slice(0, 80),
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
              title: `Gov Payment Request ${formatPaymentNumberDisplay(paymentNumber)} (${amt.toLocaleString()} EMR)`.slice(0, 120),
              message: `Government Treasury (via Agent ${activeShop.name}) requested ${amt.toLocaleString()} EMR${noteClean ? ` for "${noteClean}"` : ''}. Pay with Payment # ${paymentNumber} in Civic Bank Pay.`.slice(0, 320),
              amountEmr: amt,
              read: false,
              status: 'Active',
              madeByMark: actorMark.slice(0, 80),
            },
            true
          );
        } catch {
          // Non-fatal
        }
      }

      setPnAmount('');
      setPnNote('');
      setPnTargetUpi('');
      notify(
        requestedFromUpiId
          ? `Gov Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR) sent to ${requestedFromUpiId}!`
          : `Gov Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR) created!`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to create Payment Number.',
        'error'
      );
    } finally {
      setPosBusy(false);
    }
  };

  const handleCancelPaymentNumber = async (req: FinanceRecord) => {
    if (posBusy || req.status !== 'Pending') return;
    setPosBusy(true);
    try {
      await removeDoc('finance', req.id);
      notify(`Cancelled and freed Payment # ${formatPaymentNumberDisplay(req.paymentNumber || req.docId)}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel Payment Number.', 'error');
    } finally {
      setPosBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // B. Cash & 5% Commission Settlement Engine
  // ---------------------------------------------------------------------------
  const runSettlement = async (params: {
    mode: AgentSettlementMode;
    cashIon: number;
    commissionIon: number;
    cashChannel: AgentSettlementChannel;
    commissionChannel: AgentSettlementChannel;
    useBank: boolean;
  }) => {
    if (!activeShop) return;
    if (params.cashIon <= 0 && params.commissionIon <= 0) {
      notify('Nothing pending to settle right now.', 'info');
      return;
    }
    if (params.cashIon > stats.cashOwed) {
      notify(`Cash remit exceeds amount owed (${stats.cashOwed} ION).`, 'error');
      return;
    }
    if (params.commissionIon > stats.commissionDue) {
      notify(`Commission collect exceeds unpaid commission (${stats.commissionDue} ION).`, 'error');
      return;
    }

    const netIon = params.commissionIon - params.cashIon;
    const needsOnlineBank =
      params.useBank ||
      params.cashChannel === 'OnlineBank' ||
      params.commissionChannel === 'OnlineBank';

    if (needsOnlineBank && !activeBank) {
      notify(
        'No active Civic Bank account linked to Shop Owner or Agent CZ. Use Bank Counter Cash or open a bank account.',
        'error'
      );
      return;
    }

    if (params.mode === 'DualOnline' && activeBank) {
      const cashNeedEmr = ionToEmr(params.cashIon, emrPerIon);
      if ((activeBank.emeraldBalance ?? 0) < cashNeedEmr) {
        notify(
          `Bank ${activeBank.docId} needs ${cashNeedEmr} EMR for Separate Online Remit — use Net Offset Online instead.`,
          'error'
        );
        return;
      }
    } else if (needsOnlineBank && netIon < 0 && activeBank) {
      const netDebitEmr = ionToEmr(Math.abs(netIon), emrPerIon);
      if ((activeBank.emeraldBalance ?? 0) < netDebitEmr) {
        notify(
          `Bank ${activeBank.docId} has ${(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR, needs ${netDebitEmr} EMR.`,
          'error'
        );
        return;
      }
    }

    setBusySettle(true);
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      const stamp = nowIso.slice(0, 16).replace('T', ' ');
      const txId = `STL-${Date.now().toString().slice(-6)}`;
      const actorMark = operatorSession?.officialMark || activeShop.officialMark;

      const netDirection: AgentSettlementLog['netDirection'] =
        netIon > 0 ? 'GovToAgent' : netIon < 0 ? 'AgentToGov' : 'Even';

      const defaultNote =
        params.mode === 'NetOffset'
          ? netIon < 0
            ? `Net Offset (${params.cashChannel === 'OnlineBank' ? 'Online Bank' : 'Bank Cash'}): Kept cash, deducted ${params.commissionIon} ION 5% commission, paid ${Math.abs(netIon)} ION net to Gov`
            : netIon > 0
            ? `Net Offset (${params.commissionChannel === 'OnlineBank' ? 'Online Bank' : 'Bank Cash'}): Kept ${params.cashIon} ION cash & received ${netIon} ION net commission from Gov`
            : `Even Net Offset: ${params.cashIon} ION cash owed matched ${params.commissionIon} ION commission`
          : params.mode === 'DualOnline'
          ? `100% Online Dual Settlement via ${activeBank?.docId}: Remitted ${params.cashIon} ION cash & collected ${params.commissionIon} ION commission`
          : params.mode === 'CashRemit'
          ? `Remitted ${params.cashIon} ION cash owed via ${params.cashChannel === 'OnlineBank' ? `Online Bank ${activeBank?.docId}` : 'Bank Cash Counter'}`
          : `Collected ${params.commissionIon} ION 5% commission via ${params.commissionChannel === 'OnlineBank' ? `Online Bank ${activeBank?.docId}` : 'Bank Cash Counter'}`;

      const logEntry: AgentSettlementLog = {
        id: `stl_${Date.now()}`,
        txId,
        timestamp: stamp,
        mode: params.mode,
        cashChannel: params.cashChannel,
        commissionChannel: params.commissionChannel,
        cashSettledIon: params.cashIon,
        commissionSettledIon: params.commissionIon,
        netDirection,
        netAmountIon: Math.abs(netIon),
        bankAccountId: needsOnlineBank ? activeBank?.id : undefined,
        bankDocId: needsOnlineBank ? activeBank?.docId : undefined,
        actorMark,
        note: noteInput.trim() || defaultNote,
      };

      batch.update(doc(db, 'registries', REGISTRY_ID, 'staff', activeShop.id), {
        cashRemittedIon: stats.cashRemitted + params.cashIon,
        commissionPaidIon: stats.commissionPaid + params.commissionIon,
        settlementHistory: [logEntry, ...(activeShop.settlementHistory || [])].slice(0, 60),
        updatedAt: serverTimestamp(),
      });

      if (needsOnlineBank && activeBank) {
        const netEmrDelta = ionToEmr(netIon, emrPerIon);
        const txsToPrepend: BankTransaction[] = [];

        if (params.mode === 'DualOnline') {
          const remitEmr = ionToEmr(params.cashIon, emrPerIon);
          const commEmr = ionToEmr(params.commissionIon, emrPerIon);
          txsToPrepend.push(
            {
              id: `tx_stl_comm_${Date.now() + 1}`,
              txId: `${txId}-C`,
              timestamp: stamp,
              type: 'CommissionPayout',
              amountEmr: commEmr,
              amountIon: params.commissionIon,
              counterparty: `Federal Treasury (5% Commission)`,
              tellerMark: actorMark,
              note: `Online 5% commission collected for ${activeShop.officialMark}`,
            },
            {
              id: `tx_stl_rem_${Date.now()}`,
              txId: `${txId}-R`,
              timestamp: stamp,
              type: 'Transfer',
              amountEmr: -remitEmr,
              amountIon: -params.cashIon,
              counterparty: `Federal Treasury (Agent Cash Remit)`,
              tellerMark: actorMark,
              note: `Online remittance of cash collected for ${activeShop.officialMark}`,
            }
          );
        } else if (netEmrDelta !== 0) {
          txsToPrepend.push({
            id: `tx_stl_${Date.now()}`,
            txId,
            timestamp: stamp,
            type: netEmrDelta > 0 ? 'CommissionPayout' : 'Transfer',
            amountEmr: netEmrDelta,
            amountIon: netIon,
            counterparty: 'Federal Treasury (Agent Settlement)',
            tellerMark: actorMark,
            note: logEntry.note,
          });
        }

        if (txsToPrepend.length > 0) {
          batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', activeBank.id), {
            emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + netEmrDelta).toFixed(2)),
            lastMovementAt: nowIso,
            transactions: [...txsToPrepend, ...(activeBank.transactions || [])].slice(0, 80),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setRemitIonInput('');
      setCollectIonInput('');
      setNoteInput('');
      notify(`Settlement ${txId} recorded cleanly`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Settlement failed.', 'error');
    } finally {
      setBusySettle(false);
    }
  };

  if (visibleShops.length === 0 || !activeShop) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        No Agent Shops registered yet. Register an Agent Shop first to receive POS payments for the Government and track 5% commissions.
      </div>
    );
  }

  const remitAmountIon = Math.min(
    stats.cashOwed,
    Math.max(1, Number(remitIonInput) || stats.cashOwed)
  );
  const collectAmountIon = Math.min(
    stats.commissionDue,
    Math.max(1, Number(collectIonInput) || stats.commissionDue)
  );
  const ownerCitizen = citizens.find((c) => c.docId === activeShop.ownerCitizenDocId);

  return (
    <div className="space-y-6">
      {/* Header, Shop Selector & View Mode Toggle */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        {!compactShopId && (
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Agent Gov POS &amp; 5% Commission Settlements
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Collect customer payments directly to the Government Treasury via Quick Pay, Card POS, or Payment Numbers — and settle cash or collect your 5% commissions.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 ml-auto">
          {visibleShops.length > 1 && !compactShopId && (
            <select
              value={activeShop.id}
              onChange={(e) => {
                setSelectedShopId(e.target.value);
                setSelectedBankId('');
              }}
              className="px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {visibleShops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.officialMark} — {s.name}
                </option>
              ))}
            </select>
          )}

          <div className="inline-grid grid-cols-2 bg-slate-100 border border-slate-200 rounded-xl p-1 gap-1">
            <button
              type="button"
              onClick={() => setViewTab('pos')}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                viewTab === 'pos'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Nfc className="w-3.5 h-3.5" />
              <span>Receive Money (POS → Gov)</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('settle')}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                viewTab === 'settle'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>Cash &amp; 5% Settlements</span>
            </button>
          </div>
        </div>
      </div>

      {/* Shop Identity & Settlement Bank Account Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
            <Store className="w-5 h-5 text-blue-700" />
          </div>
          <div>
            <p className="text-xs font-mono font-semibold text-blue-700">
              {activeShop.docId} · {activeShop.officialMark} · Treasury UPI {agentShopUpiHandle}
            </p>
            <h3 className="text-base font-bold text-slate-900">{activeShop.name}</h3>
            <p className="text-xs text-slate-500">
              Owner: {ownerCitizen ? `${ownerCitizen.username} (${ownerCitizen.docId})` : activeShop.ownerCitizenDocId || '—'} · Rate 5% · POS money credits Government directly
            </p>
          </div>
        </div>

        <div className="flex-1 max-w-md space-y-1">
          <label className="block text-[11px] font-medium text-slate-600">
            Bank Account for Online Commission / Remittance Settlements
          </label>
          {eligibleBanks.length === 0 ? (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              No active Civic Bank linked to Shop Owner ({activeShop.ownerCitizenDocId || '—'}) or Agent CZ — use <strong>Bank Cash Counter</strong> or open a bank account.
            </div>
          ) : (
            <select
              value={activeBank?.id || ''}
              onChange={(e) => setSelectedBankId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {eligibleBanks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.docId} ({b.accountType || 'Savings'}{b.accountLabel ? ` · ${b.accountLabel}` : ''}) — {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Key Financial Ledgers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Banknote className="w-3.5 h-3.5 text-amber-600" />
            <span>Cash Owed to Gov</span>
          </p>
          <DualCurrencyDisplay ion={stats.cashOwed} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            Collected {stats.cashCollected} · Remitted {stats.cashRemitted} ION
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-blue-700" />
            <span>Online &amp; POS → Gov Direct</span>
          </p>
          <DualCurrencyDisplay ion={stats.onlineSales} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            0 ION cash owed · Earned 5% commission
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-emerald-700" />
            <span>5% Commission Due from Gov</span>
          </p>
          <DualCurrencyDisplay ion={stats.commissionDue} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            Earned {stats.commissionEarned} · Paid {stats.commissionPaid} ION
          </p>
        </div>

        <div
          className={`border rounded-xl p-4 space-y-1 ${
            stats.netBalanceIon < 0
              ? 'bg-amber-50/70 border-amber-200'
              : stats.netBalanceIon > 0
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-slate-50 border-slate-200'
          }`}
        >
          <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5" />
            <span>
              {stats.netBalanceIon < 0
                ? 'Net Agent Owes Gov'
                : stats.netBalanceIon > 0
                ? 'Net Gov Owes Agent'
                : 'Net Balanced'}
            </span>
          </p>
          <DualCurrencyDisplay ion={Math.abs(stats.netBalanceIon)} emrPerIon={emrPerIon} />
          <p className="text-[11px] text-slate-600">
            {stats.netBalanceIon < 0
              ? `Keep ${stats.commissionDue} ION commission, remit rest`
              : stats.netBalanceIon > 0
              ? `Keep ${stats.cashOwed} ION cash, collect rest`
              : 'No net cash or commission pending'}
          </p>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: AGENT GOV POS TERMINAL (Money goes straight to Gov Treasury)   */}
      {/* ===================================================================== */}
      {viewTab === 'pos' && (
        <div className="space-y-5">
          {posReceipt && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-bold text-emerald-950">
                      Government Treasury Receipt
                    </p>
                    <span className="text-xs font-mono font-semibold text-emerald-800">
                      {posReceipt.txId}
                    </span>
                  </div>
                  <p className="text-base font-bold font-mono tabular-nums text-emerald-900">
                    Gov Credited: {posReceipt.govCreditEmr.toLocaleString()} EMR ({posReceipt.govCreditIon} ION) · +5% Agent Comm ({posReceipt.commissionIon} ION)
                  </p>
                  <p className="text-xs text-emerald-900/80">
                    Customer: {posReceipt.customerLabel} · Charged {posReceipt.customerTotalEmr.toLocaleString()} EMR · {posReceipt.methodLabel}
                    {posReceipt.cardTaxEmr > 0
                      ? ` · Card Tax ${posReceipt.cardTaxEmr} EMR (${posReceipt.cardTaxPaidBy})`
                      : ' · 0% Card Tax'}
                  </p>
                  {posReceipt.note && (
                    <p className="text-xs text-emerald-800/80">Note: {posReceipt.note}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleCopy(posReceipt.txId, 'Receipt ID')}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy ID</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPosReceipt(null)}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* POS Charge Terminal (7 cols) */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Agent Government POS Terminal
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Works like a Merchant POS, except customer money goes straight to the Government Treasury (not an agent bank account) and you earn 5% commission.
                  </p>
                </div>

                <div className="inline-grid grid-cols-3 bg-slate-100 rounded-xl p-1 gap-1 self-start sm:self-auto w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setPosMode('quickpay')}
                    className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
                      posMode === 'quickpay'
                        ? 'bg-blue-700 text-white'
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
                        ? 'bg-blue-700 text-white'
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
                        ? 'bg-blue-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Hash className="w-3.5 h-3.5" />
                    <span>Pay # Request</span>
                  </button>
                </div>
              </div>

              {/* POS Mode 1: Quick Pay */}
              {posMode === 'quickpay' && (
                <form onSubmit={(e) => void handleAgentQuickPay(e)} className="space-y-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount to Collect for Gov (EMR)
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
                        className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-blue-700"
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
                      Customer Quick Pay Code (6–8 digits — Visa / Mastercard)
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
                      className="w-full min-h-[48px] px-4 py-2.5 text-lg font-mono tracking-[0.2em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-blue-700"
                    />

                    {qpCodeInput.replace(/\D/g, '').length >= 6 && (
                      <div
                        className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-center gap-2 ${
                          matchedQuickPay?.record.status === 'Active' &&
                          matchedQuickPay.qPayEnabled &&
                          qpCardTaxPreview.customerTotalEmr <= matchedQuickPay.effectiveQPayCapEmr
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <Nfc className="w-4 h-4 shrink-0" />
                        {matchedQuickPay ? (
                          matchedQuickPay.record.status !== 'Active' ? (
                            <span>
                              Code found, but status is{' '}
                              <strong>{matchedQuickPay.record.status}</strong>.
                            </span>
                          ) : !matchedQuickPay.cardEligible ? (
                            <span>
                              Quick Pay is only supported on active{' '}
                              <strong>Visa</strong> and <strong>Mastercard</strong> cards.
                            </span>
                          ) : !matchedQuickPay.qPayEnabled ? (
                            <span>
                              Customer&apos;s {matchedQuickPay.card?.cardNetwork} ••••{' '}
                              {matchedQuickPay.card?.cardLast4} has <strong>Q Pay Disabled</strong>.
                            </span>
                          ) : qpCardTaxPreview.customerTotalEmr > matchedQuickPay.effectiveQPayCapEmr ? (
                            <span>
                              Exceeds Q Pay cap of{' '}
                              <strong>
                                {matchedQuickPay.effectiveQPayCapEmr.toLocaleString()} EMR
                              </strong>.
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
                              {matchedQuickPay.card?.cardLast4}
                            </span>
                          )
                        ) : (
                          <span>No Quick Pay code matched those digits.</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card Payment Tax Tick-Box */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div>
                        <span className="text-xs font-semibold text-slate-900">
                          Charge card payment tax
                        </span>
                        <p className="text-[11px] text-slate-500">
                          Visa {CARD_PAYMENT_TAX_PCT.Visa}% · Mastercard {CARD_PAYMENT_TAX_PCT.Mastercard}% · RuPay &amp; UPI 0% Free.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={chargeCardPaymentTax}
                        onChange={(e) => setChargeCardPaymentTax(e.target.checked)}
                        className="w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                      />
                    </label>
                    {matchedQuickPay?.card && parsedQpAmount > 0 && (
                      <p className="text-[11px] font-mono tabular-nums text-slate-700 pt-1.5 border-t border-slate-200/80">
                        {qpCardTaxPreview.isFreeNetwork ? (
                          <span className="text-emerald-700 font-semibold">
                            0% Card Tax · Customer pays {parsedQpAmount.toLocaleString()} EMR → Gov receives {emrToIon(parsedQpAmount, emrPerIon)} ION
                          </span>
                        ) : (
                          <>
                            Card Tax ({qpCardTaxPreview.taxRatePct}%):{' '}
                            <strong>{qpCardTaxPreview.cardTaxEmr.toLocaleString()} EMR</strong> · Customer pays{' '}
                            <strong>{qpCardTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong> · Gov receives{' '}
                            <strong className="text-blue-700">
                              {qpCardTaxPreview.merchantNetEmr.toLocaleString()} EMR
                            </strong>
                          </>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Order / Ticket Reference <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={qpNote}
                      onChange={(e) => setQpNote(e.target.value)}
                      placeholder="e.g. City Pass, Plot registration, Transit ticket..."
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      posBusy ||
                      !matchedQuickPay ||
                      matchedQuickPay.record.status !== 'Active' ||
                      !matchedQuickPay.qPayEnabled ||
                      parsedQpAmount <= 0 ||
                      qpCardTaxPreview.customerTotalEmr > matchedQuickPay.effectiveQPayCapEmr
                    }
                    className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Nfc className="w-4 h-4" />
                    <span>
                      {posBusy
                        ? 'Processing...'
                        : parsedQpAmount > 0
                          ? `Receive ${qpCardTaxPreview.customerTotalEmr.toLocaleString()} EMR → Government Treasury`
                          : 'Receive Quick Pay → Gov'}
                    </span>
                  </button>
                </form>
              )}

              {/* POS Mode 2: Charge Card */}
              {posMode === 'card' && (
                <form onSubmit={(e) => void handleAgentChargeCard(e)} className="space-y-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount to Collect for Gov (EMR)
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
                        className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-blue-700"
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
                        Customer Card Number (16 digits)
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
                        className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl"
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
                        className={`w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border rounded-xl ${
                          cardRequiresExp && !matchedCard?.expMatches
                            ? 'border-amber-400'
                            : 'border-slate-300'
                        }`}
                      />
                    </div>
                  </div>

                  {normalizeCardDigits(cardNumberInput).length >= 12 && (
                    <div
                      className={`rounded-xl p-3.5 text-xs border space-y-1 ${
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
                                      : `≥ ${cardAuthCheck.expThresholdPct}% of limit — Enter valid EXP (MM/YY).`
                                    : parsedCardAmount > 0
                                      ? `Below ${cardAuthCheck.expThresholdPct}% threshold — Ready without EXP/PIN.`
                                      : 'Enter amount to verify tier.'}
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
                          className="w-full min-h-[44px] px-3.5 py-2 text-center font-mono tracking-[0.2em] sm:tracking-[0.4em] bg-white border border-amber-300 rounded-xl"
                        />
                      ) : (
                        <p className="text-xs text-amber-900">
                          This card has no Card PIN configured in the customer&apos;s Bank App.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Card Payment Tax Tick-Box */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                      <div>
                        <span className="text-xs font-semibold text-slate-900">
                          Charge card payment tax
                        </span>
                        <p className="text-[11px] text-slate-500">
                          RuPay &amp; UPI: 0% Free · Visa: {CARD_PAYMENT_TAX_PCT.Visa}% · Mastercard: {CARD_PAYMENT_TAX_PCT.Mastercard}%.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={chargeCardPaymentTax}
                        onChange={(e) => setChargeCardPaymentTax(e.target.checked)}
                        className="w-4 h-4 accent-blue-700 cursor-pointer shrink-0"
                      />
                    </label>
                    {matchedCard && parsedCardAmount > 0 && (
                      <p className="text-[11px] font-mono tabular-nums text-slate-700 pt-1.5 border-t border-slate-200/80">
                        {posCardTaxPreview.isFreeNetwork ? (
                          <span className="text-emerald-700 font-semibold">
                            {matchedCard.card.cardNetwork} — 0% Card Tax · Customer pays {parsedCardAmount.toLocaleString()} EMR
                          </span>
                        ) : (
                          <>
                            Card Tax ({posCardTaxPreview.taxRatePct}%):{' '}
                            <strong>{posCardTaxPreview.cardTaxEmr.toLocaleString()} EMR</strong> · Customer pays{' '}
                            <strong>{posCardTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong> · Gov receives{' '}
                            <strong className="text-blue-700">
                              {posCardTaxPreview.merchantNetEmr.toLocaleString()} EMR
                            </strong>
                          </>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Order / Ticket Reference <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={cardNote}
                      onChange={(e) => setCardNote(e.target.value)}
                      placeholder="Ticket, Plot, or Permit reference..."
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      posBusy ||
                      !matchedCard ||
                      matchedCard.card.status !== 'Active' ||
                      parsedCardAmount <= 0 ||
                      cardExceedsFullLimit
                    }
                    className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>
                      {posBusy
                        ? 'Charging Card...'
                        : parsedCardAmount > 0
                          ? `Charge ${posCardTaxPreview.customerTotalEmr.toLocaleString()} EMR → Government Treasury`
                          : 'Charge Card → Gov'}
                    </span>
                  </button>
                </form>
              )}

              {/* POS Mode 3: Payment Number / Dynamic UPI Request */}
              {posMode === 'paynum' && (
                <form
                  onSubmit={(e) => void handleAgentCreatePaymentNumber(e)}
                  className="space-y-4"
                >
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Payment Request Amount (EMR → Government Treasury)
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
                        className="w-full min-h-[54px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                        EMR
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Note / Description for Citizen
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      value={pnNote}
                      onChange={(e) => setPnNote(e.target.value)}
                      placeholder="e.g. City Entry Ticket TR-..., Plot Permit, Passport..."
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Push Directly to Citizen UPI ID / CZ ID / MC Username{' '}
                      <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={80}
                      value={pnTargetUpi}
                      onChange={(e) => setPnTargetUpi(e.target.value)}
                      placeholder="citizen@civicpay, SteveMC, or CZ-..."
                      className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl"
                    />
                    {pnTargetUpi.trim().length >= 2 && (
                      <p className="text-[11px] font-mono text-slate-600">
                        {resolvedPnTarget
                          ? `Matched: ${resolvedPnTarget.citizen?.username || resolvedPnTarget.upiId} (${resolvedPnTarget.upiId})`
                          : 'Citizen will still be able to pay by typing the 8-digit Payment Number.'}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={posBusy || !(Number(pnAmount) > 0)}
                    className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Hash className="w-4 h-4" />
                    <span>
                      {posBusy
                        ? 'Creating Payment Number...'
                        : 'Generate Gov Payment Number'}
                    </span>
                  </button>
                </form>
              )}
            </div>

            {/* Active Government Payment Numbers List (5 cols) */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Gov Payment Numbers ({shopPaymentRequests.length})
                </h3>
                <span className="text-[11px] font-mono text-blue-700">
                  Credited to Gov Treasury
                </span>
              </div>
              {shopPaymentRequests.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No Government Payment Numbers generated at {activeShop.name} yet. Use &ldquo;Pay # Request&rdquo; to create one.
                </p>
              ) : (
                <div className="space-y-3 max-h-[560px] overflow-y-auto pr-1">
                  {shopPaymentRequests.slice(0, 8).map((pr) => (
                    <DynamicUpiQrCard
                      key={pr.id}
                      request={pr}
                      compact
                      onCopy={(val, label) => handleCopy(val, label)}
                      onCancel={
                        pr.status === 'Pending'
                          ? () => void handleCancelPaymentNumber(pr)
                          : undefined
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: CASH & 5% COMMISSION SETTLEMENTS + LEDGER                      */}
      {/* ===================================================================== */}
      {viewTab === 'settle' && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* 1. Net Settlement (Keep cash & deduct what you owe) */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Scale className="w-4 h-4 text-blue-700" />
                  <span>Net Settlement (Keep Cash &amp; Offset)</span>
                </div>
                <p className="text-xs text-slate-600">
                  {stats.netBalanceIon < 0 ? (
                    <>
                      Keep customer cash, deduct <strong>{stats.commissionDue} ION</strong> commission, and pay Gov only the remaining{' '}
                      <strong className="font-mono text-amber-800">
                        {Math.abs(stats.netBalanceIon)} ION ({ionToEmr(Math.abs(stats.netBalanceIon), emrPerIon)} EMR)
                      </strong>.
                    </>
                  ) : stats.netBalanceIon > 0 ? (
                    <>
                      Keep <strong>{stats.cashOwed} ION</strong> cash you hold toward your commission, and collect only{' '}
                      <strong className="font-mono text-emerald-800">
                        {stats.netBalanceIon} ION ({ionToEmr(stats.netBalanceIon, emrPerIon)} EMR)
                      </strong> from Gov.
                    </>
                  ) : (
                    <>Cash owed and commission match ({stats.cashOwed} ION). Offset both cleanly.</>
                  )}
                </p>
              </div>

              <div className="space-y-2 pt-2">
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Optional branch / settlement note..."
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                />
                {stats.netBalanceIon === 0 ? (
                  <button
                    type="button"
                    disabled={busySettle || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                    onClick={() =>
                      void runSettlement({
                        mode: 'NetOffset',
                        cashIon: stats.cashOwed,
                        commissionIon: stats.commissionDue,
                        cashChannel: 'Offset',
                        commissionChannel: 'Offset',
                        useBank: false,
                      })
                    }
                    className="w-full py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    Zero Out Even Offset
                  </button>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busySettle || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                      onClick={() =>
                        void runSettlement({
                          mode: 'NetOffset',
                          cashIon: stats.cashOwed,
                          commissionIon: stats.commissionDue,
                          cashChannel: stats.netBalanceIon < 0 ? 'BankCash' : 'Offset',
                          commissionChannel: stats.netBalanceIon > 0 ? 'BankCash' : 'Offset',
                          useBank: false,
                        })
                      }
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Bank Cash Counter</span>
                    </button>
                    <button
                      type="button"
                      disabled={busySettle || !activeBank || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                      onClick={() =>
                        void runSettlement({
                          mode: 'NetOffset',
                          cashIon: stats.cashOwed,
                          commissionIon: stats.commissionDue,
                          cashChannel: stats.netBalanceIon < 0 ? 'OnlineBank' : 'Offset',
                          commissionChannel: stats.netBalanceIon > 0 ? 'OnlineBank' : 'Offset',
                          useBank: true,
                        })
                      }
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer"
                    >
                      <Landmark className="w-3.5 h-3.5" />
                      <span>Online Bank</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 2. Give Cash Owed to Gov */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ArrowUpRight className="w-4 h-4 text-amber-700" />
                  <span>Remit Cash Owed to Gov</span>
                </div>
                <p className="text-xs text-slate-600">
                  Hand in cash collected at the Bank Counter, or remit Online from your Civic Bank account without visiting a branch.
                </p>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Amount to Remit (Max {stats.cashOwed} ION)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, stats.cashOwed)}
                    value={remitIonInput}
                    onChange={(e) => setRemitIonInput(e.target.value)}
                    placeholder={String(stats.cashOwed)}
                    disabled={stats.cashOwed === 0}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  disabled={busySettle || stats.cashOwed === 0}
                  onClick={() =>
                    void runSettlement({
                      mode: 'CashRemit',
                      cashIon: remitAmountIon,
                      commissionIon: 0,
                      cashChannel: 'BankCash',
                      commissionChannel: 'Offset',
                      useBank: false,
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  <Banknote className="w-3.5 h-3.5" />
                  <span>Cash at Bank</span>
                </button>
                <button
                  type="button"
                  disabled={busySettle || stats.cashOwed === 0 || !activeBank}
                  onClick={() =>
                    void runSettlement({
                      mode: 'CashRemit',
                      cashIon: remitAmountIon,
                      commissionIon: 0,
                      cashChannel: 'OnlineBank',
                      commissionChannel: 'Offset',
                      useBank: true,
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-40 cursor-pointer"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Pay Online</span>
                </button>
              </div>
            </div>

            {/* 3. Collect 5% Commission */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ArrowDownLeft className="w-4 h-4 text-emerald-700" />
                  <span>Collect 5% Commission from Gov</span>
                </div>
                <p className="text-xs text-slate-600">
                  Receive your 5% earnings in cash at a Bank branch OR deposit directly into your Civic Bank account online.
                </p>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Commission to Collect (Max {stats.commissionDue} ION)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, stats.commissionDue)}
                    value={collectIonInput}
                    onChange={(e) => setCollectIonInput(e.target.value)}
                    placeholder={String(stats.commissionDue)}
                    disabled={stats.commissionDue === 0}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busySettle || stats.commissionDue === 0}
                    onClick={() =>
                      void runSettlement({
                        mode: 'CommissionCollect',
                        cashIon: 0,
                        commissionIon: collectAmountIon,
                        cashChannel: 'Offset',
                        commissionChannel: 'BankCash',
                        useBank: false,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
                  >
                    <Banknote className="w-3.5 h-3.5" />
                    <span>Cash at Bank</span>
                  </button>
                  <button
                    type="button"
                    disabled={busySettle || stats.commissionDue === 0 || !activeBank}
                    onClick={() =>
                      void runSettlement({
                        mode: 'CommissionCollect',
                        cashIon: 0,
                        commissionIon: collectAmountIon,
                        cashChannel: 'Offset',
                        commissionChannel: 'OnlineBank',
                        useBank: true,
                      })
                    }
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>Receive Online</span>
                  </button>
                </div>

                {activeBank && stats.cashOwed > 0 && stats.commissionDue > 0 && (
                  <button
                    type="button"
                    disabled={busySettle}
                    onClick={() =>
                      void runSettlement({
                        mode: 'DualOnline',
                        cashIon: stats.cashOwed,
                        commissionIon: stats.commissionDue,
                        cashChannel: 'OnlineBank',
                        commissionChannel: 'OnlineBank',
                        useBank: true,
                      })
                    }
                    className="w-full py-1.5 px-2.5 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-40 cursor-pointer"
                  >
                    Pay Cash &amp; Receive 5% Commission Both Online ({activeBank.docId})
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Approved Shop Sales Breakdown (Cash vs Online) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Recent Approved Agent Orders (Cash vs Online)
                </h3>
              </div>
              <span className="text-xs font-mono text-slate-500">{shopApprovals.length} recent</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-4">Doc ID</th>
                    <th className="py-2 px-4">Order Summary</th>
                    <th className="py-2 px-4">Payment Channel</th>
                    <th className="py-2 px-4 text-right">Sale Amount</th>
                    <th className="py-2 px-4 text-right">5% Commission</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shopApprovals.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 px-4 text-center text-slate-400">
                        No approved Agent orders logged for this shop yet.
                      </td>
                    </tr>
                  ) : (
                    shopApprovals.map((a) => {
                      const isOnline = a.paymentMethod === 'Online' || a.paidViaOnline;
                      const commIon =
                        a.amountIon > 0
                          ? Math.max(1, Math.round(a.amountIon * (activeShop.commissionRate ?? 0.05)))
                          : 0;
                      return (
                        <tr key={a.id}>
                          <td className="py-2 px-4 font-mono font-semibold text-slate-900">
                            {a.targetDocId}
                          </td>
                          <td className="py-2 px-4 text-slate-700">{a.summary}</td>
                          <td className="py-2 px-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                                isOnline
                                  ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {isOnline ? 'Online → Gov Direct' : 'Cash Collected (Agent Owes)'}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums">
                            {a.amountIon} ION
                          </td>
                          <td className="py-2 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                            +{commIon} ION
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Settlement Ledger History */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Settlement Ledger History ({(activeShop.settlementHistory || []).length})
                </h3>
              </div>
            </div>
            <FindBar
              value={historyFind}
              onChange={setHistoryFind}
              placeholder="Search settlements by STL ID, mode, Bank ID, or note..."
              matchCount={filteredHistory.length}
              totalCount={(activeShop.settlementHistory || []).length}
              compact
            />
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {filteredHistory.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">
                  No settlements recorded yet.
                </p>
              ) : (
                filteredHistory.map((l) => (
                  <div
                    key={l.id}
                    className="border border-slate-200 rounded-lg p-3 text-xs flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 font-mono">
                        <span className="font-bold text-blue-700">{l.txId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{l.timestamp}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">{l.mode}</span>
                        {l.bankDocId && (
                          <span className="text-emerald-700">({l.bankDocId})</span>
                        )}
                      </div>
                      <p className="text-slate-700">{l.note}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        Cash Settled: {l.cashSettledIon} ION ({l.cashChannel}) · Commission Settled: {l.commissionSettledIon} ION ({l.commissionChannel}) · Actor {l.actorMark}
                      </p>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <span
                        className={`font-bold ${
                          l.netDirection === 'GovToAgent'
                            ? 'text-emerald-700'
                            : l.netDirection === 'AgentToGov'
                            ? 'text-amber-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {l.netDirection === 'GovToAgent'
                          ? `+${l.netAmountIon} ION to Agent`
                          : l.netDirection === 'AgentToGov'
                          ? `-${l.netAmountIon} ION to Gov`
                          : 'Even Offset'}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
