import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  CreditCard,
  Hash,
  Landmark,
  Nfc,
  Receipt,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BankTransaction, BillLineItem, Citizen, FinanceRecord, TransactionBill } from '../types/civic';
import {
  calculateCurrencyExchange,
  convertPriceEmrToIon,
  CurrencyExchangeDir,
  CurrencyExchangeMode,
  emrToIon,
  EXCHANGE_FEE_TIERS,
  formatDecimalIonBreakdown,
  formatMat,
  formatPriceValue,
  generateAvailablePaymentNumber,
  generateBankTxId,
  generateDocId,
  ionToEmr,
  roundEmrPrice,
  roundIonTenths,
} from '../lib/currency';
import { verifySecret } from '../lib/security';
import { isCitizenOtpMode } from '../lib/otpPin';
import { getBankAccountLimits, getCardLimits } from '../lib/bankLimits';
import {
  calculateMonthlyCreditCardInterest,
  evaluateTransactionDisputePolicy,
} from '../lib/bankEconomics';
import {
  executeFlexibleDebit,
  FlexibleChargeSelection,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  resolveCitizenDefaultBank,
  sortApprovalsByPriority,
  validateFlexiblePaymentPlan,
} from '../lib/flexiblePayment';
import { awardRewardPointsForSpend } from '../lib/cardRewards';
import { FindBar } from './FindBar';
import { PinPromptModal } from './PinPromptModal';
import { QuickPayCustomerPanel } from './QuickPayCustomerPanel';
import { DynamicUpiQrCard, formatPaymentNumberDisplay } from './DynamicUpiQrCard';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';
import { TransactionRefundControl } from './TransactionRefundControl';
import { BillReceiptModal } from './BillReceiptModal';
import { CollapsibleBillItemsEditor } from './BillItemsEditor';
import {
  buildSyntheticBillFromTx,
  createTransactionBill,
  isBuySellTransaction,
} from '../lib/billReceipts';
import { sendPlayerTxMessage } from '../lib/messages';

type PayMode = 'send' | 'paynum' | 'quickpay' | 'bills' | 'self' | 'exchange';

interface PaymentReceipt {
  txId: string;
  title: string;
  amountLabel: string;
  fromLabel: string;
  toLabel: string;
  methodLabel: string;
  timestamp: string;
  note?: string;
}

interface PendingPinRequest {
  title: string;
  subtitle: string;
  pinLabel: string;
  expectedHash?: string;
  onApproved: () => Promise<void>;
}

const QUICK_EMR_AMOUNTS = [10, 25, 50, 100, 500];

export function BankPayView({
  citizen,
  viewScope = 'all',
}: {
  citizen: Citizen;
  viewScope?: 'all' | 'pay' | 'bills';
}) {
  const {
    registry,
    citizens,
    shops,
    bankAccounts,
    bankCards,
    merchants,
    paymentRequests,
    bills,
    approvals,
    taxBills,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;

  const [activeBillModal, setActiveBillModal] = useState<TransactionBill | null>(null);

  const myBanks = useMemo(
    () => bankAccounts.filter((b) => b.citizenDocId === citizen.docId),
    [bankAccounts, citizen.docId]
  );

  const myCards = useMemo(
    () => bankCards.filter((c) => c.citizenDocId === citizen.docId),
    [bankCards, citizen.docId]
  );

  const myRupayCreditCards = useMemo(
    () =>
      myCards.filter(
        (c) =>
          c.cardType === 'Credit' &&
          c.cardNetwork === 'RuPay' &&
          c.status === 'Active' &&
          c.upiCreditEnabled !== false
      ),
    [myCards]
  );

  const myCreditCardsWithDue = useMemo(
    () =>
      myCards.filter(
        (c) =>
          c.cardType === 'Credit' &&
          calculateMonthlyCreditCardInterest(c).totalDueEmr > 0
      ),
    [myCards]
  );

  const myUnpaidTaxes = useMemo(
    () =>
      taxBills.filter(
        (t) => t.citizenDocId === citizen.docId && t.status !== 'Paid'
      ),
    [taxBills, citizen.docId]
  );

  const [mode, setMode] = useState<PayMode>(
    viewScope === 'bills' ? 'bills' : 'send'
  );
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [pinRequest, setPinRequest] = useState<PendingPinRequest | null>(null);

  // Independent per-tab Payment Source defaults (Send, Pay #, Bills)
  const isValidSourceKey = (key: string | undefined | null): key is string => {
    if (!key) return false;
    if (key.startsWith('bank:')) {
      return myBanks.some((b) => b.id === key.slice(5));
    }
    if (key.startsWith('card:')) {
      return myRupayCreditCards.some((c) => c.id === key.slice(5));
    }
    return false;
  };

  const fallbackSendSourceKey = myBanks[0]
    ? `bank:${myBanks[0].id}`
    : myRupayCreditCards[0]
      ? `card:${myRupayCreditCards[0].id}`
      : '';
  const defaultBankForNonSend = resolveCitizenDefaultBank(myBanks, citizen);
  const fallbackPayNumSourceKey = defaultBankForNonSend
    ? `bank:${defaultBankForNonSend.id}`
    : myRupayCreditCards[0]
      ? `card:${myRupayCreditCards[0].id}`
      : '';

  const [sendSourceKey, setSendSourceKey] = useState<string>(
    citizen.defaultSendSourceKey || fallbackSendSourceKey
  );
  const [payNumSourceKey, setPayNumSourceKey] = useState<string>(
    citizen.defaultPayNumSourceKey || fallbackPayNumSourceKey
  );
  const [savingDefaultKey, setSavingDefaultKey] = useState<string>('');

  // Keep local selections in sync when saved per-tab defaults change externally
  useEffect(() => {
    if (isValidSourceKey(citizen.defaultSendSourceKey)) {
      setSendSourceKey(citizen.defaultSendSourceKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citizen.defaultSendSourceKey, myBanks.length, myRupayCreditCards.length]);

  useEffect(() => {
    if (isValidSourceKey(citizen.defaultPayNumSourceKey)) {
      setPayNumSourceKey(citizen.defaultPayNumSourceKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [citizen.defaultPayNumSourceKey, myBanks.length, myRupayCreditCards.length]);

  const [recipientQuery, setRecipientQuery] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendCurrency, setSendCurrency] = useState<'EMR' | 'MAT'>('EMR');
  const [sendNote, setSendNote] = useState('');
  const [sendItems, setSendItems] = useState<BillLineItem[]>([]);

  // Payment Number & Dynamic UPI Request State
  const [pnLookupQuery, setPnLookupQuery] = useState('');
  const [pnCreateAmount, setPnCreateAmount] = useState('');
  const [pnCreateNote, setPnCreateNote] = useState('');
  const [pnCreateReceiveBankId, setPnCreateReceiveBankId] = useState(myBanks[0]?.id || '');
  const [pnCreateTargetUpi, setPnCreateTargetUpi] = useState('');
  const [pnCreateItems, setPnCreateItems] = useState<BillLineItem[]>([]);
  const [pnPayerItems, setPnPayerItems] = useState<BillLineItem[]>([]);

  const handleSendItemsChange = (next: BillLineItem[]) => {
    setSendItems(next);
    if (next.length > 0) {
      const sumEmr = roundEmrPrice(next.reduce((s, it) => s + it.totalEmr, 0));
      if (sumEmr > 0) {
        if (sendCurrency === 'MAT') {
          setSendAmount(String(Math.max(0.1, roundIonTenths(convertPriceEmrToIon(sumEmr, emrPerIon)))));
        } else {
          setSendAmount(String(sumEmr));
        }
      }
    }
  };

  const handlePnCreateItemsChange = (next: BillLineItem[]) => {
    setPnCreateItems(next);
    if (next.length > 0) {
      const sumEmr = roundEmrPrice(next.reduce((s, it) => s + it.totalEmr, 0));
      if (sumEmr > 0) setPnCreateAmount(String(sumEmr));
    }
  };

  // Bills state (uses Bills tab's own default bank/currency when set, otherwise global Default Bank)
  const [billPayBankId, setBillPayBankId] = useState<string>(
    citizen.defaultBillsBankAccountId || ''
  );
  const [billFlexSelection, setBillFlexSelection] = useState<FlexibleChargeSelection>({
    mode: 'own_bank',
    bankId:
      citizen.defaultBillsBankAccountId ||
      resolveCitizenDefaultBank(myBanks, citizen)?.id ||
      undefined,
  });
  useEffect(() => {
    const preferredBillsBankId =
      myBanks.find((b) => b.id === citizen.defaultBillsBankAccountId)?.id ||
      resolveCitizenDefaultBank(myBanks, citizen)?.id;
    if (preferredBillsBankId) {
      setBillPayBankId((prev) => prev || preferredBillsBankId);
      setBillFlexSelection((prev) => ({
        ...prev,
        bankId:
          citizen.defaultBillsBankAccountId &&
          myBanks.some((b) => b.id === citizen.defaultBillsBankAccountId)
            ? citizen.defaultBillsBankAccountId
            : prev.bankId || preferredBillsBankId,
      }));
    }
  }, [citizen.defaultBillsBankAccountId, myBanks, citizen]);

  const [cardPayAmounts, setCardPayAmounts] = useState<Record<string, string>>({});
  const [taxPayCurrency, setTaxPayCurrency] = useState<Record<string, 'EMR' | 'MAT'>>({});

  // Priority Approval Queue Boost state
  const [boostDocQuery, setBoostDocQuery] = useState('');
  const [boostTier, setBoostTier] = useState<PriorityTierChoice>('Express');
  const [boostCustomIon, setBoostCustomIon] = useState('100');

  // Self Transfer state
  const [selfFromId, setSelfFromId] = useState<string>(myBanks[0]?.id || '');
  const [selfToId, setSelfToId] = useState<string>(myBanks[1]?.id || '');
  const [selfAmount, setSelfAmount] = useState('');
  const [selfCurrency, setSelfCurrency] = useState<'EMR' | 'MAT'>('EMR');
  const [selfNote, setSelfNote] = useState('');

  // Self Currency Exchange state (tiered fees + exact-target gross-up)
  const [exBankId, setExBankId] = useState<string>(myBanks[0]?.id || '');
  const [exDir, setExDir] = useState<CurrencyExchangeDir>('MAT_TO_EMR');
  const [exMode, setExMode] = useState<CurrencyExchangeMode>('spend');
  const [exAmount, setExAmount] = useState('');
  const [exNote, setExNote] = useState('');

  // Recent payments search
  const [historySearch, setHistorySearch] = useState('');

  // Ensure selected IDs stay valid if accounts load or change
  const effectiveSendSourceKey = useMemo(() => {
    if (isValidSourceKey(sendSourceKey)) return sendSourceKey;
    if (isValidSourceKey(citizen.defaultSendSourceKey)) return citizen.defaultSendSourceKey;
    return fallbackSendSourceKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sendSourceKey, citizen.defaultSendSourceKey, fallbackSendSourceKey, myBanks, myRupayCreditCards]);

  const effectivePayNumSourceKey = useMemo(() => {
    if (isValidSourceKey(payNumSourceKey)) return payNumSourceKey;
    if (isValidSourceKey(citizen.defaultPayNumSourceKey)) return citizen.defaultPayNumSourceKey;
    return fallbackPayNumSourceKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payNumSourceKey, citizen.defaultPayNumSourceKey, fallbackPayNumSourceKey, myBanks, myRupayCreditCards]);

  const resolveBankFromSourceKey = (key: string): FinanceRecord | null => {
    if (!key.startsWith('bank:')) return null;
    return myBanks.find((b) => b.id === key.slice(5)) || null;
  };

  const resolveCardFromSourceKey = (key: string): FinanceRecord | null => {
    if (!key.startsWith('card:')) return null;
    return myRupayCreditCards.find((c) => c.id === key.slice(5)) || null;
  };

  const handleSaveTabDefault = async (
    tabKey: string,
    patch: {
      defaultSendSourceKey?: string | null;
      defaultPayNumSourceKey?: string | null;
      defaultBillsBankAccountId?: string | null;
      defaultBillsTaxCurrency?: 'EMR' | 'MAT';
    },
    successMsg: string
  ) => {
    if (savingDefaultKey) return;
    setSavingDefaultKey(tabKey);
    try {
      await upsertDoc('citizens', citizen.id, patch, false);
      notify(successMsg, 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Could not save tab default.',
        'error'
      );
    } finally {
      setSavingDefaultKey('');
    }
  };

  const effectiveBillBank = useMemo(
    () =>
      myBanks.find((b) => b.id === billPayBankId) ||
      myBanks.find((b) => b.id === citizen.defaultBillsBankAccountId) ||
      resolveCitizenDefaultBank(myBanks, citizen) ||
      null,
    [myBanks, billPayBankId, citizen]
  );

  const effectiveSelfFrom = useMemo(
    () => myBanks.find((b) => b.id === selfFromId) || myBanks[0] || null,
    [myBanks, selfFromId]
  );

  const effectiveSelfTo = useMemo(() => {
    const others = myBanks.filter((b) => b.id !== effectiveSelfFrom?.id);
    return others.find((b) => b.id === selfToId) || others[0] || null;
  }, [myBanks, effectiveSelfFrom, selfToId]);

  // Recipient lookup (by UPI ID, Merchant ID, MC username, or CZ ID)
  const resolvedRecipient = useMemo(() => {
    const raw = recipientQuery.trim().toLowerCase();
    if (!raw) return null;

    let targetBank: FinanceRecord | undefined;
    let directMerchant: FinanceRecord | undefined;
    let matchedVia = '';

    if (raw.includes('@')) {
      targetBank = bankAccounts.find((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === raw)
      );
      directMerchant = merchants.find(
        (m) => (m.businessUpiId || '').toLowerCase() === raw
      );
      if (!targetBank && directMerchant) {
        targetBank = bankAccounts.find(
          (b) =>
            b.id === directMerchant!.bankAccountId ||
            b.docId === directMerchant!.bankDocId
        );
      }
      if (targetBank) matchedVia = `UPI ID ${raw}`;
    } else {
      directMerchant = merchants.find((m) => m.docId.toLowerCase() === raw);
      if (directMerchant) {
        targetBank = bankAccounts.find(
          (b) =>
            b.id === directMerchant!.bankAccountId ||
            b.docId === directMerchant!.bankDocId
        );
        if (targetBank) matchedVia = `Merchant ${directMerchant.docId}`;
      }
      if (!targetBank) {
        const directBank = bankAccounts.find((b) => b.docId.toLowerCase() === raw);
        if (directBank) {
          targetBank = directBank;
          matchedVia = `Account ${directBank.docId}`;
        }
      }
      if (!targetBank) {
        const targetCz = citizens.find(
          (c) =>
            c.username.toLowerCase() === raw ||
            c.docId.toLowerCase() === raw
        );
        if (targetCz) {
          const targetBanks = bankAccounts.filter(
            (b) => b.citizenDocId === targetCz.docId
          );
          targetBank =
            targetBanks.find((b) => b.isDefaultUsernameReceive) || targetBanks[0];
          if (targetBank) {
            matchedVia = `Username @${targetCz.username}`;
          }
        }
      }
    }

    if (!targetBank) return null;
    const owner = citizens.find((c) => c.docId === targetBank?.citizenDocId);
    const linkedMerchant =
      directMerchant ||
      merchants.find(
        (m) =>
          m.bankAccountId === targetBank!.id ||
          m.bankDocId === targetBank!.docId ||
          (targetBank!.upiIds || []).some(
            (u) => u.toLowerCase() === (m.businessUpiId || '').toLowerCase()
          ) ||
          (targetBank!.accountType === 'Business' &&
            m.citizenDocId === targetBank!.citizenDocId)
      );
    const isBusiness =
      targetBank.accountType === 'Business' || Boolean(linkedMerchant);
    const businessName =
      linkedMerchant?.businessName ||
      (targetBank.accountType === 'Business'
        ? targetBank.accountLabel || 'Business Account'
        : undefined);
    return {
      bank: targetBank,
      owner,
      merchant: linkedMerchant,
      isBusiness,
      businessName,
      matchedVia,
    };
  }, [recipientQuery, bankAccounts, citizens, merchants]);

  // Aggregate payment transactions across citizen's accounts
  const paymentHistory = useMemo(() => {
    const paymentTypes = new Set<BankTransaction['type']>([
      'UPIPayment',
      'CreditCardUPI',
      'CreditCardBill',
      'CreditCardSpend',
      'MerchantSale',
      'QuickPay',
      'PaymentRequest',
      'PriorityFee',
      'TaxPayment',
      'Transfer',
      'Refund',
      'InterestPayout',
      'CreditInterest',
    ]);
    const list: (BankTransaction & {
      accountDocId: string;
      accountLabel: string;
    })[] = [];

    for (const bank of myBanks) {
      for (const tx of bank.transactions || []) {
        if (paymentTypes.has(tx.type)) {
          list.push({
            ...tx,
            accountDocId: bank.docId,
            accountLabel: bank.accountLabel || bank.accountType || 'Savings',
          });
        }
      }
    }

    list.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    return list;
  }, [myBanks]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return paymentHistory.slice(0, 20);
    return paymentHistory
      .filter((tx) =>
        [
          tx.txId || '',
          tx.type,
          tx.counterparty || '',
          tx.upiId || '',
          tx.note || '',
          tx.accountDocId,
          String(tx.amountEmr ?? ''),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 30);
  }, [paymentHistory, historySearch]);

  // Recent payees derived from past outgoing UPI / RuPay Credit UPI payments
  const recentPayees = useMemo(() => {
    const seen = new Set<string>();
    const results: { label: string; handle: string; sub: string }[] = [];

    for (const tx of paymentHistory) {
      if (
        (tx.type === 'UPIPayment' || tx.type === 'CreditCardUPI') &&
        (tx.amountEmr ?? 0) < 0
      ) {
        const handle = (tx.upiId || tx.counterparty || '').trim();
        if (!handle || handle.toLowerCase() === citizen.username.toLowerCase()) {
          continue;
        }
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          label: tx.counterparty || handle,
          handle,
          sub: tx.upiId && tx.counterparty && tx.upiId !== tx.counterparty ? tx.upiId : tx.type === 'CreditCardUPI' ? 'RuPay UPI' : 'UPI',
        });
        if (results.length >= 6) break;
      }
    }

    // Supplement with registered merchants & other citizens with bank accounts
    for (const m of merchants) {
      if (results.length >= 6) break;
      const handle = m.businessUpiId || m.docId;
      if (!handle) continue;
      const key = handle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        label: `${m.businessName || m.docId} (Business)`,
        handle,
        sub: m.businessCategory || 'Merchant',
      });
    }

    if (results.length < 4) {
      for (const other of citizens) {
        if (other.docId === citizen.docId) continue;
        const otherBank = bankAccounts.find((b) => b.citizenDocId === other.docId);
        if (!otherBank) continue;
        const handle = otherBank.upiIds?.[0] || other.username;
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          label: other.username,
          handle,
          sub: otherBank.upiIds?.[0] ? otherBank.upiIds[0] : other.docId,
        });
        if (results.length >= 6) break;
      }
    }

    return results;
  }, [paymentHistory, citizens, bankAccounts, merchants, citizen.docId, citizen.username]);

  const myUpiSet = useMemo(
    () =>
      new Set(
        myBanks.flatMap((b) => (b.upiIds || []).map((u) => u.toLowerCase()))
      ),
    [myBanks]
  );

  const incomingPayRequests = useMemo(
    () =>
      paymentRequests.filter(
        (r) =>
          r.status === 'Pending' &&
          (r.requestedFromCitizenDocId === citizen.docId ||
            (r.requestedFromUpiId &&
              myUpiSet.has(r.requestedFromUpiId.toLowerCase())))
      ),
    [paymentRequests, citizen.docId, myUpiSet]
  );

  const myCreatedPayRequests = useMemo(
    () =>
      paymentRequests.filter(
        (r) =>
          r.citizenDocId === citizen.docId ||
          myBanks.some((b) => b.id === r.bankAccountId)
      ),
    [paymentRequests, citizen.docId, myBanks]
  );

  const matchedPayRequest = useMemo(() => {
    const raw = pnLookupQuery.trim().toLowerCase();
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    return (
      paymentRequests.find(
        (r) =>
          r.docId.toLowerCase() === raw ||
          (digits.length >= 6 &&
            (r.paymentNumber || '').replace(/\D/g, '') === digits)
      ) || null
    );
  }, [pnLookupQuery, paymentRequests]);

  const effectiveReceiveBank = useMemo(
    () => myBanks.find((b) => b.id === pnCreateReceiveBankId) || myBanks[0] || null,
    [myBanks, pnCreateReceiveBankId]
  );

  const resolvedCreateTarget = useMemo(() => {
    const raw = pnCreateTargetUpi.trim().toLowerCase();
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
  }, [pnCreateTargetUpi, bankAccounts, citizens]);

  const sortedPendingApprovals = useMemo(
    () => sortApprovalsByPriority(approvals.filter((a) => a.status === 'Pending')),
    [approvals]
  );

  const myPendingApprovals = useMemo(
    () => sortedPendingApprovals.filter((a) => a.citizenDocId === citizen.docId),
    [sortedPendingApprovals, citizen.docId]
  );

  const targetBoostApproval = useMemo(() => {
    const q = boostDocQuery.trim().toLowerCase();
    if (q) {
      return (
        sortedPendingApprovals.find(
          (a) =>
            a.targetDocId.toLowerCase() === q ||
            a.id.toLowerCase() === q ||
            `apr-${a.targetDocId}`.toLowerCase() === q
        ) || null
      );
    }
    return myPendingApprovals[0] || null;
  }, [boostDocQuery, sortedPendingApprovals, myPendingApprovals]);

  const totalEmr = myBanks.reduce((sum, b) => sum + (b.emeraldBalance ?? 0), 0);
  const totalMatIon = roundIonTenths(
    myBanks.reduce((sum, b) => sum + (b.matVaultIon ?? 0), 0)
  );
  const effectiveExBank = useMemo(
    () => myBanks.find((b) => b.id === exBankId) || myBanks[0] || null,
    [myBanks, exBankId]
  );
  const exQuote = useMemo(
    () =>
      calculateCurrencyExchange({
        dir: exDir,
        mode: exMode,
        amount: Number(exAmount) || 0,
        emrPerIon,
      }),
    [exDir, exMode, exAmount, emrPerIon]
  );
  const totalCreditDue = myCreditCardsWithDue.reduce(
    (sum, c) => sum + calculateMonthlyCreditCardInterest(c).totalDueEmr,
    0
  );
  const totalUnpaidTaxEmr = myUnpaidTaxes.reduce(
    (sum, t) => sum + ionToEmr(t.amountIon ?? 0, emrPerIon),
    0
  );
  const totalBillsCount = myCreditCardsWithDue.length + myUnpaidTaxes.length;

  const maybeEmitBigPaymentAlert = async (
    targetBank: FinanceRecord,
    amountEmr: number,
    title: string,
    message: string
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
        citizenDocId: (targetBank.citizenDocId || citizen.docId).slice(0, 40),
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
        madeByMark: `CZ:${citizen.username}`.slice(0, 80),
      },
      true
    );
  };

  const requestAuthOrRun = (
    expectedHash: string | undefined,
    title: string,
    subtitle: string,
    pinLabel: string,
    action: () => Promise<void>
  ) => {
    if (expectedHash || isCitizenOtpMode(citizen)) {
      setPinRequest({
        title,
        subtitle,
        pinLabel,
        expectedHash,
        onApproved: action,
      });
    } else {
      void action();
    }
  };

  const handleCopy = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    notify(`${label} copied: ${value}`, 'success');
  };

  // Helper: Validate Own Bank Account or RuPay Credit UPI Source (per-tab)
  const validateCitizenUpiSource = (
    amt: number,
    tab: 'send' | 'paynum',
    currency: 'EMR' | 'MAT' = 'EMR'
  ) => {
    const key = tab === 'paynum' ? effectivePayNumSourceKey : effectiveSendSourceKey;
    const selectedSourceCard = resolveCardFromSourceKey(key);
    const selectedSourceBank = resolveBankFromSourceKey(key);

    if (currency === 'MAT') {
      if (selectedSourceCard) {
        return {
          ok: false as const,
          error: 'MAT (ION) transfers are bank-to-bank only. Select a bank account instead of a card.',
        };
      }
      if (!selectedSourceBank || (selectedSourceBank.status || 'Active') !== 'Active') {
        return { ok: false as const, error: 'Select an active Civic Bank account to send MAT.' };
      }
      const eqEmr = ionToEmr(amt, emrPerIon);
      const limits = getBankAccountLimits(selectedSourceBank);
      if (eqEmr > limits.upiPayLimitEmr) {
        return {
          ok: false as const,
          error: `Exceeds ${selectedSourceBank.docId} UPI Pay Limit (~${eqEmr.toLocaleString()} EMR vs ${limits.upiPayLimitEmr.toLocaleString()} EMR).`,
        };
      }
      if ((selectedSourceBank.matVaultIon ?? 0) < amt) {
        return {
          ok: false as const,
          error: `Insufficient MAT in ${selectedSourceBank.docId} (${(selectedSourceBank.matVaultIon ?? 0).toFixed(1)} ION available).`,
        };
      }
      const expectedPinHash = selectedSourceBank.upiPinSet
        ? selectedSourceBank.upiPinHash
        : undefined;
      return {
        ok: true as const,
        kind: 'bank' as const,
        bank: selectedSourceBank,
        expectedPinHash,
        fromLabel: `${selectedSourceBank.docId} · ${selectedSourceBank.accountLabel || selectedSourceBank.accountType || 'Savings'}`,
        methodLabel: `Bank MAT UPI (${selectedSourceBank.docId})`,
        senderHandle: selectedSourceBank.upiIds?.[0] || citizen.username,
      };
    }

    if (selectedSourceCard) {
      if (selectedSourceCard.status !== 'Active') {
        return { ok: false as const, error: `Card ${selectedSourceCard.docId} is not Active.` };
      }
      const limits = getCardLimits(selectedSourceCard);
      if (amt > limits.transactionLimitEmr) {
        return {
          ok: false as const,
          error: `Exceeds RuPay Card Transaction Limit (${limits.transactionLimitEmr.toLocaleString()} EMR).`,
        };
      }
      if (amt > limits.upiPayLimitEmr) {
        return {
          ok: false as const,
          error: `Exceeds RuPay UPI Pay Limit (${limits.upiPayLimitEmr.toLocaleString()} EMR).`,
        };
      }
      const availCredit = Math.max(
        0,
        (selectedSourceCard.creditLimitEmr ?? limits.bankSpendingLimitEmr) -
          (selectedSourceCard.creditUsedEmr ?? 0)
      );
      if (amt > availCredit) {
        return {
          ok: false as const,
          error: `Insufficient RuPay Credit limit (${availCredit.toLocaleString()} EMR available).`,
        };
      }
      const linkedBank =
        myBanks.find(
          (b) =>
            b.id === selectedSourceCard.bankAccountId ||
            b.docId === selectedSourceCard.bankDocId
        ) || null;
      const expectedPinHash = selectedSourceCard.upiPinSet
        ? selectedSourceCard.upiPinHash
        : selectedSourceCard.cardPinSet
          ? selectedSourceCard.cardPinHash
          : linkedBank?.upiPinSet
            ? linkedBank.upiPinHash
            : undefined;
      return {
        ok: true as const,
        kind: 'rupay' as const,
        card: selectedSourceCard,
        linkedBank,
        expectedPinHash,
        fromLabel: `RuPay Credit •••• ${selectedSourceCard.cardLast4}`,
        methodLabel: `RuPay Credit UPI (${selectedSourceCard.docId})`,
        senderHandle: `RuPay •••• ${selectedSourceCard.cardLast4}`,
      };
    }

    if (!selectedSourceBank || (selectedSourceBank.status || 'Active') !== 'Active') {
      return { ok: false as const, error: 'Select an active Civic Bank account.' };
    }
    const limits = getBankAccountLimits(selectedSourceBank);
    if (amt > limits.upiPayLimitEmr) {
      return {
        ok: false as const,
        error: `Exceeds ${selectedSourceBank.docId} UPI Pay Limit (${limits.upiPayLimitEmr.toLocaleString()} EMR).`,
      };
    }
    if ((selectedSourceBank.emeraldBalance ?? 0) < amt) {
      return {
        ok: false as const,
        error: `Insufficient EMR in ${selectedSourceBank.docId} (${(selectedSourceBank.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
      };
    }
    const expectedPinHash = selectedSourceBank.upiPinSet
      ? selectedSourceBank.upiPinHash
      : undefined;
    return {
      ok: true as const,
      kind: 'bank' as const,
      bank: selectedSourceBank,
      expectedPinHash,
      fromLabel: `${selectedSourceBank.docId} · ${selectedSourceBank.accountLabel || selectedSourceBank.accountType || 'Savings'}`,
      methodLabel: `Bank UPI (${selectedSourceBank.docId})`,
      senderHandle: selectedSourceBank.upiIds?.[0] || citizen.username,
    };
  };

  // ---------------------------------------------------------------------------
  // 1. Send Money (Own Bank Account or RuPay Credit UPI)
  // ---------------------------------------------------------------------------
  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const isMat = sendCurrency === 'MAT';
    const rawAmt = Number(sendAmount);
    const amt = isMat ? roundIonTenths(rawAmt) : rawAmt;
    if (!Number.isFinite(amt) || amt <= 0) {
      notify(`Enter a valid ${isMat ? 'ION' : 'EMR'} amount greater than 0.`, 'error');
      return;
    }

    if (!resolvedRecipient) {
      notify('Enter a valid recipient UPI ID, Minecraft username, or CZ ID.', 'error');
      return;
    }

    const receiverBank = resolvedRecipient.bank;
    const receiverMerchant = resolvedRecipient.merchant;
    const receiverBusinessName = resolvedRecipient.businessName;
    const receiverOwner = resolvedRecipient.owner;
    const receiverLabel = receiverBusinessName
      ? `${receiverBusinessName} (Business)`
      : receiverOwner?.username || receiverBank.citizenDocId || 'Recipient';
    const recipientInput = recipientQuery.trim();
    const memoClean = sendNote.trim().slice(0, 100);

    const sourceCheck = validateCitizenUpiSource(amt, 'send', sendCurrency);
    if (!sourceCheck.ok) {
      notify(sourceCheck.error, 'error');
      return;
    }

    if (sourceCheck.kind === 'bank' && sourceCheck.bank.id === receiverBank.id) {
      notify('Cannot send to the same bank account. Use Self Transfer instead.', 'error');
      return;
    }

    const executeSend = async () => {
      setBusy(true);
      try {
        if (isMat && sourceCheck.kind === 'bank') {
          const txId = generateBankTxId('UP', sourceCheck.bank.branchCode || 'MAT');
          const timestamp = new Date().toISOString();
          const eqEmr = ionToEmr(amt, emrPerIon);
          const txNote =
            memoClean ||
            `MAT UPI (${amt.toFixed(1)} ION) to ${receiverBusinessName ? `${receiverBusinessName} (${recipientInput})` : recipientInput}`;

          const shouldCreateMatBill = sendItems.length > 0;
          const createdMatBill = shouldCreateMatBill
            ? await createTransactionBill({
                upsertDoc,
                txId,
                paymentMode: 'UPI',
                isCashRegistered: false,
                buyerCitizenDocId: citizen.docId,
                buyerUsername: citizen.username,
                sellerMerchantDocId: receiverMerchant?.docId,
                sellerName: receiverLabel,
                sellerCitizenDocId: receiverBank.citizenDocId,
                branchCode: sourceCheck.bank.branchCode,
                items: sendItems,
                subtotalEmr: roundEmrPrice(sendItems.reduce((s, it) => s + it.totalEmr, 0)) || eqEmr,
                taxEmr: 0,
                totalEmr: roundEmrPrice(eqEmr),
                totalIon: amt,
                status: 'Paid',
                note: txNote,
                madeByMark: `CZ:${citizen.username}`,
                scopeCode: sourceCheck.bank.branchCode || 'MAT',
              })
            : null;

          const outTx: BankTransaction = {
            id: `tx_${Date.now()}_matout`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountIon: -amt,
            counterparty: receiverLabel,
            upiId: recipientInput,
            branchCode: sourceCheck.bank.branchCode,
            merchantId: receiverMerchant?.id,
            merchantDocId: receiverMerchant?.docId,
            merchantName: receiverBusinessName,
            paymentMethod: 'UPI',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            ...(createdMatBill
              ? { billDocId: createdMatBill.docId, billItems: createdMatBill.items }
              : {}),
            note: txNote,
          };
          const inTx: BankTransaction = {
            id: `tx_${Date.now()}_matin`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountIon: amt,
            counterparty: citizen.username,
            upiId: sourceCheck.senderHandle,
            branchCode: receiverBank.branchCode,
            merchantId: receiverMerchant?.id,
            merchantDocId: receiverMerchant?.docId,
            merchantName: receiverBusinessName,
            paymentMethod: 'UPI',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            ...(createdMatBill
              ? { billDocId: createdMatBill.docId, billItems: createdMatBill.items }
              : {}),
            note: memoClean || `MAT UPI received from ${citizen.username} (${amt.toFixed(1)} ION)`,
          };

          await upsertDoc('finance', sourceCheck.bank.id, {
            matVaultIon: roundIonTenths(Math.max(0, (sourceCheck.bank.matVaultIon ?? 0) - amt)),
            lastMovementAt: timestamp,
            transactions: [outTx, ...(sourceCheck.bank.transactions || [])].slice(0, 100),
          });
          await upsertDoc('finance', receiverBank.id, {
            matVaultIon: roundIonTenths((receiverBank.matVaultIon ?? 0) + amt),
            lastMovementAt: timestamp,
            transactions: [inTx, ...(receiverBank.transactions || [])].slice(0, 100),
          });

          await maybeEmitBigPaymentAlert(
            sourceCheck.bank,
            eqEmr,
            `Big MAT Payment Sent (${amt.toFixed(1)} ION)`,
            `${amt.toFixed(1)} ION (~${eqEmr.toLocaleString()} EMR) sent bank-to-bank to ${recipientInput}. Receipt ${txId}.`
          );
          if (receiverBank.citizenDocId !== citizen.docId) {
            await maybeEmitBigPaymentAlert(
              receiverBank,
              eqEmr,
              `Big MAT Payment Received (${amt.toFixed(1)} ION)`,
              `${amt.toFixed(1)} ION (~${eqEmr.toLocaleString()} EMR) received from ${citizen.username}. Receipt ${txId}.`
            );
            await sendPlayerTxMessage({
              upsertDoc,
              senderCitizenDocId: citizen.docId,
              senderUsername: citizen.username,
              recipientCitizenDocId: receiverBank.citizenDocId,
              recipientUsername: receiverOwner?.username || receiverBank.citizenDocId,
              isSenderBusinessAccount: sourceCheck.bank.accountType === 'Business',
              isRecipientBusiness:
                Boolean(receiverMerchant) ||
                Boolean(receiverBusinessName) ||
                receiverBank.accountType === 'Business',
              txId,
              currency: 'MAT',
              amountIon: amt,
              amountEmr: eqEmr,
              methodLabel: sourceCheck.methodLabel,
              fromBankDocId: sourceCheck.bank.docId,
              toBankDocId: receiverBank.docId,
              billDocId: createdMatBill?.docId,
              note: memoClean || undefined,
              timestamp,
              citizens,
            });
          }

          setReceipt({
            txId,
            title: 'MAT Payment Sent',
            amountLabel: `${amt.toFixed(1)} ION (${formatMat(amt)})`,
            fromLabel: sourceCheck.fromLabel,
            toLabel: `${receiverLabel} (${recipientInput})`,
            methodLabel: sourceCheck.methodLabel,
            timestamp,
            note: memoClean || undefined,
          });
          setSendAmount('');
          setSendNote('');
          setSendItems([]);
          notify(
            `Sent ${amt.toFixed(1)} ION to ${receiverLabel}${createdMatBill ? ` (${createdMatBill.docId})` : ''}`,
            'success'
          );
          return;
        }

        const isRupay = sourceCheck.kind === 'rupay';
        const txId = generateBankTxId(
          isRupay ? 'CC' : 'UP',
          (isRupay ? sourceCheck.linkedBank?.branchCode : sourceCheck.bank.branchCode) || 'PAY'
        );
        const timestamp = new Date().toISOString();
        const txNote =
          memoClean ||
          `Paid ${receiverBusinessName ? `${receiverBusinessName} (${recipientInput})` : recipientInput}`;

        const shouldCreateSendBill = sendItems.length > 0;
        const createdSendBill = shouldCreateSendBill
          ? await createTransactionBill({
              upsertDoc,
              txId,
              paymentMode: isRupay ? 'CreditCard' : 'UPI',
              isCashRegistered: false,
              buyerCitizenDocId: citizen.docId,
              buyerUsername: citizen.username,
              sellerMerchantDocId: receiverMerchant?.docId,
              sellerName: receiverLabel,
              sellerCitizenDocId: receiverBank.citizenDocId,
              branchCode: (isRupay ? sourceCheck.linkedBank?.branchCode : sourceCheck.bank.branchCode) || 'PAY',
              items: sendItems,
              subtotalEmr: roundEmrPrice(sendItems.reduce((s, it) => s + it.totalEmr, 0)) || amt,
              taxEmr: 0,
              totalEmr: roundEmrPrice(amt),
              totalIon: emrPerIon > 0 ? roundIonTenths(amt / emrPerIon) : undefined,
              status: 'Paid',
              note: txNote,
              madeByMark: `CZ:${citizen.username}`,
              scopeCode: (isRupay ? sourceCheck.linkedBank?.branchCode : sourceCheck.bank.branchCode) || 'PAY',
            })
          : null;

        if (isRupay) {
          await upsertDoc('finance', sourceCheck.card.id, {
            creditUsedEmr: Number(((sourceCheck.card.creditUsedEmr ?? 0) + amt).toFixed(2)),
          });
          if (sourceCheck.linkedBank) {
            const outTx: BankTransaction = {
              id: `tx_${Date.now()}_rupay`,
              txId,
              timestamp,
              type: 'CreditCardUPI',
              amountEmr: -amt,
              counterparty: receiverLabel,
              upiId: recipientInput,
              branchCode: sourceCheck.linkedBank.branchCode,
              cardId: sourceCheck.card.id,
              cardLast4: sourceCheck.card.cardLast4,
              cardNetwork: sourceCheck.card.cardNetwork,
              merchantId: receiverMerchant?.id,
              merchantDocId: receiverMerchant?.docId,
              merchantName: receiverBusinessName,
              paymentMethod: 'UPI',
              cardTaxEmr: 0,
              cardTaxPaidBy: 'Free',
              ...(createdSendBill
                ? { billDocId: createdSendBill.docId, billItems: createdSendBill.items }
                : {}),
              note: txNote,
            };
            await upsertDoc('finance', sourceCheck.linkedBank.id, {
              lastMovementAt: timestamp,
              transactions: [outTx, ...(sourceCheck.linkedBank.transactions || [])].slice(0, 100),
            });
          }
        } else {
          const outTx: BankTransaction = {
            id: `tx_${Date.now()}_bnk`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountEmr: -amt,
            counterparty: receiverLabel,
            upiId: recipientInput,
            branchCode: sourceCheck.bank.branchCode,
            merchantId: receiverMerchant?.id,
            merchantDocId: receiverMerchant?.docId,
            merchantName: receiverBusinessName,
            paymentMethod: 'UPI',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            ...(createdSendBill
              ? { billDocId: createdSendBill.docId, billItems: createdSendBill.items }
              : {}),
            note: txNote,
          };
          await upsertDoc('finance', sourceCheck.bank.id, {
            emeraldBalance: Number(
              Math.max(0, (sourceCheck.bank.emeraldBalance ?? 0) - amt).toFixed(2)
            ),
            lastMovementAt: timestamp,
            transactions: [outTx, ...(sourceCheck.bank.transactions || [])].slice(0, 100),
          });
        }

        const inTx: BankTransaction = {
          id: `tx_${Date.now()}_in`,
          txId,
          timestamp,
          type: 'UPIPayment',
          amountEmr: amt,
          counterparty: citizen.username,
          upiId: sourceCheck.senderHandle,
          branchCode: receiverBank.branchCode,
          merchantId: receiverMerchant?.id,
          merchantDocId: receiverMerchant?.docId,
          merchantName: receiverBusinessName,
          paymentMethod: 'UPI',
          cardTaxEmr: 0,
          cardTaxPaidBy: 'Free',
          ...(createdSendBill
            ? { billDocId: createdSendBill.docId, billItems: createdSendBill.items }
            : {}),
          note: memoClean || `Payment received from ${citizen.username}`,
        };

        await upsertDoc('finance', receiverBank.id, {
          emeraldBalance: Number(((receiverBank.emeraldBalance ?? 0) + amt).toFixed(2)),
          lastMovementAt: timestamp,
          transactions: [inTx, ...(receiverBank.transactions || [])].slice(0, 100),
        });

        const alertSourceBank = isRupay ? sourceCheck.linkedBank : sourceCheck.bank;
        if (alertSourceBank) {
          await awardRewardPointsForSpend({
            upsertDoc,
            bankAccount: alertSourceBank,
            amountEmr: amt,
            card: isRupay ? sourceCheck.card : undefined,
            registry,
          });
          await maybeEmitBigPaymentAlert(
            alertSourceBank,
            amt,
            `Big Payment Sent (${amt.toLocaleString()} EMR)`,
            `${amt.toLocaleString()} EMR sent via ${sourceCheck.methodLabel} to ${recipientInput} (${receiverLabel}). Receipt ${txId}.`
          );
        }
        if (receiverBank.citizenDocId !== citizen.docId) {
          await maybeEmitBigPaymentAlert(
            receiverBank,
            amt,
            `Big Payment Received (${amt.toLocaleString()} EMR)`,
            `${amt.toLocaleString()} EMR received from ${citizen.username}. Receipt ${txId}.`
          );
          await sendPlayerTxMessage({
            upsertDoc,
            senderCitizenDocId: citizen.docId,
            senderUsername: citizen.username,
            recipientCitizenDocId: receiverBank.citizenDocId,
            recipientUsername: receiverOwner?.username || receiverBank.citizenDocId,
            isSenderBusinessAccount: alertSourceBank?.accountType === 'Business',
            isRecipientBusiness:
              Boolean(receiverMerchant) ||
              Boolean(receiverBusinessName) ||
              receiverBank.accountType === 'Business',
            txId,
            currency: 'EMR',
            amountEmr: amt,
            methodLabel: sourceCheck.methodLabel,
            fromBankDocId: alertSourceBank?.docId,
            toBankDocId: receiverBank.docId,
            billDocId: createdSendBill?.docId,
            note: memoClean || undefined,
            timestamp,
            citizens,
          });
        }

        setReceipt({
          txId,
          title: 'Payment Sent',
          amountLabel: `${amt.toLocaleString()} EMR`,
          fromLabel: sourceCheck.fromLabel,
          toLabel: `${receiverLabel} (${recipientInput})`,
          methodLabel: sourceCheck.methodLabel,
          timestamp,
          note: memoClean || undefined,
        });
        setSendAmount('');
        setSendNote('');
        setSendItems([]);
        notify(
          `Paid ${amt.toLocaleString()} EMR to ${receiverLabel}${createdSendBill ? ` (${createdSendBill.docId})` : ''}`,
          'success'
        );
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Payment failed. Please retry.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    requestAuthOrRun(
      sourceCheck.expectedPinHash,
      isMat ? 'Authorize MAT Payment' : 'Authorize Payment',
      isMat
        ? `Sending ${amt.toFixed(1)} ION (${formatMat(amt)}) bank-to-bank to ${receiverLabel}.`
        : `Paying ${amt.toLocaleString()} EMR to ${receiverLabel} using ${sourceCheck.methodLabel}.`,
      sourceCheck.kind === 'rupay' ? 'Card / UPI PIN' : 'UPI PIN',
      executeSend
    );
  };

  // ---------------------------------------------------------------------------
  // 1b. Pay a Seller's or Government Agent's Payment Number (Dynamic UPI Request / QR)
  // ---------------------------------------------------------------------------
  const handlePayPaymentNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !matchedPayRequest) return;
    if (matchedPayRequest.status !== 'Pending') {
      notify(
        `Payment # ${formatPaymentNumberDisplay(matchedPayRequest.paymentNumber || matchedPayRequest.docId)} is already ${matchedPayRequest.status}.`,
        'error'
      );
      return;
    }

    const amt = Number(matchedPayRequest.amountEmr ?? 0);
    if (amt <= 0) {
      notify('Invalid Payment Number amount.', 'error');
      return;
    }

    const isGovTreasuryRequest =
      matchedPayRequest.branchCode === 'GOV-AGENT' ||
      matchedPayRequest.branchCode === 'GOV-CHECKOUT' ||
      matchedPayRequest.bankDocId === 'GOV-TREASURY';
    const isStandaloneAgentPos = matchedPayRequest.branchCode === 'GOV-AGENT';

    const targetShop = isGovTreasuryRequest
      ? shops.find(
          (s) =>
            s.id === matchedPayRequest.merchantId ||
            s.docId === matchedPayRequest.merchantDocId
        ) || null
      : null;

    if (isStandaloneAgentPos && !targetShop) {
      notify('Government Agent shop record not found for this Payment Number.', 'error');
      return;
    }

    const payeeBank = isGovTreasuryRequest
      ? null
      : bankAccounts.find((b) => b.id === matchedPayRequest.bankAccountId) ||
        bankAccounts.find((b) => b.docId === matchedPayRequest.bankDocId) ||
        null;

    if (!isGovTreasuryRequest && !payeeBank) {
      notify('Seller receiving bank account no longer exists.', 'error');
      return;
    }

    const payeeMerchant =
      !isGovTreasuryRequest && payeeBank
        ? matchedPayRequest.merchantId
          ? merchants.find((m) => m.id === matchedPayRequest.merchantId) || null
          : merchants.find(
              (m) =>
                m.bankAccountId === payeeBank.id ||
                m.docId === matchedPayRequest.merchantDocId
            ) || null
        : null;

    const sourceCheck = validateCitizenUpiSource(amt, 'paynum');
    if (!sourceCheck.ok) {
      notify(sourceCheck.error, 'error');
      return;
    }

    if (sourceCheck.kind === 'bank' && payeeBank && sourceCheck.bank.id === payeeBank.id) {
      notify('Cannot pay your own bank account via its own Payment Number.', 'error');
      return;
    }

    const payeeLabel = isGovTreasuryRequest
      ? matchedPayRequest.payeeName || `Government Treasury (${targetShop?.name || 'Checkout'})`
      : matchedPayRequest.payeeName ||
        matchedPayRequest.merchantName ||
        payeeBank?.accountLabel ||
        matchedPayRequest.citizenDocId ||
        'Seller';
    const cleanCode = matchedPayRequest.paymentNumber || matchedPayRequest.docId;

    const executePnPay = async () => {
      setBusy(true);
      try {
        const isRupay = sourceCheck.kind === 'rupay';
        const txId = generateBankTxId(
          'PN',
          (isRupay ? sourceCheck.linkedBank?.branchCode : sourceCheck.bank.branchCode) || 'PAY'
        );
        const timestamp = new Date().toISOString();
        const txNote = `Payment # ${cleanCode}${matchedPayRequest.paymentNote ? ` — ${matchedPayRequest.paymentNote}` : ''}`;

        const existingPnBill = bills.find((b) => b.txId === matchedPayRequest.docId);
        const shouldHavePnBill =
          Boolean(existingPnBill) ||
          Boolean(targetShop) ||
          Boolean(payeeMerchant) ||
          pnPayerItems.length > 0;
        const resolvedPnItems: BillLineItem[] | undefined = shouldHavePnBill
          ? pnPayerItems.length > 0
            ? pnPayerItems
            : existingPnBill?.items && existingPnBill.items.length > 0
            ? existingPnBill.items
            : [
                {
                  id: `li_pn_${Date.now()}`,
                  name: txNote.slice(0, 80),
                  qty: 1,
                  unitPriceEmr: roundEmrPrice(amt),
                  totalEmr: roundEmrPrice(amt),
                },
              ]
          : undefined;
        let finalPnBillDocId = existingPnBill?.docId;
        if (shouldHavePnBill && resolvedPnItems) {
          if (existingPnBill && pnPayerItems.length === 0) {
            await upsertDoc('bills', existingPnBill.id, {
              status: 'Paid',
              buyerCitizenDocId: citizen.docId.slice(0, 40),
              buyerUsername: citizen.username.slice(0, 40),
              txId: txId.slice(0, 48),
            });
          } else {
            const pnSubtotal = roundEmrPrice(resolvedPnItems.reduce((s, it) => s + it.totalEmr, 0));
            const createdPnBill = await createTransactionBill({
              upsertDoc,
              txId,
              paymentMode: 'PaymentNumber',
              isCashRegistered: false,
              buyerCitizenDocId: citizen.docId,
              buyerUsername: citizen.username,
              sellerMerchantDocId: targetShop?.docId || payeeMerchant?.docId,
              sellerName: payeeLabel,
              sellerCitizenDocId: payeeBank?.citizenDocId,
              branchCode: (isRupay ? sourceCheck.linkedBank?.branchCode : sourceCheck.bank.branchCode) || 'PAY',
              items: resolvedPnItems,
              subtotalEmr: pnSubtotal > 0 ? pnSubtotal : amt,
              taxEmr: 0,
              totalEmr: roundEmrPrice(amt),
              totalIon: emrPerIon > 0 ? roundIonTenths(amt / emrPerIon) : undefined,
              status: 'Paid',
              note: txNote,
              madeByMark: `CZ:${citizen.username}`,
              scopeCode: 'PN',
            });
            finalPnBillDocId = createdPnBill.docId;
            if (existingPnBill) {
              await upsertDoc('bills', existingPnBill.id, {
                status: 'Paid',
                buyerCitizenDocId: citizen.docId.slice(0, 40),
                buyerUsername: citizen.username.slice(0, 40),
                items: resolvedPnItems,
                txId: txId.slice(0, 48),
              });
            }
          }
        }

        if (isRupay) {
          await upsertDoc('finance', sourceCheck.card.id, {
            creditUsedEmr: Number(((sourceCheck.card.creditUsedEmr ?? 0) + amt).toFixed(2)),
          });
          if (sourceCheck.linkedBank) {
            const outTx: BankTransaction = {
              id: `tx_${Date.now()}_pnout_c`,
              txId,
              timestamp,
              type: 'PaymentRequest',
              amountEmr: -amt,
              counterparty: payeeLabel,
              upiId: matchedPayRequest.payeeUpiId,
              branchCode: sourceCheck.linkedBank.branchCode,
              cardId: sourceCheck.card.id,
              cardLast4: sourceCheck.card.cardLast4,
              cardNetwork: sourceCheck.card.cardNetwork,
              merchantId: targetShop?.id || payeeMerchant?.id,
              merchantDocId: targetShop?.docId || payeeMerchant?.docId,
              merchantName: matchedPayRequest.merchantName,
              paymentMethod: 'PaymentNumber',
              cardTaxEmr: 0,
              cardTaxPaidBy: 'Free',
              ...(finalPnBillDocId ? { billDocId: finalPnBillDocId } : {}),
              ...(resolvedPnItems ? { billItems: resolvedPnItems } : {}),
              note: txNote,
            };
            await upsertDoc('finance', sourceCheck.linkedBank.id, {
              lastMovementAt: timestamp,
              transactions: [outTx, ...(sourceCheck.linkedBank.transactions || [])].slice(0, 100),
            });
          }
        } else {
          const outTx: BankTransaction = {
            id: `tx_${Date.now()}_pnout_b`,
            txId,
            timestamp,
            type: 'PaymentRequest',
            amountEmr: -amt,
            counterparty: payeeLabel,
            upiId: matchedPayRequest.payeeUpiId,
            branchCode: sourceCheck.bank.branchCode,
            merchantId: targetShop?.id || payeeMerchant?.id,
            merchantDocId: targetShop?.docId || payeeMerchant?.docId,
            merchantName: matchedPayRequest.merchantName,
            paymentMethod: 'PaymentNumber',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            ...(finalPnBillDocId ? { billDocId: finalPnBillDocId } : {}),
            ...(resolvedPnItems ? { billItems: resolvedPnItems } : {}),
            note: txNote,
          };
          await upsertDoc('finance', sourceCheck.bank.id, {
            emeraldBalance: Number(
              Math.max(0, (sourceCheck.bank.emeraldBalance ?? 0) - amt).toFixed(2)
            ),
            lastMovementAt: timestamp,
            transactions: [outTx, ...(sourceCheck.bank.transactions || [])].slice(0, 100),
          });
        }

        const payNumPointsBank =
          sourceCheck.kind === 'rupay' ? sourceCheck.linkedBank : sourceCheck.bank;
        if (payNumPointsBank) {
          await awardRewardPointsForSpend({
            upsertDoc,
            bankAccount: payNumPointsBank,
            amountEmr: amt,
            card: sourceCheck.kind === 'rupay' ? sourceCheck.card : undefined,
            registry,
          });
        }

        if (isGovTreasuryRequest) {
          if (isStandaloneAgentPos && targetShop) {
            // Standalone Agent POS credits Government Treasury via Agent Shop onlineSalesIon (5% commission owed by Gov)
            const saleIon = Math.max(1, emrToIon(amt, emrPerIon));
            const commIon = Math.max(
              1,
              Math.round(saleIon * (targetShop.commissionRate ?? 0.05))
            );
            await upsertDoc('staff', targetShop.id, {
              onlineSalesIon: (targetShop.onlineSalesIon ?? 0) + saleIon,
              commissionEarnedIon: (targetShop.commissionEarnedIon ?? 0) + commIon,
            });
          }
        } else if (payeeBank) {
          const inTx: BankTransaction = {
            id: `tx_${Date.now()}_pnin`,
            txId,
            timestamp,
            type: 'PaymentRequest',
            amountEmr: amt,
            counterparty: citizen.username,
            upiId: matchedPayRequest.payeeUpiId,
            branchCode: payeeBank.branchCode,
            merchantId: payeeMerchant?.id,
            merchantDocId: payeeMerchant?.docId,
            merchantName: matchedPayRequest.merchantName,
            paymentMethod: 'PaymentNumber',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            ...(finalPnBillDocId ? { billDocId: finalPnBillDocId } : {}),
            ...(resolvedPnItems ? { billItems: resolvedPnItems } : {}),
            note: `Payment # ${cleanCode} paid by ${citizen.username}${matchedPayRequest.paymentNote ? ` — ${matchedPayRequest.paymentNote}` : ''}`,
          };

          await upsertDoc('finance', payeeBank.id, {
            emeraldBalance: Number(((payeeBank.emeraldBalance ?? 0) + amt).toFixed(2)),
            lastMovementAt: timestamp,
            transactions: [inTx, ...(payeeBank.transactions || [])].slice(0, 100),
          });

          if (payeeMerchant) {
            const taxRate = payeeMerchant.taxRatePct ?? 5;
            const salesTaxEmr = Number(((amt * taxRate) / 100).toFixed(2));
            await upsertDoc('finance', payeeMerchant.id, {
              totalSalesEmr: Number(((payeeMerchant.totalSalesEmr ?? 0) + amt).toFixed(2)),
              totalTaxAccruedEmr: Number(
                ((payeeMerchant.totalTaxAccruedEmr ?? 0) + salesTaxEmr).toFixed(2)
              ),
            });
          } else if (
            payeeBank.citizenDocId &&
            payeeBank.citizenDocId !== citizen.docId
          ) {
            const payeeCz = citizens.find((c) => c.docId === payeeBank.citizenDocId);
            await sendPlayerTxMessage({
              upsertDoc,
              senderCitizenDocId: citizen.docId,
              senderUsername: citizen.username,
              recipientCitizenDocId: payeeBank.citizenDocId,
              recipientUsername: payeeCz?.username || payeeLabel,
              isSenderBusinessAccount: payNumPointsBank?.accountType === 'Business',
              isRecipientBusiness:
                Boolean(targetShop) ||
                Boolean(matchedPayRequest.merchantName) ||
                payeeBank.accountType === 'Business',
              txId,
              currency: 'EMR',
              amountEmr: amt,
              methodLabel: `Payment # ${formatPaymentNumberDisplay(cleanCode)}`,
              fromBankDocId: payNumPointsBank?.docId,
              toBankDocId: payeeBank.docId,
              billDocId: finalPnBillDocId,
              note: matchedPayRequest.paymentNote || undefined,
              timestamp,
              citizens,
            });
          }
        }

        if (matchedPayRequest.branchCode === 'GOV-CHECKOUT') {
          // Keep Paid state momentarily until the checkout form finishes & deletes the record
          await upsertDoc('finance', matchedPayRequest.id, {
            status: 'Paid',
            paidByCitizenDocId: citizen.docId.slice(0, 40),
            paidByName: citizen.username.slice(0, 80),
            ...(sourceCheck.kind === 'bank'
              ? { paidByBankDocId: sourceCheck.bank.docId.slice(0, 40) }
              : {}),
            ...(sourceCheck.kind === 'rupay' && sourceCheck.card.cardLast4
              ? { paidByCardLast4: sourceCheck.card.cardLast4.slice(0, 8) }
              : {}),
            paidMethod: sourceCheck.methodLabel.slice(0, 40),
            paidTxId: txId.slice(0, 40),
          });
        } else {
          // Direct Seller / Citizen / Agent payment number: do NOT store after completion; free number immediately
          await removeDoc('finance', matchedPayRequest.id);
        }

        setReceipt({
          txId,
          title: `Payment # ${formatPaymentNumberDisplay(cleanCode)} Paid`,
          amountLabel: `${amt.toLocaleString()} EMR`,
          fromLabel: sourceCheck.fromLabel,
          toLabel: `${payeeLabel}${matchedPayRequest.payeeUpiId ? ` (${matchedPayRequest.payeeUpiId})` : ''}`,
          methodLabel: sourceCheck.methodLabel,
          timestamp,
          note: matchedPayRequest.paymentNote,
        });
        setPnLookupQuery('');
        setPnPayerItems([]);
        notify(
          `Paid Payment # ${formatPaymentNumberDisplay(cleanCode)} (${amt.toLocaleString()} EMR)${finalPnBillDocId ? ` · ${finalPnBillDocId}` : ''}!`,
          'success'
        );
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Payment Number settlement failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    requestAuthOrRun(
      sourceCheck.expectedPinHash,
      `Pay Request ${formatPaymentNumberDisplay(cleanCode)}`,
      `Paying ${amt.toLocaleString()} EMR to ${payeeLabel} via ${sourceCheck.methodLabel}.`,
      sourceCheck.kind === 'rupay' ? 'Card / UPI PIN' : 'UPI PIN',
      executePnPay
    );
  };

  // ---------------------------------------------------------------------------
  // 1c. Citizen Creates Own Payment Number & Dynamic UPI Request
  // ---------------------------------------------------------------------------
  const handleCreateOwnPaymentNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !effectiveReceiveBank) {
      if (!effectiveReceiveBank) {
        notify('Open a bank account first to receive Payment Number transfers.', 'error');
      }
      return;
    }
    const amt = Number(Number(pnCreateAmount).toFixed(2));
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR amount greater than 0.', 'error');
      return;
    }

    const noteClean = pnCreateNote.trim();
    const targetInput = pnCreateTargetUpi.trim();
    const requestedFromUpiId = resolvedCreateTarget
      ? resolvedCreateTarget.upiId
      : targetInput || undefined;
    const requestedFromCitizenDocId = resolvedCreateTarget?.citizen?.docId;

    const paymentNumber = generateAvailablePaymentNumber(
      paymentRequests.map((p) => p.paymentNumber || '')
    );
    const docId = `PN-${paymentNumber}`;
    const recordId = `pn_${paymentNumber}_${Date.now()}`;
    const linkedMerchant = merchants.find(
      (m) =>
        m.bankAccountId === effectiveReceiveBank.id ||
        m.bankDocId === effectiveReceiveBank.docId
    );
    const payeeName =
      linkedMerchant?.businessName ||
      (effectiveReceiveBank.accountType === 'Business'
        ? effectiveReceiveBank.accountLabel || citizen.username
        : citizen.username);
    const payeeUpiId =
      linkedMerchant?.businessUpiId ||
      effectiveReceiveBank.upiIds?.[0] ||
      `${citizen.username.toLowerCase()}@civicpay`;

    setBusy(true);
    try {
      await upsertDoc(
        'finance',
        recordId,
        {
          kind: 'payment_request',
          docId: docId.slice(0, 40),
          paymentNumber,
          citizenDocId: citizen.docId.slice(0, 40),
          bankAccountId: effectiveReceiveBank.id.slice(0, 128),
          bankDocId: effectiveReceiveBank.docId.slice(0, 40),
          branchCode: (effectiveReceiveBank.branchCode || 'BR-MAIN').slice(0, 32),
          ...(linkedMerchant ? { merchantId: linkedMerchant.id.slice(0, 128), merchantDocId: linkedMerchant.docId.slice(0, 40), merchantName: linkedMerchant.businessName?.slice(0, 100) } : {}),
          payeeName: payeeName.slice(0, 100),
          payeeUpiId: payeeUpiId.slice(0, 80),
          amountEmr: amt,
          paymentNote: noteClean.slice(0, 200),
          ...(requestedFromUpiId ? { requestedFromUpiId: requestedFromUpiId.slice(0, 80) } : {}),
          ...(requestedFromCitizenDocId ? { requestedFromCitizenDocId: requestedFromCitizenDocId.slice(0, 40) } : {}),
          status: 'Pending',
          madeByMark: `CZ:${citizen.username}`.slice(0, 80),
        },
        true
      );

      if (resolvedCreateTarget?.bank && resolvedCreateTarget.citizen) {
        try {
          const alrDocId = generateDocId('ALR', resolvedCreateTarget.bank.branchCode || 'BNK');
          await upsertDoc(
            'finance',
            `alr_${alrDocId.toLowerCase()}`,
            {
              kind: 'bank_alert',
              docId: alrDocId.slice(0, 40),
              citizenDocId: resolvedCreateTarget.citizen.docId.slice(0, 40),
              bankAccountId: resolvedCreateTarget.bank.id.slice(0, 128),
              bankDocId: resolvedCreateTarget.bank.docId.slice(0, 40),
              branchCode: (resolvedCreateTarget.bank.branchCode || 'BR-MAIN').slice(0, 32),
              alertType: 'PaymentRequest',
              severity: 'warning',
              title: `Payment Request ${formatPaymentNumberDisplay(paymentNumber)} (${amt.toLocaleString()} EMR)`.slice(0, 120),
              message: `${payeeName} requested ${amt.toLocaleString()} EMR${noteClean ? ` for "${noteClean}"` : ''}. Pay with Payment # ${paymentNumber}.`.slice(0, 320),
              amountEmr: amt,
              read: false,
              status: 'Active',
              madeByMark: `CZ:${citizen.username}`.slice(0, 80),
            },
            true
          );
        } catch {
          // Non-fatal alert error
        }
      }

      let createdReqBillDocId: string | undefined;
      if (Boolean(linkedMerchant) || pnCreateItems.length > 0) {
        const reqBillItems: BillLineItem[] =
          pnCreateItems.length > 0
            ? pnCreateItems
            : [
                {
                  id: `li_pnc_${Date.now()}`,
                  name: (noteClean || `Payment # ${formatPaymentNumberDisplay(paymentNumber)}`).slice(0, 80),
                  qty: 1,
                  unitPriceEmr: roundEmrPrice(amt),
                  totalEmr: roundEmrPrice(amt),
                },
              ];
        const reqSubtotal = roundEmrPrice(reqBillItems.reduce((s, it) => s + it.totalEmr, 0));
        const createdReqBill = await createTransactionBill({
          upsertDoc,
          txId: docId,
          paymentMode: 'PaymentNumber',
          isCashRegistered: false,
          buyerCitizenDocId: requestedFromCitizenDocId || 'PENDING',
          buyerUsername: requestedFromUpiId || 'Pending Payer',
          sellerMerchantDocId: linkedMerchant?.docId,
          sellerName: payeeName,
          sellerCitizenDocId: citizen.docId,
          branchCode: effectiveReceiveBank.branchCode || 'BR-MAIN',
          items: reqBillItems,
          subtotalEmr: reqSubtotal > 0 ? reqSubtotal : amt,
          taxEmr: 0,
          totalEmr: roundEmrPrice(amt),
          totalIon: emrPerIon > 0 ? roundIonTenths(amt / emrPerIon) : undefined,
          status: 'Pending',
          note: noteClean || `Payment # ${formatPaymentNumberDisplay(paymentNumber)}`,
          madeByMark: `CZ:${citizen.username}`,
          scopeCode: 'PN',
        });
        createdReqBillDocId = createdReqBill.docId;
      }

      setPnCreateAmount('');
      setPnCreateNote('');
      setPnCreateTargetUpi('');
      setPnCreateItems([]);
      notify(
        requestedFromUpiId
          ? `Sent Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR${createdReqBillDocId ? ` · ${createdReqBillDocId}` : ''}) to ${requestedFromUpiId}`
          : `Created Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt} EMR${createdReqBillDocId ? ` · ${createdReqBillDocId}` : ''})`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create Payment Number.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOwnPaymentNumber = async (req: FinanceRecord) => {
    if (busy || req.status !== 'Pending') return;
    setBusy(true);
    try {
      await removeDoc('finance', req.id);
      notify(`Cancelled and freed Payment # ${formatPaymentNumberDisplay(req.paymentNumber || req.docId)}.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel request.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------------------
  // 2. Pay Credit Card Bill (Own Bank Account)
  // ---------------------------------------------------------------------------
  const handlePayCardBill = async (card: FinanceRecord) => {
    if (busy) return;

    const interestInfo = calculateMonthlyCreditCardInterest(card);
    const due = interestInfo.totalDueEmr;
    const rawInput = cardPayAmounts[card.id];
    const amt = rawInput !== undefined && rawInput.trim() !== '' ? Number(rawInput) : due;

    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid repayment amount.', 'error');
      return;
    }
    if (amt > due) {
      notify(`Amount exceeds current card due (${due.toLocaleString()} EMR).`, 'error');
      return;
    }

    const plan = validateFlexiblePaymentPlan({
      selection: billFlexSelection,
      subjectCitizen: citizen,
      amountEmr: amt,
      amountIon: Math.max(1, Math.round(amt / Math.max(0.01, emrPerIon))),
      bankAccounts,
      allowCash: false,
      allowMatVault: false,
      skipLimitCheckForTaxOrBill: true,
    });

    if (!plan.ok) {
      notify(plan.error || 'Select a valid bank account.', 'error');
      return;
    }

    const executeCardBill = async () => {
      setBusy(true);
      try {
        const accruedBefore = interestInfo.accruedInterestEmr;
        const principalBefore = card.creditUsedEmr ?? 0;
        const interestPaid = Math.min(accruedBefore, amt);
        const principalPaid = Math.max(0, amt - interestPaid);

        const debitRes = await executeFlexibleDebit({
          plan,
          upsertDoc,
          removeDoc,
          txPrefix: 'CC',
          txType: 'CreditCardBill',
          counterparty: `${card.cardNetwork} •••• ${card.cardLast4}`,
          note: `Credit card bill settlement (${card.docId}${
            interestPaid > 0
              ? ` · auto-includes ${interestPaid.toLocaleString()} EMR (${interestInfo.ratePct}%) interest`
              : ''
          })`,
          registry,
        });

        await upsertDoc('finance', card.id, {
          creditInterestAccruedEmr: Number(Math.max(0, accruedBefore - interestPaid).toFixed(2)),
          creditUsedEmr: Number(Math.max(0, principalBefore - principalPaid).toFixed(2)),
        });

        if (plan.payerBank) {
          await maybeEmitBigPaymentAlert(
            plan.payerBank,
            amt,
            `Credit Card Bill Paid (${amt.toLocaleString()} EMR)`,
            `${amt.toLocaleString()} EMR paid toward ${card.cardNetwork} Credit •••• ${card.cardLast4}. Receipt ${debitRes.txId}.`
          );
        }

        setCardPayAmounts((prev) => ({ ...prev, [card.id]: '' }));
        setReceipt({
          txId: debitRes.txId,
          title: 'Card Bill Settled',
          amountLabel: `${amt.toLocaleString()} EMR`,
          fromLabel: plan.payerLabel,
          toLabel: `${card.cardNetwork} Credit •••• ${card.cardLast4}`,
          methodLabel: plan.methodLabel,
          timestamp: debitRes.timestamp,
        });
        notify(`Paid ${amt.toLocaleString()} EMR toward ${card.cardNetwork} •••• ${card.cardLast4}`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Card bill payment failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    requestAuthOrRun(
      plan.expectedPinHash,
      'Authorize Card Bill Payment',
      `Paying ${amt.toLocaleString()} EMR toward ${card.cardNetwork} Credit •••• ${card.cardLast4} via ${plan.methodLabel}.`,
      'UPI PIN',
      executeCardBill
    );
  };

  // ---------------------------------------------------------------------------
  // 3. Pay Government Tax Bill (Own Bank Account or MAT Vault)
  // ---------------------------------------------------------------------------
  const handlePayTax = async (tax: FinanceRecord) => {
    if (busy) return;

    const currency = taxPayCurrency[tax.id] || citizen.defaultBillsTaxCurrency || 'EMR';
    const amountIon = tax.amountIon ?? 0;
    const amountEmr = ionToEmr(amountIon, emrPerIon);

    const activeSelection: FlexibleChargeSelection =
      currency === 'MAT'
        ? { ...billFlexSelection, mode: 'mat_vault' }
        : { ...billFlexSelection, mode: 'own_bank' };

    const plan = validateFlexiblePaymentPlan({
      selection: activeSelection,
      subjectCitizen: citizen,
      amountEmr,
      amountIon,
      bankAccounts,
      allowCash: false,
      allowMatVault: true,
      skipLimitCheckForTaxOrBill: true,
    });

    if (!plan.ok) {
      notify(plan.error || 'Select a valid funding source.', 'error');
      return;
    }

    const executeTaxPay = async () => {
      setBusy(true);
      try {
        const debitRes = await executeFlexibleDebit({
          plan,
          upsertDoc,
          removeDoc,
          txPrefix: 'UP',
          txType: 'TaxPayment',
          counterparty: `Federal Treasury (${tax.category || 'Civic'} Tax)`,
          note: `Tax bill ${tax.docId} settled via ${plan.methodLabel}`,
          registry,
        });

        await upsertDoc('finance', tax.id, {
          status: 'Paid',
          paidCurrency: currency === 'MAT' ? 'MAT' : 'EMR',
        });

        if (currency === 'EMR' && plan.payerBank) {
          await maybeEmitBigPaymentAlert(
            plan.payerBank,
            amountEmr,
            `Big Tax Payment (${amountEmr.toLocaleString()} EMR)`,
            `Tax bill ${tax.docId} settled for ${amountEmr.toLocaleString()} EMR. Receipt ${debitRes.txId}.`
          );
        }

        setReceipt({
          txId: debitRes.txId,
          title: 'Tax Bill Paid',
          amountLabel:
            currency === 'EMR'
              ? `${amountEmr.toLocaleString()} EMR`
              : formatMat(amountIon),
          fromLabel: plan.payerLabel,
          toLabel: `Federal Treasury · ${tax.docId}`,
          methodLabel: `${tax.category || 'Civic'} Tax (${plan.methodLabel})`,
          timestamp: debitRes.timestamp,
        });
        notify(`Tax bill ${tax.docId} paid (${debitRes.txId})`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Tax payment failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    requestAuthOrRun(
      plan.expectedPinHash,
      'Authorize Tax Payment',
      `Settling ${tax.docId} via ${plan.methodLabel}.`,
      'UPI PIN',
      executeTaxPay
    );
  };

  // ---------------------------------------------------------------------------
  // 3b. Priority Approval Queue Boost (Pay extra to stay top of queue)
  // ---------------------------------------------------------------------------
  const handleBoostApprovalPriority = async () => {
    if (busy || !targetBoostApproval) return;
    if (targetBoostApproval.status !== 'Pending') {
      notify('Only Pending approval documents can be boosted.', 'error');
      return;
    }

    const boostAddIon =
      boostTier === 'Custom'
        ? Math.max(10, Math.round(Number(boostCustomIon) || 0))
        : PRIORITY_PRESETS.find((p) => p.tier === boostTier)?.feeIon ?? 25;

    if (boostAddIon <= 0) {
      notify('Choose Express (+25 ION), Urgent (+75 ION), or a Custom boost above 10 ION.', 'error');
      return;
    }

    const boostEmr = ionToEmr(boostAddIon, emrPerIon);
    const plan = validateFlexiblePaymentPlan({
      selection: billFlexSelection,
      subjectCitizen: citizen,
      amountEmr: boostEmr,
      amountIon: boostAddIon,
      bankAccounts,
      allowCash: false,
      allowMatVault: true,
      skipLimitCheckForTaxOrBill: true,
    });

    if (!plan.ok) {
      notify(plan.error || 'Select a valid payment method for the priority fee.', 'error');
      return;
    }

    const executeBoost = async () => {
      setBusy(true);
      try {
        const debitRes = await executeFlexibleDebit({
          plan,
          upsertDoc,
          removeDoc,
          txPrefix: 'PR',
          txType: 'PriorityFee',
          counterparty: `Priority Approval Queue (${targetBoostApproval.targetDocId})`,
          note: `Priority queue boost +${boostAddIon} ION for ${targetBoostApproval.targetDocId}`,
          registry,
        });

        const nextTotalPriorityIon = Number(
          ((targetBoostApproval.priorityFeeIon ?? 0) + boostAddIon).toFixed(2)
        );
        const tierLabel =
          boostTier === 'Custom' ? `Custom (+${nextTotalPriorityIon} ION)` : boostTier;

        await upsertDoc('approvals', targetBoostApproval.id, {
          isPriority: true,
          priorityFeeIon: nextTotalPriorityIon,
          priorityTier: tierLabel,
          priorityPaidByCitizenDocId: citizen.docId,
          priorityPaymentMethod: plan.paymentChoice,
          priorityTxId: debitRes.txId,
        });

        setReceipt({
          txId: debitRes.txId,
          title: `Queue Priority Boosted (${targetBoostApproval.targetDocId})`,
          amountLabel: `+${boostAddIon} ION (${boostEmr.toLocaleString()} EMR)`,
          fromLabel: plan.payerLabel,
          toLabel: `Gov Queue #1 Priority · ${targetBoostApproval.targetDocId}`,
          methodLabel: plan.methodLabel,
          timestamp: debitRes.timestamp,
        });
        notify(
          `Boosted ${targetBoostApproval.targetDocId} (+${boostAddIon} ION · Total ${nextTotalPriorityIon} ION Priority)!`,
          'success'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Priority boost failed.', 'error');
      } finally {
        setBusy(false);
      }
    };

    requestAuthOrRun(
      plan.expectedPinHash,
      `Authorize Priority Boost (${targetBoostApproval.targetDocId})`,
      `Paying ${boostEmr.toLocaleString()} EMR (+${boostAddIon} ION) via ${plan.methodLabel} to move ${targetBoostApproval.targetDocId} to top of Gov queue.`,
      'UPI PIN',
      executeBoost
    );
  };

  // ---------------------------------------------------------------------------
  // 4. Self Transfer Between Own Accounts
  // ---------------------------------------------------------------------------
  const handleSelfTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!effectiveSelfFrom || !effectiveSelfTo) {
      notify('You need at least two bank accounts for a self-transfer.', 'error');
      return;
    }
    if (effectiveSelfFrom.id === effectiveSelfTo.id) {
      notify('Choose two different accounts for self-transfer.', 'error');
      return;
    }

    const isMat = selfCurrency === 'MAT';
    const rawAmt = Number(selfAmount);
    const amt = isMat ? roundIonTenths(rawAmt) : rawAmt;
    if (!Number.isFinite(amt) || amt <= 0) {
      notify(`Enter a valid ${isMat ? 'ION' : 'EMR'} amount greater than 0.`, 'error');
      return;
    }
    if (isMat) {
      if ((effectiveSelfFrom.matVaultIon ?? 0) < amt) {
        notify(
          `Insufficient MAT in ${effectiveSelfFrom.docId} (${(effectiveSelfFrom.matVaultIon ?? 0).toFixed(1)} ION available).`,
          'error'
        );
        return;
      }
    } else if ((effectiveSelfFrom.emeraldBalance ?? 0) < amt) {
      notify(
        `Insufficient EMR in ${effectiveSelfFrom.docId} (${(effectiveSelfFrom.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
        'error'
      );
      return;
    }

    const memoClean = selfNote.trim().slice(0, 100);

    const executeSelfTransfer = async () => {
      setBusy(true);
      try {
        const txId = generateBankTxId('UP', 'SELF');
        const timestamp = new Date().toISOString();

        const outTx: BankTransaction = {
          id: `tx_${Date.now()}_sout`,
          txId,
          timestamp,
          type: 'Transfer',
          ...(isMat ? { amountIon: -amt } : { amountEmr: -amt }),
          counterparty: `${effectiveSelfTo.docId} (${effectiveSelfTo.accountLabel || effectiveSelfTo.accountType || 'Account'})`,
          branchCode: effectiveSelfFrom.branchCode,
          note: memoClean || `${isMat ? 'MAT ' : ''}Self-transfer to ${effectiveSelfTo.docId}`,
        };

        const inTx: BankTransaction = {
          id: `tx_${Date.now()}_sin`,
          txId,
          timestamp,
          type: 'Transfer',
          ...(isMat ? { amountIon: amt } : { amountEmr: amt }),
          counterparty: `${effectiveSelfFrom.docId} (${effectiveSelfFrom.accountLabel || effectiveSelfFrom.accountType || 'Account'})`,
          branchCode: effectiveSelfTo.branchCode,
          note: memoClean || `${isMat ? 'MAT ' : ''}Self-transfer from ${effectiveSelfFrom.docId}`,
        };

        if (isMat) {
          await upsertDoc('finance', effectiveSelfFrom.id, {
            matVaultIon: roundIonTenths(Math.max(0, (effectiveSelfFrom.matVaultIon ?? 0) - amt)),
            transactions: [outTx, ...(effectiveSelfFrom.transactions || [])].slice(0, 100),
          });
          await upsertDoc('finance', effectiveSelfTo.id, {
            matVaultIon: roundIonTenths((effectiveSelfTo.matVaultIon ?? 0) + amt),
            transactions: [inTx, ...(effectiveSelfTo.transactions || [])].slice(0, 100),
          });
        } else {
          await upsertDoc('finance', effectiveSelfFrom.id, {
            emeraldBalance: Number(Math.max(0, (effectiveSelfFrom.emeraldBalance ?? 0) - amt).toFixed(2)),
            transactions: [outTx, ...(effectiveSelfFrom.transactions || [])].slice(0, 100),
          });
          await upsertDoc('finance', effectiveSelfTo.id, {
            emeraldBalance: Number(((effectiveSelfTo.emeraldBalance ?? 0) + amt).toFixed(2)),
            transactions: [inTx, ...(effectiveSelfTo.transactions || [])].slice(0, 100),
          });
        }

        const amtLabel = isMat
          ? `${amt.toFixed(1)} ION (${formatMat(amt)})`
          : `${amt.toLocaleString()} EMR`;
        setReceipt({
          txId,
          title: isMat ? 'MAT Self Transfer Complete' : 'Self Transfer Complete',
          amountLabel: amtLabel,
          fromLabel: `${effectiveSelfFrom.docId} · ${effectiveSelfFrom.accountLabel || effectiveSelfFrom.accountType || 'Savings'}`,
          toLabel: `${effectiveSelfTo.docId} · ${effectiveSelfTo.accountLabel || effectiveSelfTo.accountType || 'Account'}`,
          methodLabel: isMat ? 'Internal MAT Transfer' : 'Internal Account Transfer',
          timestamp,
          note: memoClean || undefined,
        });
        setSelfAmount('');
        setSelfNote('');
        notify(`Transferred ${amtLabel} to ${effectiveSelfTo.docId}`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Self transfer failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    const pinHash = effectiveSelfFrom.upiPinSet ? effectiveSelfFrom.upiPinHash : undefined;
    requestAuthOrRun(
      pinHash,
      isMat ? 'Authorize MAT Self Transfer' : 'Authorize Self Transfer',
      `Moving ${isMat ? `${amt.toFixed(1)} ION` : `${amt.toLocaleString()} EMR`} from ${effectiveSelfFrom.docId} to ${effectiveSelfTo.docId}.`,
      'UPI PIN',
      executeSelfTransfer
    );
  };

  // ---------------------------------------------------------------------------
  // 5. Self Currency Exchange (ION <-> EMR · Tiered Fee + Exact-Target Gross-Up)
  // ---------------------------------------------------------------------------
  const handleSelfExchange = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!effectiveExBank) {
      notify('Open a Civic Bank account to exchange currencies.', 'error');
      return;
    }
    const amt = Number(exAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid amount greater than 0.', 'error');
      return;
    }
    if (exQuote.dir === 'MAT_TO_EMR' && (effectiveExBank.matVaultIon ?? 0) < exQuote.sourceDebitIon) {
      notify(
        `Insufficient MAT in ${effectiveExBank.docId}. Need ${exQuote.sourceDebitIon.toFixed(1)} ION (have ${(effectiveExBank.matVaultIon ?? 0).toFixed(1)} ION).`,
        'error'
      );
      return;
    }
    if (exQuote.dir === 'EMR_TO_MAT' && (effectiveExBank.emeraldBalance ?? 0) < exQuote.sourceDebitEmr) {
      notify(
        `Insufficient EMR in ${effectiveExBank.docId}. Need ${exQuote.sourceDebitEmr.toLocaleString()} EMR (have ${(effectiveExBank.emeraldBalance ?? 0).toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    const memoClean = exNote.trim().slice(0, 100);
    const executeExchange = async () => {
      setBusy(true);
      try {
        const txId = generateBankTxId('TR', effectiveExBank.branchCode || 'FX');
        const timestamp = new Date().toISOString();
        const isMatToEmr = exQuote.dir === 'MAT_TO_EMR';
        const nextEmr = isMatToEmr
          ? Number(((effectiveExBank.emeraldBalance ?? 0) + exQuote.targetCreditEmr).toFixed(2))
          : Number(Math.max(0, (effectiveExBank.emeraldBalance ?? 0) - exQuote.sourceDebitEmr).toFixed(2));
        const nextIon = isMatToEmr
          ? roundIonTenths(Math.max(0, (effectiveExBank.matVaultIon ?? 0) - exQuote.sourceDebitIon))
          : roundIonTenths((effectiveExBank.matVaultIon ?? 0) + exQuote.targetCreditIon);

        const exTx: BankTransaction = {
          id: `tx_${Date.now()}_fx`,
          txId,
          timestamp,
          type: 'Exchange',
          ...(isMatToEmr
            ? { amountIon: -exQuote.sourceDebitIon, amountEmr: exQuote.targetCreditEmr }
            : { amountEmr: -exQuote.sourceDebitEmr, amountIon: exQuote.targetCreditIon }),
          counterparty: `Currency Exchange (1 ION = ${exQuote.emrPerIon} EMR)`,
          branchCode: effectiveExBank.branchCode,
          note:
            memoClean ||
            `Self Exchange [${exQuote.tierLabel} · ${exQuote.feePct}%]: ${exQuote.formulaText}`,
        };

        await upsertDoc('finance', effectiveExBank.id, {
          emeraldBalance: nextEmr,
          matVaultIon: nextIon,
          lastMovementAt: timestamp,
          transactions: [exTx, ...(effectiveExBank.transactions || [])].slice(0, 100),
        });

        setReceipt({
          txId,
          title: isMatToEmr ? 'ION → EMR Exchange Complete' : 'EMR → ION Exchange Complete',
          amountLabel: isMatToEmr
            ? `${exQuote.sourceDebitIon.toFixed(1)} ION → +${exQuote.targetCreditEmr.toLocaleString()} EMR`
            : `${exQuote.sourceDebitEmr.toLocaleString()} EMR → +${exQuote.targetCreditIon.toFixed(1)} ION`,
          fromLabel: `${effectiveExBank.docId} · ${effectiveExBank.accountLabel || effectiveExBank.accountType || 'Account'}`,
          toLabel: `${exQuote.feePct}% Tier (${exQuote.tierLabel}) · 1 ION = ${exQuote.emrPerIon} EMR`,
          methodLabel: 'Self Currency Exchange',
          timestamp,
          note: exQuote.formulaText,
        });
        setExAmount('');
        setExNote('');
        notify(
          isMatToEmr
            ? `Exchanged ${exQuote.sourceDebitIon.toFixed(1)} ION → +${exQuote.targetCreditEmr.toLocaleString()} EMR (${exQuote.feePct}% fee)`
            : `Exchanged ${exQuote.sourceDebitEmr.toLocaleString()} EMR → +${exQuote.targetCreditIon.toFixed(1)} ION (${exQuote.feePct}% fee)`,
          'success'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Exchange failed.', 'error');
      } finally {
        setBusy(false);
      }
    };

    const pinHash = effectiveExBank.upiPinSet ? effectiveExBank.upiPinHash : undefined;
    requestAuthOrRun(
      pinHash,
      'Authorize Currency Exchange',
      exQuote.dir === 'MAT_TO_EMR'
        ? `Converting ${exQuote.sourceDebitIon.toFixed(1)} ION → ${exQuote.targetCreditEmr.toLocaleString()} EMR (${exQuote.feePct}% fee).`
        : `Converting ${exQuote.sourceDebitEmr.toLocaleString()} EMR → ${exQuote.targetCreditIon.toFixed(1)} ION (${exQuote.feePct}% fee).`,
      'UPI PIN',
      executeExchange
    );
  };

  const parsedSendAmount = Number(sendAmount) || 0;
  const sendPreviewSource = validateCitizenUpiSource(
    Math.max(0, parsedSendAmount),
    'send',
    sendCurrency
  );
  const pnPreviewSource = matchedPayRequest
    ? validateCitizenUpiSource(Number(matchedPayRequest.amountEmr ?? 0), 'paynum', 'EMR')
    : null;

  const billsBadgeCount = totalBillsCount + myPendingApprovals.length;

  const renderUpiSourcePicker = (
    heading: string,
    tab: 'send' | 'paynum',
    allowCards = true
  ) => {
    const activeKey = tab === 'paynum' ? effectivePayNumSourceKey : effectiveSendSourceKey;
    const savedDefaultKey =
      tab === 'paynum' ? citizen.defaultPayNumSourceKey : citizen.defaultSendSourceKey;
    const tabLabel = tab === 'paynum' ? 'Pay #' : 'Send';
    const isCurrentDefault = Boolean(activeKey && savedDefaultKey === activeKey);
    const setKey = (next: string) => {
      if (tab === 'paynum') setPayNumSourceKey(next);
      else setSendSourceKey(next);
    };
    const saveDefault = (keyToSave: string, label: string) => {
      const patch =
        tab === 'paynum'
          ? { defaultPayNumSourceKey: keyToSave }
          : { defaultSendSourceKey: keyToSave };
      void handleSaveTabDefault(tab, patch, `${tabLabel} tab default set to ${label}.`);
    };

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="block text-xs font-semibold text-slate-700">{heading}</label>
          {activeKey && allowCards && (
            <button
              type="button"
              disabled={savingDefaultKey === tab || isCurrentDefault}
              onClick={() => {
                const bank = resolveBankFromSourceKey(activeKey);
                const card = resolveCardFromSourceKey(activeKey);
                const label = bank
                  ? `${bank.accountLabel || bank.docId}`
                  : card
                    ? `RuPay •••• ${card.cardLast4}`
                    : activeKey;
                saveDefault(activeKey, label);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer disabled:cursor-default ${
                isCurrentDefault
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Star className={`w-3 h-3 ${isCurrentDefault ? 'fill-amber-500 text-amber-600' : ''}`} />
              <span>
                {isCurrentDefault
                  ? `${tabLabel} Default`
                  : savingDefaultKey === tab
                    ? 'Saving...'
                    : `Set as ${tabLabel} Default`}
              </span>
            </button>
          )}
        </div>
        {myBanks.length === 0 && (!allowCards || myRupayCreditCards.length === 0) ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
            {allowCards
              ? 'Open a Civic Bank account or activate a RuPay Credit Card in the Accounts tab to send UPI payments.'
              : 'Open a Civic Bank account to send MAT (ION) bank-to-bank transfers.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {myBanks.map((b) => {
              const key = `bank:${b.id}`;
              const active = activeKey === key;
              const isDef = savedDefaultKey === key;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setKey(key)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-50 border-emerald-700 text-emerald-950'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold flex items-center gap-1.5 min-w-0">
                      <Wallet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span className="truncate">{b.accountLabel || b.accountType || 'Bank Account'}</span>
                      {isDef && (
                        <Star className="w-3 h-3 fill-amber-500 text-amber-600 shrink-0" />
                      )}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0">{b.docId}</span>
                  </div>
                  <p className="text-xs font-mono font-bold mt-1 tabular-nums">
                    {allowCards
                      ? `${(b.emeraldBalance ?? 0).toLocaleString()} EMR`
                      : `${(b.matVaultIon ?? 0).toFixed(1)} ION`}
                  </p>
                </button>
              );
            })}
            {allowCards &&
              myRupayCreditCards.map((c) => {
                const key = `card:${c.id}`;
                const active = activeKey === key;
                const isDef = savedDefaultKey === key;
                const limits = getCardLimits(c);
                const avail = Math.max(
                  0,
                  (c.creditLimitEmr ?? limits.bankSpendingLimitEmr) - (c.creditUsedEmr ?? 0)
                );
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setKey(key)}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-50 border-emerald-700 text-emerald-950'
                        : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold flex items-center gap-1.5 min-w-0">
                        <CreditCard className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span className="truncate">RuPay Credit UPI •••• {c.cardLast4}</span>
                        {isDef && (
                          <Star className="w-3 h-3 fill-amber-500 text-amber-600 shrink-0" />
                        )}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">{c.docId}</span>
                    </div>
                    <p className="text-xs font-mono font-bold mt-1 tabular-nums">
                      {avail.toLocaleString()} EMR credit avail.
                    </p>
                  </button>
                );
              })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher (hidden when embedded in Bills menu) */}
      {viewScope !== 'bills' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              Pay &amp; Transfer
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {viewScope === 'pay'
                ? 'Send UPI or RuPay Credit payments, pay Payment Numbers & Dynamic QR, manage Quick Pay, self-transfer, or exchange'
                : 'Send UPI or RuPay Credit payments, pay Payment Numbers & Dynamic QR, manage Quick Pay, and settle bills'}
            </p>
          </div>

          {/* Clean Segmented Mode Tabs */}
          <div
            className={`inline-grid ${
              viewScope === 'pay' ? 'grid-cols-5' : 'grid-cols-6'
            } bg-white border border-slate-200 rounded-xl p-1 gap-1 self-start sm:self-auto w-full sm:w-auto overflow-x-auto`}
          >
            <button
              type="button"
              onClick={() => setMode('send')}
              className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                mode === 'send'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('paynum')}
              className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                mode === 'paynum'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Hash className="w-3.5 h-3.5" />
              <span>Pay #{incomingPayRequests.length > 0 ? ` (${incomingPayRequests.length})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('quickpay')}
              className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                mode === 'quickpay'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Nfc className="w-3.5 h-3.5" />
              <span>Quick Pay</span>
            </button>
            {viewScope !== 'pay' && (
              <button
                type="button"
                onClick={() => setMode('bills')}
                className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                  mode === 'bills'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Bills{billsBadgeCount > 0 ? ` (${billsBadgeCount})` : ''}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMode('self')}
              className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                mode === 'self'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Self</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('exchange')}
              className={`min-h-[40px] px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                mode === 'exchange'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Exchange</span>
            </button>
          </div>
        </div>
      )}

      {/* Payment Confirmation Receipt */}
      {receipt && (
        <div className="bg-emerald-50/90 border border-emerald-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <p className="text-sm font-bold text-emerald-950">{receipt.title}</p>
                <span className="text-xs font-mono font-semibold text-emerald-800">
                  {receipt.txId}
                </span>
              </div>
              <p className="text-base font-bold font-mono tabular-nums text-emerald-900">
                {receipt.amountLabel}
              </p>
              <p className="text-xs text-emerald-900/80">
                {receipt.fromLabel} → {receipt.toLabel} · {receipt.methodLabel}
              </p>
              {receipt.note && (
                <p className="text-xs text-emerald-800/80">Note: {receipt.note}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCopy(receipt.txId, 'Receipt ID')}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-white border border-emerald-200 hover:bg-emerald-100/60 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy ID</span>
            </button>
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main 12-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Focal Payment Workspace (7 cols on desktop, full width when embedded in Bills) */}
        <div className={viewScope === 'bills' ? 'lg:col-span-12 space-y-5' : 'lg:col-span-7 space-y-5'}>
          {mode === 'send' && (
            <form
              onSubmit={(e) => void handleSendSubmit(e)}
              className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xs"
            >
              {/* Currency Selector: EMR vs MAT (ION Bank-to-Bank Only) */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <span className="text-xs font-semibold text-slate-700">Transfer Currency</span>
                <div className="inline-flex bg-slate-100 border border-slate-200 rounded-lg p-0.5">
                  <button
                    type="button"
                    onClick={() => setSendCurrency('EMR')}
                    className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                      sendCurrency === 'EMR'
                        ? 'bg-white text-emerald-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Emeralds (EMR)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSendCurrency('MAT');
                      if (effectiveSendSourceKey.startsWith('card:') && myBanks[0]) {
                        setSendSourceKey(`bank:${myBanks[0].id}`);
                      }
                    }}
                    className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                      sendCurrency === 'MAT'
                        ? 'bg-white text-indigo-800 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    MAT (ION · Bank Only)
                  </button>
                </div>
              </div>

              {renderUpiSourcePicker(
                sendCurrency === 'MAT'
                  ? 'Pay From (Bank Account Only — No Card-to-Bank for MAT)'
                  : 'Pay From (Your Bank Account or RuPay Credit UPI)',
                'send',
                sendCurrency !== 'MAT'
              )}

              {/* Recipient */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Pay To (UPI ID, Minecraft Username, or CZ ID)
                </label>
                <input
                  type="text"
                  required
                  value={recipientQuery}
                  onChange={(e) => setRecipientQuery(e.target.value)}
                  placeholder="e.g. alex@civicpay, SteveMC, or CZ-0001"
                  autoComplete="off"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />

                {/* Live Recipient Verification */}
                {recipientQuery.trim().length >= 2 && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                      resolvedRecipient
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                        : 'bg-amber-50/70 border-amber-200 text-amber-900'
                    }`}
                  >
                    <UserCheck
                      className={`w-4 h-4 shrink-0 ${
                        resolvedRecipient ? 'text-emerald-700' : 'text-amber-600'
                      }`}
                    />
                    {resolvedRecipient ? (
                      <span className="truncate">
                        {resolvedRecipient.isBusiness && resolvedRecipient.businessName ? (
                          <>
                            Verified Business:{' '}
                            <strong className="text-emerald-900">
                              {resolvedRecipient.businessName}
                            </strong>{' '}
                            · Owner:{' '}
                            {resolvedRecipient.owner?.username ||
                              resolvedRecipient.bank.citizenDocId}{' '}
                            · {resolvedRecipient.bank.docId} (Business) ·{' '}
                            {resolvedRecipient.matchedVia}
                          </>
                        ) : (
                          <>
                            Verified:{' '}
                            <strong>
                              {resolvedRecipient.owner?.username ||
                                resolvedRecipient.bank.citizenDocId}
                            </strong>{' '}
                            · {resolvedRecipient.bank.docId} (
                            {resolvedRecipient.bank.accountType || 'Savings'}) ·{' '}
                            {resolvedRecipient.matchedVia}
                          </>
                        )}
                      </span>
                    ) : (
                      <span>
                        No matching UPI ID or citizen bank account found yet.
                      </span>
                    )}
                  </div>
                )}

                {/* Quick Recent Payees */}
                {recentPayees.length > 0 && (
                  <div className="pt-1 space-y-1.5">
                    <p className="text-xs font-medium text-slate-500">Quick Pay</p>
                    <div className="flex flex-wrap gap-2">
                      {recentPayees.map((p) => {
                        const selected =
                          recipientQuery.trim().toLowerCase() ===
                          p.handle.toLowerCase();
                        return (
                          <button
                            key={p.handle}
                            type="button"
                            onClick={() => setRecipientQuery(p.handle)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span className="block text-xs font-semibold leading-tight">
                              {p.label}
                            </span>
                            <span className="block text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                              {p.handle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Hero Amount Input */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Amount ({sendCurrency === 'MAT' ? 'ION' : 'EMR'})
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={sendCurrency === 'MAT' ? '0.1' : '0.01'}
                    step={sendCurrency === 'MAT' ? '0.1' : 'any'}
                    required
                    inputMode="decimal"
                    value={sendAmount}
                    onChange={(e) => setSendAmount(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[56px] pl-4 pr-16 py-3 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-mono font-bold text-slate-500">
                    {sendCurrency === 'MAT' ? 'ION' : 'EMR'}
                  </span>
                </div>
                {sendCurrency === 'MAT' && parsedSendAmount > 0 && (
                  <p className="text-[11px] font-mono text-indigo-800">
                    {formatDecimalIonBreakdown(parsedSendAmount)} · ≈{' '}
                    {ionToEmr(parsedSendAmount, emrPerIon).toLocaleString()} EMR
                  </p>
                )}

                {/* Quick Amount Increment Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {(sendCurrency === 'MAT' ? [1, 5, 10, 50, 100] : QUICK_EMR_AMOUNTS).map((inc) => (
                    <button
                      key={inc}
                      type="button"
                      onClick={() =>
                        setSendAmount(String(Number((parsedSendAmount + inc).toFixed(2))))
                      }
                      className="min-h-[38px] px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer tabular-nums"
                    >
                      +{inc}
                    </button>
                  ))}
                  {sendAmount && (
                    <button
                      type="button"
                      onClick={() => setSendAmount('')}
                      className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {parsedSendAmount > 0 && !sendPreviewSource.ok && (
                  <p className="text-xs font-mono text-red-700 font-medium">
                    {sendPreviewSource.error}
                  </p>
                )}
              </div>

              {/* Optional Memo */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Note <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={sendNote}
                  onChange={(e) => setSendNote(e.target.value)}
                  placeholder="Shop purchase, rent, trade..."
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>

              <CollapsibleBillItemsEditor
                items={sendItems}
                onChange={handleSendItemsChange}
                emrPerIon={emrPerIon}
                toggleLabel="Add Billing Items (only if buying/selling)"
                title="Payment Billing Items"
              />

              {/* Primary CTA */}
              <div className="pt-1 space-y-2">
                <button
                  type="submit"
                  disabled={
                    busy ||
                    !resolvedRecipient ||
                    parsedSendAmount <= 0 ||
                    !sendPreviewSource.ok
                  }
                  className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {busy
                      ? 'Processing Payment...'
                      : parsedSendAmount > 0 && sendPreviewSource.ok
                        ? `Pay ${sendCurrency === 'MAT' ? `${roundIonTenths(parsedSendAmount).toFixed(1)} ION` : `${parsedSendAmount.toLocaleString()} EMR`} (${sendPreviewSource.methodLabel})`
                        : 'Pay Now'}
                  </span>
                </button>
                <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    Instant Bank UPI &amp; RuPay Credit UPI · 0% tax on UPI &amp; RuPay transfers
                  </span>
                </p>
              </div>
            </form>
          )}

          {/* PAY # / DYNAMIC UPI REQUEST & QR MODE */}
          {mode === 'paynum' && (
            <div className="space-y-5">
              {/* Incoming Payment Requests sent to this CZ's UPI ID */}
              {incomingPayRequests.length > 0 && (
                <div className="bg-amber-50/80 border border-amber-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Hash className="w-4 h-4 text-amber-800" />
                      <h2 className="text-sm font-bold text-amber-950">
                        Incoming UPI Payment Requests ({incomingPayRequests.length})
                      </h2>
                    </div>
                    <span className="text-[11px] text-amber-800">Tap to pay</span>
                  </div>
                  <div className="space-y-2.5">
                    {incomingPayRequests.map((req) => (
                      <div
                        key={req.id}
                        className="bg-white border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">
                            {req.payeeName || req.merchantName || req.citizenDocId} ·{' '}
                            <span className="font-mono text-emerald-700">
                              {(req.amountEmr ?? 0).toLocaleString()} EMR
                            </span>
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            Pay # {formatPaymentNumberDisplay(req.paymentNumber || req.docId)}
                            {req.payeeUpiId ? ` · To ${req.payeeUpiId}` : ''}
                          </p>
                          {req.paymentNote && (
                            <p className="text-xs text-slate-600 mt-0.5">{req.paymentNote}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setPnLookupQuery(req.paymentNumber || req.docId)}
                          className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Review &amp; Pay
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Pay by Payment Number */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Pay a Payment Number &amp; UPI Request
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enter the seller or Government Agent&apos;s random 8-digit Payment Number (or PN- code) to verify amount &amp; note, then pay from Bank Account or RuPay Credit UPI
                  </p>
                </div>

                <input
                  type="text"
                  value={pnLookupQuery}
                  onChange={(e) => setPnLookupQuery(e.target.value)}
                  placeholder="Enter 8-digit Payment Number (e.g. 4829 1034 or PN-48291034)..."
                  className="w-full min-h-[48px] px-4 py-2.5 text-lg font-mono tracking-wider bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                />

                {pnLookupQuery.trim() && !matchedPayRequest && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                    No Payment Number found matching &ldquo;{pnLookupQuery.trim()}&rdquo;. Check the 8 digits with the seller.
                  </p>
                )}

                {matchedPayRequest && (
                  <form onSubmit={(e) => void handlePayPaymentNumber(e)} className="space-y-4 pt-1">
                    <DynamicUpiQrCard
                      request={matchedPayRequest}
                      onCopy={(val, label) => handleCopy(val, label)}
                    />

                    {matchedPayRequest.status === 'Pending' && (() => {
                      const linkedReqBill = bills.find((b) => b.txId === matchedPayRequest.docId);
                      return (
                        <>
                          {linkedReqBill && linkedReqBill.items.length > 0 && (
                            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-800">
                                  Billed Items ({linkedReqBill.docId})
                                </span>
                                <span className="text-[11px] font-mono font-bold text-emerald-700">
                                  {formatPriceValue(linkedReqBill.totalEmr)} EMR
                                </span>
                              </div>
                              <div className="space-y-1">
                                {linkedReqBill.items.map((it) => (
                                  <div
                                    key={it.id}
                                    className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                                  >
                                    <span className="truncate">
                                      {it.qty}× {it.name}
                                      {it.sizeOption ? ` (${it.sizeOption})` : ''}
                                    </span>
                                    <span className="font-mono shrink-0">
                                      {formatPriceValue(it.totalEmr)} EMR
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          <CollapsibleBillItemsEditor
                            items={pnPayerItems}
                            onChange={setPnPayerItems}
                            emrPerIon={emrPerIon}
                            toggleLabel={
                              linkedReqBill
                                ? 'Override / Add Billing Items (optional)'
                                : 'Billing Items (optional)'
                            }
                            title="Payment # Billing Items"
                          />

                          {renderUpiSourcePicker('Pay Request From (Your Bank Account or RuPay Credit UPI)', 'paynum')}

                          {pnPreviewSource && !pnPreviewSource.ok && (
                            <p className="text-xs font-mono text-red-700 font-medium">
                              {pnPreviewSource.error}
                            </p>
                          )}

                          <button
                            type="submit"
                            disabled={busy || !pnPreviewSource?.ok}
                            className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                          >
                          <Hash className="w-4 h-4" />
                          <span>
                            {busy
                              ? 'Paying Request...'
                              : `Pay ${(matchedPayRequest.amountEmr ?? 0).toLocaleString()} EMR for # ${formatPaymentNumberDisplay(matchedPayRequest.paymentNumber || matchedPayRequest.docId)}`}
                          </span>
                          </button>
                        </>
                      );
                    })()}
                  </form>
                )}
              </div>

              {/* Create Your Own Payment Number (Act as Seller & Send Request to a UPI ID) */}
              {myBanks.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Create Payment Number &amp; Request Money
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Generate a random Payment Number with your fixed amount &amp; note, and optionally push it to a buyer&apos;s UPI ID (released once paid or cancelled)
                    </p>
                  </div>

                  <form onSubmit={(e) => void handleCreateOwnPaymentNumber(e)} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Amount to Receive (EMR)
                        </label>
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          required
                          value={pnCreateAmount}
                          onChange={(e) => setPnCreateAmount(e.target.value)}
                          placeholder="150"
                          className="w-full min-h-[42px] px-3 py-2 text-sm font-mono font-bold bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Deposit Into Account
                        </label>
                        <select
                          value={effectiveReceiveBank?.id || ''}
                          onChange={(e) => setPnCreateReceiveBankId(e.target.value)}
                          className="w-full min-h-[42px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        >
                          {myBanks.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.docId} · {b.upiIds?.[0] || b.accountLabel || b.accountType}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Seller Note / Order Details
                        </label>
                        <input
                          type="text"
                          maxLength={160}
                          value={pnCreateNote}
                          onChange={(e) => setPnCreateNote(e.target.value)}
                          placeholder="e.g. Diamond Armor set, shop split..."
                          className="w-full min-h-[42px] px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Send to Payer UPI ID <span className="font-normal text-slate-400">(optional)</span>
                        </label>
                        <input
                          type="text"
                          maxLength={80}
                          value={pnCreateTargetUpi}
                          onChange={(e) => setPnCreateTargetUpi(e.target.value)}
                          placeholder="payer@civicpay or MC username / CZ..."
                          className="w-full min-h-[42px] px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-xl"
                        />
                      </div>
                    </div>

                    <CollapsibleBillItemsEditor
                      items={pnCreateItems}
                      onChange={handlePnCreateItemsChange}
                      emrPerIon={emrPerIon}
                      toggleLabel="Add Billing Items (only if buying/selling)"
                      title="Payment Request Billing Items"
                    />

                    <button
                      type="submit"
                      disabled={busy || !(Number(pnCreateAmount) > 0)}
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Hash className="w-4 h-4" />
                      <span>Generate Payment Number</span>
                    </button>
                  </form>

                  {myCreatedPayRequests.length > 0 && (
                    <div className="space-y-3 pt-3 border-t border-slate-100">
                      <p className="text-xs font-bold text-slate-700">
                        Your Created Payment Numbers ({myCreatedPayRequests.length})
                      </p>
                      <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
                        {myCreatedPayRequests.slice(0, 6).map((pr) => (
                          <DynamicUpiQrCard
                            key={pr.id}
                            request={pr}
                            onCopy={(val, label) => handleCopy(val, label)}
                            onCancel={
                              pr.status === 'Pending'
                                ? () => void handleCancelOwnPaymentNumber(pr)
                                : undefined
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'quickpay' && <QuickPayCustomerPanel citizen={citizen} />}

          {mode === 'bills' && (
            <div className="space-y-5">
              {/* Flexible Payment Source for Card Bills, Taxes & Queue Priority */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                <FlexiblePaymentSelector
                  subjectCitizen={citizen}
                  amountEmr={0}
                  selection={billFlexSelection}
                  onChange={(next) => {
                    setBillFlexSelection(next);
                    if (next.bankId) setBillPayBankId(next.bankId);
                  }}
                  bankAccounts={bankAccounts}
                  allowCash={false}
                  allowMatVault={false}
                  title="Pay Bills & Queue Priority From (Your Bank Account)"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-slate-600 font-medium">Default Tax Currency:</span>
                    <select
                      value={citizen.defaultBillsTaxCurrency || 'EMR'}
                      onChange={(e) => {
                        const val = e.target.value as 'EMR' | 'MAT';
                        void handleSaveTabDefault(
                          'bills_cur',
                          { defaultBillsTaxCurrency: val },
                          `Bills default tax currency set to ${val === 'MAT' ? 'MAT Vault' : 'EMR (Bank Account)'}.`
                        );
                      }}
                      className="px-2 py-1 text-[11px] font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                    >
                      <option value="EMR">EMR (Bank Account)</option>
                      <option value="MAT">MAT Vault</option>
                    </select>
                  </div>
                  {(() => {
                    const currentBillsBankId =
                      billFlexSelection.bankId || effectiveBillBank?.id || '';
                    const isDefBills = Boolean(
                      currentBillsBankId &&
                        citizen.defaultBillsBankAccountId === currentBillsBankId
                    );
                    const bankObj = myBanks.find((b) => b.id === currentBillsBankId);
                    return currentBillsBankId ? (
                      <button
                        type="button"
                        disabled={savingDefaultKey === 'bills' || isDefBills}
                        onClick={() =>
                          void handleSaveTabDefault(
                            'bills',
                            { defaultBillsBankAccountId: currentBillsBankId },
                            `Bills tab default bank set to ${bankObj?.accountLabel || bankObj?.docId || currentBillsBankId}.`
                          )
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer disabled:cursor-default ${
                          isDefBills
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Star className={`w-3 h-3 ${isDefBills ? 'fill-amber-500 text-amber-600' : ''}`} />
                        <span>
                          {isDefBills
                            ? 'Bills Default Bank'
                            : savingDefaultKey === 'bills'
                              ? 'Saving...'
                              : 'Set as Bills Default Bank'}
                        </span>
                      </button>
                    ) : null;
                  })()}
                </div>
              </div>

              {/* Priority Approval Queue Boost */}
              <div className="bg-white border border-amber-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-700" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Priority Approval Queue Boost
                    </h2>
                  </div>
                  <span className="text-xs font-mono text-amber-800">
                    {myPendingApprovals.length} pending
                  </span>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Choose Your Pending Doc or Enter Any Pending Doc ID
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {myPendingApprovals.length > 0 && (
                      <select
                        value={targetBoostApproval?.id || ''}
                        onChange={(e) => {
                          const found = sortedPendingApprovals.find((a) => a.id === e.target.value);
                          if (found) setBoostDocQuery(found.targetDocId);
                        }}
                        className="min-h-[40px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                      >
                        {myPendingApprovals.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.targetDocId} ({a.docType}) — Priority {a.priorityFeeIon ?? 0} ION
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={boostDocQuery}
                      onChange={(e) => setBoostDocQuery(e.target.value)}
                      placeholder="Doc ID to boost (e.g. TR-..., PL-...)"
                      className="min-h-[40px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>

                {targetBoostApproval ? (
                  <div className="space-y-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          {targetBoostApproval.targetDocId} · {targetBoostApproval.docType}
                        </span>
                        <span className="font-mono font-semibold text-amber-800">
                          Queue #{sortedPendingApprovals.findIndex((x) => x.id === targetBoostApproval.id) + 1} · Current Priority +{targetBoostApproval.priorityFeeIon ?? 0} ION
                        </span>
                      </div>
                      <p className="text-slate-600">{targetBoostApproval.summary}</p>
                    </div>

                    <PriorityTierPicker
                      tier={boostTier}
                      customIon={boostCustomIon}
                      emrPerIon={emrPerIon}
                      onChangeTier={setBoostTier}
                      onChangeCustomIon={setBoostCustomIon}
                    />

                    <button
                      type="button"
                      disabled={busy || boostTier === 'Standard'}
                      onClick={() => void handleBoostApprovalPriority()}
                      className="w-full min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-40 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>
                        {boostTier === 'Standard'
                          ? 'Select Express, Urgent, or Custom Bid to Boost'
                          : `Pay Extra Priority Fee for ${targetBoostApproval.targetDocId}`}
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    No pending approvals found. Enter any pending Doc ID above to pay extra and move it to the top of the Gov approval list.
                  </p>
                )}
              </div>

              {/* Credit Card Dues */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-700" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Credit Card Bills
                    </h2>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    Total due: {totalCreditDue.toLocaleString()} EMR
                  </span>
                </div>

                {myCreditCardsWithDue.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    No outstanding credit card dues right now.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {myCreditCardsWithDue.map((card) => {
                      const interestInfo = calculateMonthlyCreditCardInterest(card);
                      const principal = card.creditUsedEmr ?? 0;
                      const accruedInt = interestInfo.accruedInterestEmr;
                      const due = interestInfo.totalDueEmr;
                      const limit = card.creditLimitEmr ?? 0;
                      const pct = limit > 0 ? Math.min(100, Math.round((principal / limit) * 100)) : 0;
                      const customVal = cardPayAmounts[card.id] ?? '';

                      return (
                        <div key={card.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {card.cardNetwork} Credit •••• {card.cardLast4}
                              </p>
                              <p className="text-xs font-mono text-slate-500">
                                {card.docId} · Limit {limit.toLocaleString()} EMR · {pct}% used ·{' '}
                                {interestInfo.ratePct}%/mo auto interest
                              </p>
                              {accruedInt > 0 && (
                                <p className="text-[11px] font-mono text-amber-700 mt-0.5">
                                  Principal {principal.toLocaleString()} EMR + Auto Interest ({interestInfo.ratePct}%){' '}
                                  {accruedInt.toLocaleString()} EMR
                                </p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                                {due.toLocaleString()} EMR
                              </p>
                              <p className="text-[11px] text-slate-500">Total balance due</p>
                            </div>
                          </div>

                          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-700 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <input
                              type="number"
                              min="0.01"
                              max={due}
                              step="any"
                              value={customVal}
                              onChange={(e) =>
                                setCardPayAmounts((prev) => ({
                                  ...prev,
                                  [card.id]: e.target.value,
                                }))
                              }
                              placeholder={`Full due (${due.toLocaleString()} EMR)`}
                              className="flex-1 min-w-0 min-h-[42px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePayCardBill(card)}
                              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl cursor-pointer whitespace-nowrap"
                            >
                              {customVal.trim() ? `Pay ${Number(customVal).toLocaleString()} EMR` : 'Pay Full Due'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Unpaid Government Taxes */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-emerald-700" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Government Tax Bills
                    </h2>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {myUnpaidTaxes.length} unpaid
                  </span>
                </div>

                {myUnpaidTaxes.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    All government tax bills are paid.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {myUnpaidTaxes.map((tax) => {
                      const amountIon = tax.amountIon ?? 0;
                      const amountEmr = ionToEmr(amountIon, emrPerIon);
                      const chosenCur =
                        taxPayCurrency[tax.id] || citizen.defaultBillsTaxCurrency || 'EMR';

                      return (
                        <div
                          key={tax.id}
                          className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-slate-900">
                              {tax.category || 'Civic'} Tax ·{' '}
                              <span className="font-mono text-slate-700">{tax.docId}</span>
                            </p>
                            <p className="text-xs font-mono tabular-nums text-slate-500">
                              {amountEmr.toLocaleString()} EMR · {formatMat(amountIon)}
                              {tax.linkedPlotDocId ? ` · Plot ${tax.linkedPlotDocId}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <select
                              value={chosenCur}
                              onChange={(e) =>
                                setTaxPayCurrency((prev) => ({
                                  ...prev,
                                  [tax.id]: e.target.value as 'EMR' | 'MAT',
                                }))
                              }
                              className="min-h-[42px] px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl"
                            >
                              <option value="EMR">EMR (Bank Account)</option>
                              <option value="MAT">MAT Vault</option>
                            </select>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handlePayTax(tax)}
                              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl cursor-pointer whitespace-nowrap"
                            >
                              Pay Tax
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === 'self' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
              {myBanks.length < 2 ? (
                <div className="py-6 text-center space-y-2">
                  <ArrowLeftRight className="w-6 h-6 text-slate-400 mx-auto" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Only One Bank Account Linked
                  </h2>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Open a second account (Savings, Current, or Business) to transfer EMR instantly between your own accounts.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSelfTransfer} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">
                        Transfer Between Your Accounts
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Instant internal EMR or MAT (ION) movement with zero fees
                      </p>
                    </div>
                    <div className="inline-flex bg-slate-100 border border-slate-200 rounded-lg p-0.5">
                      <button
                        type="button"
                        onClick={() => setSelfCurrency('EMR')}
                        className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          selfCurrency === 'EMR'
                            ? 'bg-white text-emerald-800 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        EMR
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelfCurrency('MAT')}
                        className={`px-3 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                          selfCurrency === 'MAT'
                            ? 'bg-white text-indigo-800 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        MAT (ION)
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        From Account
                      </label>
                      <select
                        value={effectiveSelfFrom?.id || ''}
                        onChange={(e) => setSelfFromId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                      >
                        {myBanks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.docId} · {b.accountLabel || b.accountType} (
                            {selfCurrency === 'MAT'
                              ? `${(b.matVaultIon ?? 0).toFixed(1)} ION`
                              : `${(b.emeraldBalance ?? 0).toLocaleString()} EMR`}
                            )
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        To Account
                      </label>
                      <select
                        value={effectiveSelfTo?.id || ''}
                        onChange={(e) => setSelfToId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                      >
                        {myBanks
                          .filter((b) => b.id !== effectiveSelfFrom?.id)
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.docId} · {b.accountLabel || b.accountType} (
                              {selfCurrency === 'MAT'
                                ? `${(b.matVaultIon ?? 0).toFixed(1)} ION`
                                : `${(b.emeraldBalance ?? 0).toLocaleString()} EMR`}
                              )
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount ({selfCurrency === 'MAT' ? 'ION' : 'EMR'})
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={selfCurrency === 'MAT' ? '0.1' : '0.01'}
                        step={selfCurrency === 'MAT' ? '0.1' : 'any'}
                        required
                        inputMode="decimal"
                        value={selfAmount}
                        onChange={(e) => setSelfAmount(e.target.value)}
                        placeholder="0"
                        className="w-full min-h-[52px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                        {selfCurrency === 'MAT' ? 'ION' : 'EMR'}
                      </span>
                    </div>
                    {selfCurrency === 'MAT' && Number(selfAmount) > 0 && (
                      <p className="text-[11px] font-mono text-indigo-800">
                        {formatDecimalIonBreakdown(Number(selfAmount))}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Note <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={selfNote}
                      onChange={(e) => setSelfNote(e.target.value)}
                      placeholder="Move to business float, savings top-up..."
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                    />
                  </div>

                  <p className="text-[11px] text-slate-500">
                    Internal transfers between your own bank accounts do not generate a bill.
                  </p>

                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !effectiveSelfFrom ||
                      !effectiveSelfTo ||
                      Number(selfAmount) <= 0
                    }
                    className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                    <span>
                      {busy
                        ? 'Transferring...'
                        : selfCurrency === 'MAT'
                        ? 'Transfer MAT (ION) Now'
                        : 'Transfer Now'}
                    </span>
                  </button>
                </form>
              )}
            </div>
          )}

          {mode === 'exchange' && (
            <form
              onSubmit={handleSelfExchange}
              className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xs"
            >
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Self Currency Exchange (ION ↔ EMR)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Rate: 1 ION = {emrPerIon.toLocaleString()} EMR · Automatic tiered exchange fee
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Bank Account
                </label>
                <select
                  value={effectiveExBank?.id || ''}
                  onChange={(e) => setExBankId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {myBanks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.docId} · {b.accountLabel || b.accountType} ({(b.emeraldBalance ?? 0).toLocaleString()} EMR · {(b.matVaultIon ?? 0).toFixed(1)} ION)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">Direction</label>
                  <select
                    value={exDir}
                    onChange={(e) => setExDir(e.target.value as CurrencyExchangeDir)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                  >
                    <option value="MAT_TO_EMR">MAT (ION) → Emeralds (EMR)</option>
                    <option value="EMR_TO_MAT">Emeralds (EMR) → MAT (ION)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">Calculation Mode</label>
                  <select
                    value={exMode}
                    onChange={(e) => setExMode(e.target.value as CurrencyExchangeMode)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                  >
                    <option value="spend">
                      Convert Exact {exDir === 'MAT_TO_EMR' ? 'ION' : 'EMR'} I Have
                    </option>
                    <option value="receive">
                      Receive Exact {exDir === 'MAT_TO_EMR' ? 'EMR' : 'ION'} (Auto-Add Tax)
                    </option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  {exMode === 'spend'
                    ? `Amount to Convert (${exDir === 'MAT_TO_EMR' ? 'ION' : 'EMR'})`
                    : `Exact Target Wanted (${exDir === 'MAT_TO_EMR' ? 'EMR' : 'ION'})`}
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    required
                    inputMode="decimal"
                    value={exAmount}
                    onChange={(e) => setExAmount(e.target.value)}
                    placeholder={exMode === 'receive' ? '100000' : '0'}
                    className="w-full min-h-[52px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                    {(exMode === 'spend') === (exDir === 'MAT_TO_EMR') ? 'ION' : 'EMR'}
                  </span>
                </div>
              </div>

              {Number(exAmount) > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-700">
                      Tier Applied: {exQuote.tierLabel}
                    </span>
                    <span className="font-mono font-bold text-emerald-800">
                      {exQuote.feePct}% Fee
                    </span>
                  </div>
                  <p className="font-mono text-slate-800">{exQuote.formulaText}</p>
                  <div className="pt-2 border-t border-slate-200 grid grid-cols-2 gap-3">
                    <div>
                      <span className="text-[11px] text-slate-500 block">You Pay (Deducted)</span>
                      <span className="font-mono font-bold text-red-700">
                        {exDir === 'MAT_TO_EMR'
                          ? `-${exQuote.sourceDebitIon.toFixed(1)} ION`
                          : `-${exQuote.sourceDebitEmr.toLocaleString()} EMR`}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">You Receive (Credited)</span>
                      <span className="font-mono font-bold text-emerald-700">
                        {exDir === 'MAT_TO_EMR'
                          ? `+${exQuote.targetCreditEmr.toLocaleString()} EMR`
                          : `+${exQuote.targetCreditIon.toFixed(1)} ION`}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-700">
                  Self-Exchange Fee Tiers (EMR ↔ ION)
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] font-mono">
                  {EXCHANGE_FEE_TIERS.map((t) => {
                    const active = Number(exAmount) > 0 && exQuote.feePct === t.feePct;
                    return (
                      <div
                        key={t.label}
                        className={`px-2 py-1 rounded border flex items-center justify-between gap-1 ${
                          active
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-900 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-600'
                        }`}
                      >
                        <span className="truncate">{t.label}</span>
                        <span>{t.feePct}%</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Note <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={exNote}
                  onChange={(e) => setExNote(e.target.value)}
                  placeholder="Exchange memo..."
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                />
              </div>

              <button
                type="submit"
                disabled={busy || !effectiveExBank || Number(exAmount) <= 0}
                className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>
                  {busy
                    ? 'Converting...'
                    : Number(exAmount) > 0
                    ? exDir === 'MAT_TO_EMR'
                      ? `Convert ${exQuote.sourceDebitIon.toFixed(1)} ION → ${exQuote.targetCreditEmr.toLocaleString()} EMR`
                      : `Convert ${exQuote.sourceDebitEmr.toLocaleString()} EMR → ${exQuote.targetCreditIon.toFixed(1)} ION`
                    : 'Convert Currency'}
                </span>
              </button>
            </form>
          )}
        </div>

        {/* Side Column: Snapshot + Recent Payments (5 cols on desktop) */}
        {viewScope !== 'bills' && (
        <div className="lg:col-span-5 space-y-5">
          {/* Compact Balance & Dues Strip */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-500">Available to Spend</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                  {totalEmr.toLocaleString()} EMR
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold text-slate-500">MAT Vault</p>
                <p className="text-base font-bold font-mono tabular-nums text-indigo-800">
                  {totalMatIon.toFixed(1)} ION
                </p>
              </div>
            </div>
            <div className="pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-slate-500">RuPay Credit Avail.</p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                  {myRupayCreditCards
                    .reduce(
                      (s, c) =>
                        s + Math.max(0, (c.creditLimitEmr ?? 0) - (c.creditUsedEmr ?? 0)),
                      0
                    )
                    .toLocaleString()}{' '}
                  EMR
                </p>
              </div>
              <div>
                <p className="text-slate-500">Bills &amp; Dues</p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                  {(totalCreditDue + totalUnpaidTaxEmr).toLocaleString()} EMR
                </p>
              </div>
            </div>
          </div>

          {/* Searchable Recent Payments */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Recent Payments</h2>
              <span className="text-xs font-mono text-slate-500">
                {paymentHistory.length} total
              </span>
            </div>

            <FindBar
              value={historySearch}
              onChange={setHistorySearch}
              placeholder="Find receipt ID, payee, UPI ID..."
              matchCount={filteredHistory.length}
              totalCount={paymentHistory.length}
              compact
            />

            {filteredHistory.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No payment transactions match your search.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto pr-1">
                {filteredHistory.map((tx) => {
                  const amt = tx.amountEmr ?? 0;
                  const isIncoming = amt > 0;
                  const canRepeat =
                    !isIncoming &&
                    (tx.type === 'UPIPayment' || tx.type === 'CreditCardUPI') &&
                    Boolean(tx.upiId || tx.counterparty);
                  const disputePolicy = evaluateTransactionDisputePolicy(
                    tx,
                    myCards,
                    merchants
                  );

                  return (
                    <div
                      key={`${tx.accountDocId}_${tx.id}`}
                      className="py-3 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                            isIncoming
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isIncoming ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {tx.counterparty || tx.type}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {tx.note}
                          </p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                            {tx.txId || tx.type} · {tx.accountDocId}
                          </p>
                          {tx.refunded || tx.disputeStatus === 'Refunded' ? (
                            <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                              Refunded
                            </p>
                          ) : tx.disputeStatus === 'Pending' ? (
                            <p className="text-[11px] font-semibold text-amber-700 mt-0.5">
                              Fraud Dispute Pending
                            </p>
                          ) : tx.type === 'QuickPay' && amt < 0 ? (
                            <p className="text-[11px] text-amber-700 mt-0.5">
                              Quick Pay: Non-refundable unless merchant fraud proven
                            </p>
                          ) : disputePolicy.canOpenDispute && amt < 0 ? (
                            <p className="text-[11px] text-blue-700 mt-0.5">
                              Fraud reportable in Accounts ledger (≥10% limit)
                            </p>
                          ) : null}
                          {(() => {
                            const srcBank = myBanks.find((b) => b.docId === tx.accountDocId);
                            if (!srcBank) return null;
                            const linkedBill = bills.find(
                              (b) =>
                                (tx.billDocId && b.docId === tx.billDocId) ||
                                (tx.txId && b.txId === tx.txId)
                            );
                            const showViewBill = isBuySellTransaction({ tx, linkedBill });
                            return (
                              <div className="flex flex-wrap items-center gap-3 mt-0.5">
                                {showViewBill && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setActiveBillModal(
                                        linkedBill ||
                                          buildSyntheticBillFromTx({
                                            tx,
                                            bank: srcBank,
                                            citizen,
                                            emrPerIon,
                                          })
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-700 hover:text-slate-900 underline cursor-pointer"
                                  >
                                    <Receipt className="w-3 h-3" />
                                    <span>View Bill</span>
                                  </button>
                                )}
                                <TransactionRefundControl
                                  tx={tx}
                                  sourceBank={srcBank}
                                  bankAccounts={bankAccounts}
                                  bankCards={bankCards}
                                  merchants={merchants}
                                  upsertDoc={upsertDoc}
                                  notify={notify}
                                  actorRole={srcBank.accountType === 'Business' ? 'business' : 'citizen'}
                                  actorMark={`CZ-${citizen.docId}`}
                                />
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p
                          className={`text-xs font-bold font-mono tabular-nums ${
                            isIncoming ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {tx.amountEmr !== undefined
                            ? `${amt > 0 ? '+' : ''}${amt.toLocaleString()} EMR`
                            : tx.amountIon !== undefined
                              ? `${formatMat(Math.abs(tx.amountIon))}`
                              : '—'}
                        </p>
                        {canRepeat && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('send');
                              setRecipientQuery(tx.upiId || tx.counterparty || '');
                            }}
                            className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            Pay again
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {/* PIN / Device Auth Modal */}
      <PinPromptModal
        open={Boolean(pinRequest)}
        title={pinRequest?.title || 'Authorize Payment'}
        subtitle={pinRequest?.subtitle || ''}
        pinLabel={pinRequest?.pinLabel || 'UPI PIN'}
        citizenDocId={citizen.docId}
        allowDeviceAuth={Boolean(citizen.deviceAuthEnabled)}
        onVerifyPin={async (enteredPin) => {
          if (!pinRequest?.expectedHash) return { ok: true };
          const ok = await verifySecret(enteredPin, pinRequest.expectedHash);
          return ok ? { ok: true } : { ok: false, error: 'Incorrect PIN. Please try again.' };
        }}
        onVerified={() => {
          const action = pinRequest?.onApproved;
          setPinRequest(null);
          if (action) void action();
        }}
        onCancel={() => setPinRequest(null)}
      />

      <BillReceiptModal
        bill={activeBillModal}
        onClose={() => setActiveBillModal(null)}
        onNotify={notify}
      />
    </div>
  );
}
