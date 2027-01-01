import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRightLeft,
  AtSign,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  CreditCard,
  Dices,
  Flag,
  KeyRound,
  Landmark,
  Lock,
  Plus,
  Receipt,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Star,
  Tag,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { isBankBranchRank, useCivic } from '../context/CivicContext';
import { isCitizenOtpMode } from '../lib/otpPin';
import { emitCivicAlert } from '../lib/pushAlerts';
import {
  CurrencyExchangeDir,
  CurrencyExchangeMode,
  DEFAULT_MAT_TO_EMR_FEE_PCT,
  EMPTY_PHYSICAL_COUNTS,
  EXCHANGE_FEE_TIERS,
  PhysicalCurrencyCounts,
  calculateCurrencyExchange,
  calculateMatToEmrWithFee,
  convertPriceEmrToIon,
  emrToIon,
  evaluatePhysicalCurrencyCounts,
  formatDecimalIonBreakdown,
  formatMat,
  generateBankTxId,
  generateCardNumber,
  generateDocId,
  generateVerificationCode,
  ionToEmr,
  matToIon,
  pointsToRedeemableIon,
  roundEmrPrice,
  roundIonTenths,
} from '../lib/currency';
import { WithdrawalItemHelper } from './MoneyItemCalculatorPanel';
import { formatUpiId, sanitizeUpiName, UPI_PROVIDERS, verifySecret } from '../lib/security';
import {
  CREDIT_WITHDRAWAL_MAX_PCT,
  DEBIT_WITHDRAWAL_MAX_PCT,
  DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
  DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR,
  DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR,
  MAX_APP_CODE_WITHDRAW_LIMIT_EMR,
  MAX_BANK_UPI_PAY_LIMIT_EMR,
  MAX_BIG_PAYMENT_ALERT_EMR,
  MAX_CREDIT_SPENDING_LIMIT_EMR,
  MAX_DEBIT_TRANSACTION_LIMIT_EMR,
  MAX_USERNAME_WITHDRAW_LIMIT_EMR,
  MIN_CREDIT_SPENDING_LIMIT_EMR,
  QPAY_MAX_PCT_OF_TX_LIMIT,
  getBankAccountLimits,
  getCardLimits,
  getMaxDebitWithdrawalLimitEmr,
  isQuickPayNetworkEligible,
} from '../lib/bankLimits';
import {
  CARD_PIN_REQUIRED_THRESHOLD_PCT,
  CREDIT_CARD_MONTHLY_INTEREST_PCT,
  CREDIT_FRAUD_REPORT_MIN_PCT,
  DEFAULT_CARD_EXP_THRESHOLD_PCT,
  MAX_CARD_EXP_THRESHOLD_PCT,
  MIN_CARD_EXP_THRESHOLD_PCT,
  calculateMonthlyCreditCardInterest,
  clampCardExpThresholdPct,
  computeBankIdleInterestSummary,
  evaluateTransactionDisputePolicy,
  getCreditCardInterestRatePct,
} from '../lib/bankEconomics';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { BankAccountType, BankTransaction, BillLineItem, CardNetwork, CardType, FinanceRecord, TransactionBill } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { BillReceiptModal } from './BillReceiptModal';
import { CollapsibleBillItemsEditor } from './BillItemsEditor';
import {
  buildSyntheticBillFromTx,
  createTransactionBill,
  isBuySellTransaction,
} from '../lib/billReceipts';
import { sendPlayerTxMessage } from '../lib/messages';
import { FindBar } from './FindBar';
import { PinPromptModal } from './PinPromptModal';
import { BankSecurityPinsPanel } from './BankSecurityPinsPanel';
import { DenominationCounterPanel } from './DenominationCounterPanel';
import { resolveCitizenDefaultBank } from '../lib/flexiblePayment';
import { CardRewardsAndGamblePanel, RewardsPanelTab } from './CardRewardsAndGamblePanel';
import {
  awardRewardPointsForSpend,
  getCardTierIssuedCount,
  getEffectiveCardTiers,
  getEffectiveRewardTiers,
  getRarityMeta,
  getTierBadgeClasses,
  isMastercard,
  isVisaOrMastercard,
  queueCardCashbackIfEligible,
  resolveCardRewardTier,
  resolveCardTier,
} from '../lib/cardRewards';
import { TransactionRefundControl } from './TransactionRefundControl';

const ACCOUNT_TYPES: BankAccountType[] = ['Savings', 'Current', 'Business'];
const CARD_NETWORKS: CardNetwork[] = ['RuPay', 'Visa', 'Mastercard'];

const DEFAULT_USERNAME_LIMIT = 250;
const DEFAULT_APP_CODE_LIMIT = 1500;
const DEFAULT_BIG_ALERT_LIMIT = 500;

export function CivicBankView({
  scopedCitizenDocId,
  isGovMode = false,
  readOnly = false,
  hideSecuritySection = false,
}: {
  scopedCitizenDocId?: string;
  isGovMode?: boolean;
  readOnly?: boolean;
  hideSecuritySection?: boolean;
}) {
  const {
    registry,
    territories,
    citizens,
    plots,
    branches,
    bankAccounts,
    bankCards,
    bankRequests,
    bills,
    depositChecks,
    cardCashbacks,
    merchants,
    taxBills,
    operatorSession,
    isRegistryOwner,
    hasTool,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const canUseBank = !isGovMode || hasTool('bank');
  const isBankTeller = !readOnly && isGovMode && hasTool('bank');
  const isDepositChecker = Boolean(
    !readOnly &&
      isGovMode &&
      hasTool('bank') &&
      (operatorSession?.rank === 'Bank Deposit Checker' ||
        operatorSession?.rank === 'Bank Branch Manager' ||
        operatorSession?.rank === 'Official Gov' ||
        operatorSession?.canApproveGovWorker ||
        operatorSession?.canApproveOfficialGov)
  );
  const isPureDepositChecker = Boolean(
    isDepositChecker && operatorSession?.rank === 'Bank Deposit Checker'
  );
  const canIssueTaxes = !readOnly && isGovMode && hasTool('taxes');

  const [lookupBankCzId, setLookupBankCzId] = useState<string>('');
  const [quickCardLookup, setQuickCardLookup] = useState<string>('');
  const [activeBillModal, setActiveBillModal] = useState<TransactionBill | null>(null);
  const targetCitizenDocId = scopedCitizenDocId || lookupBankCzId;

  const targetCitizen = useMemo(
    () =>
      targetCitizenDocId
        ? citizens.find((c) => c.docId === targetCitizenDocId) || null
        : null,
    [citizens, targetCitizenDocId]
  );

  const citizenBanks = useMemo(() => {
    if (targetCitizenDocId) {
      return bankAccounts.filter((b) => b.citizenDocId === targetCitizenDocId);
    }
    return bankAccounts;
  }, [bankAccounts, targetCitizenDocId]);

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const prevTargetCzRef = useRef<string>('');
  useEffect(() => {
    if (citizenBanks.length === 0) {
      setSelectedBankId('');
      prevTargetCzRef.current = targetCitizenDocId;
      return;
    }
    const targetChanged = prevTargetCzRef.current !== targetCitizenDocId;
    if (targetChanged || !citizenBanks.some((b) => b.id === selectedBankId)) {
      const preferred =
        resolveCitizenDefaultBank(citizenBanks, targetCitizen) || citizenBanks[0];
      setSelectedBankId(preferred.id);
      prevTargetCzRef.current = targetCitizenDocId;
    }
  }, [citizenBanks, selectedBankId, targetCitizen, targetCitizenDocId]);

  const activeBank = citizenBanks.find((b) => b.id === selectedBankId) || citizenBanks[0];

  const visibleTaxes = scopedCitizenDocId
    ? taxBills.filter((t) => t.citizenDocId === scopedCitizenDocId)
    : taxBills;

  // Enforce Bank Branch lock when worker's role or post is assigned to specific branch code(s)
  const lockedBranchCodes = useMemo(() => {
    if (!isGovMode || !operatorSession) return [];
    const branchCodeSet = new Set(
      branches.map((br) => (br.branchCode || br.docId).toUpperCase())
    );
    const fromRole = (operatorSession.allowedCheckpointCodes || [])
      .map((c) => c.toUpperCase())
      .filter((c) => c.startsWith('BR-') || branchCodeSet.has(c));
    if (fromRole.length > 0) return fromRole;
    if (isBankBranchRank(operatorSession.rank) && operatorSession.assignedCheckpointCode) {
      const assigned = operatorSession.assignedCheckpointCode.toUpperCase();
      if (assigned.startsWith('BR-') || branchCodeSet.has(assigned)) {
        return [assigned];
      }
    }
    return [];
  }, [isGovMode, operatorSession, branches]);

  const availableBranches = useMemo(() => {
    if (lockedBranchCodes.length === 0) return branches;
    return branches.filter((br) =>
      lockedBranchCodes.includes((br.branchCode || br.docId).toUpperCase())
    );
  }, [branches, lockedBranchCodes]);

  const canManageBranches =
    isBankTeller &&
    lockedBranchCodes.length === 0 &&
    operatorSession?.rank !== 'Bank Branch Teller' &&
    operatorSession?.rank !== 'Bank Deposit Checker';

  // Active Bank Branch for Teller Operations
  const [activeBranchId, setActiveBranchId] = useState<string>('');
  useEffect(() => {
    if (availableBranches.length > 0 && !availableBranches.some((br) => br.id === activeBranchId)) {
      setActiveBranchId(availableBranches[0].id);
    } else if (availableBranches.length === 0) {
      setActiveBranchId('');
    }
  }, [availableBranches, activeBranchId]);

  const activeBranch =
    availableBranches.find((br) => br.id === activeBranchId) || availableBranches[0];

  // STRICT HOME-BRANCH OWNERSHIP: Only workers at the account's linked home branch can manage it!
  const accountHomeBranchCode = (activeBank?.branchCode || 'BR-MC01-MAIN').toUpperCase();
  const activeBranchCode = (activeBranch?.branchCode || activeBranch?.docId || '').toUpperCase();
  const isAccountAtActiveBranch =
    !isBankTeller ||
    !activeBank ||
    !activeBranch ||
    accountHomeBranchCode === activeBranchCode;
  const canEditLimits = Boolean(
    activeBank && (!isGovMode || (isBankTeller && isAccountAtActiveBranch))
  );

  // Cards linked to activeBank, plus all RuPay Credit Cards owned by this citizen (for UPI Pay Later)
  const activeBankCards = useMemo(() => {
    if (!activeBank) return [];
    return bankCards.filter(
      (c) => c.bankAccountId === activeBank.id || c.bankDocId === activeBank.docId
    );
  }, [bankCards, activeBank]);

  const activeDebitCards = useMemo(
    () => activeBankCards.filter((c) => c.cardType === 'Debit' && c.status !== 'Frozen'),
    [activeBankCards]
  );

  const activeCreditCards = useMemo(
    () => activeBankCards.filter((c) => c.cardType === 'Credit' && c.status !== 'Frozen'),
    [activeBankCards]
  );

  const citizenRuPayCreditCards = useMemo(() => {
    const czId = activeBank?.citizenDocId || targetCitizenDocId;
    if (!czId) return [];
    return bankCards.filter(
      (c) =>
        c.citizenDocId === czId &&
        c.cardType === 'Credit' &&
        c.cardNetwork === 'RuPay' &&
        c.upiCreditEnabled !== false &&
        c.status !== 'Frozen'
    );
  }, [bankCards, activeBank?.citizenDocId, targetCitizenDocId]);

  // Pending Branch Transfer Request for activeBank
  const pendingTransferForAccount = useMemo(() => {
    if (!activeBank) return undefined;
    return bankRequests.find(
      (r) =>
        r.requestType === 'BranchTransfer' &&
        r.status === 'Pending' &&
        (r.bankAccountId === activeBank.id || r.bankDocId === activeBank.docId)
    );
  }, [bankRequests, activeBank]);

  // Pending OTP Verification Requests for activeBank
  const pendingOtpsForAccount = useMemo(() => {
    if (!activeBank) return [];
    return bankRequests.filter(
      (r) =>
        r.requestType === 'WithdrawalCode' &&
        r.status === 'Pending' &&
        (r.bankAccountId === activeBank.id || r.bankDocId === activeBank.docId)
    );
  }, [bankRequests, activeBank]);

  // Create Branch form
  const [showBranchMgr, setShowBranchMgr] = useState(false);
  const [newBrArea, setNewBrArea] = useState(areas[0]?.fullCode || 'MC-01');
  const [newBrShortCode, setNewBrShortCode] = useState('EAST');
  const [newBrName, setNewBrName] = useState('');

  // Open New Account
  const [showOpenAccount, setShowOpenAccount] = useState(false);
  const [newAccType, setNewAccType] = useState<BankAccountType>('Savings');
  const [newAccLabel, setNewAccLabel] = useState('');
  const [newAccBranchId, setNewAccBranchId] = useState('');

  // Branch Change Request form (for cross-branch accounts)
  const [transferReason, setTransferReason] = useState('');

  // Business Bank Account Ownership Transfer state
  const [showBizTransfer, setShowBizTransfer] = useState(false);
  const [bizTransferCzId, setBizTransferCzId] = useState('');

  // Limits & Alerts settings form
  const [showLimitsPanel, setShowLimitsPanel] = useState(false);
  const [limitUsernameEmr, setLimitUsernameEmr] = useState(DEFAULT_USERNAME_LIMIT);
  const [limitAppCodeEmr, setLimitAppCodeEmr] = useState(DEFAULT_APP_CODE_LIMIT);
  const [limitUpiPayEmr, setLimitUpiPayEmr] = useState(DEFAULT_BANK_UPI_PAY_LIMIT_EMR);
  const [limitBigAlertEmr, setLimitBigAlertEmr] = useState(DEFAULT_BIG_ALERT_LIMIT);

  useEffect(() => {
    if (activeBank) {
      const lim = getBankAccountLimits(activeBank);
      setLimitUsernameEmr(lim.usernameWithdrawLimitEmr);
      setLimitAppCodeEmr(lim.appCodeWithdrawLimitEmr);
      setLimitUpiPayEmr(lim.upiPayLimitEmr);
      setLimitBigAlertEmr(lim.bigPaymentAlertEmr);
    }
  }, [
    activeBank?.id,
    activeBank?.usernameWithdrawLimitEmr,
    activeBank?.appCodeWithdrawLimitEmr,
    activeBank?.upiPayLimitEmr,
    activeBank?.bigPaymentAlertEmr,
  ]);

  // Withdrawal Verification State (Teller Counter)
  const [verifyMethod, setVerifyMethod] = useState<
    'username' | 'debit_card' | 'credit_card' | 'app_code'
  >('username');
  const [selectedDebitCardId, setSelectedDebitCardId] = useState<string>('');
  const [selectedCreditCardId, setSelectedCreditCardId] = useState<string>('');
  const [enteredDebitCardPin, setEnteredDebitCardPin] = useState<string>('');
  const [enteredAppCode, setEnteredAppCode] = useState<string>('');

  // Security & PIN Prompt Modal state (UPI PIN, Card PIN, Device Auth)
  const [showSecurityPanel, setShowSecurityPanel] = useState(false);
  const [pinPrompt, setPinPrompt] = useState<{
    title: string;
    subtitle: string;
    pinLabel: string;
    pinLengthHint: string;
    expectedHash?: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    if (activeDebitCards.length > 0 && !activeDebitCards.some((c) => c.id === selectedDebitCardId)) {
      setSelectedDebitCardId(activeDebitCards[0].id);
    } else if (activeDebitCards.length === 0) {
      setSelectedDebitCardId('');
      if (verifyMethod === 'debit_card') setVerifyMethod('username');
    }
  }, [activeDebitCards, selectedDebitCardId, verifyMethod]);

  useEffect(() => {
    if (
      activeCreditCards.length > 0 &&
      !activeCreditCards.some((c) => c.id === selectedCreditCardId)
    ) {
      setSelectedCreditCardId(activeCreditCards[0].id);
    } else if (activeCreditCards.length === 0) {
      setSelectedCreditCardId('');
      if (verifyMethod === 'credit_card') setVerifyMethod('username');
    }
  }, [activeCreditCards, selectedCreditCardId, verifyMethod]);

  // Card Issuance & Card Action forms
  const [showIssueCard, setShowIssueCard] = useState(false);
  const [newCardType, setNewCardType] = useState<CardType>('Debit');
  const [newCardNetwork, setNewCardNetwork] = useState<CardNetwork>('RuPay');
  const [newCardDebitLimit, setNewCardDebitLimit] = useState(DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR);
  const [newCardCreditLimit, setNewCardCreditLimit] = useState(1000);
  const [newCardTierId, setNewCardTierId] = useState<string>('');
  const [newCardRewardTierId, setNewCardRewardTierId] = useState<string>('');
  const [cardSpendTargetId, setCardSpendTargetId] = useState<string>('');
  const [cardSpendAmt, setCardSpendAmt] = useState(50);
  const [cardSpendMemo, setCardSpendMemo] = useState('');
  const [cardSpendItems, setCardSpendItems] = useState<BillLineItem[]>([]);
  const handleCardSpendItemsChange = (next: BillLineItem[]) => {
    setCardSpendItems(next);
    if (next.length > 0) {
      const sumEmr = roundEmrPrice(next.reduce((s, it) => s + it.totalEmr, 0));
      if (sumEmr > 0) setCardSpendAmt(sumEmr);
    }
  };

  // Unified Per-Card Limit Settings Editor (Debit & Credit)
  const [editingLimitsCardId, setEditingLimitsCardId] = useState<string>('');
  const [editCardSpendingLimit, setEditCardSpendingLimit] = useState<number>(1000);
  const [editCardTxLimit, setEditCardTxLimit] = useState<number>(DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR);
  const [editCardWithdrawLimit, setEditCardWithdrawLimit] = useState<number>(
    DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR
  );
  const [editCardQPayEnabled, setEditCardQPayEnabled] = useState<boolean>(false);
  const [editCardQPayLimit, setEditCardQPayLimit] = useState<number>(500);
  const [editCardUpiPayLimit, setEditCardUpiPayLimit] = useState<number>(1000);
  const [editCardExpThresholdPct, setEditCardExpThresholdPct] = useState<number>(
    DEFAULT_CARD_EXP_THRESHOLD_PCT
  );
  const [editCardTierId, setEditCardTierId] = useState<string>('');
  const [editCardRewardTierId, setEditCardRewardTierId] = useState<string>('');
  const [editCardRewardBoostPct, setEditCardRewardBoostPct] = useState<number>(0);

  // Card Rewards & Gamble Wheel focus state
  const rewardsSectionRef = useRef<HTMLDivElement | null>(null);
  const [rewardsFocusTab, setRewardsFocusTab] = useState<RewardsPanelTab | undefined>(undefined);
  const [rewardsFocusCardId, setRewardsFocusCardId] = useState<string | undefined>(undefined);
  const [rewardsFocusNonce, setRewardsFocusNonce] = useState<number>(0);
  const cardTiersList = useMemo(() => getEffectiveCardTiers(registry), [registry]);
  const rewardTiersList = useMemo(() => getEffectiveRewardTiers(registry), [registry]);
  const jumpToRewards = (tab: RewardsPanelTab, cardId?: string) => {
    setRewardsFocusTab(tab);
    setRewardsFocusCardId(cardId);
    setRewardsFocusNonce((n) => n + 1);
    window.setTimeout(() => {
      rewardsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  // Inline Fraud Dispute & Refund Request state (Ledger)
  const [disputingTxId, setDisputingTxId] = useState<string>('');
  const [disputeReason, setDisputeReason] = useState<string>('');
  const [disputeProof, setDisputeProof] = useState<string>('');

  // Last Teller Receipt Banner
  const [lastReceipt, setLastReceipt] = useState<{
    txId: string;
    kind: string;
    summary: string;
    branch: string;
  } | null>(null);

  // Deposit / Withdraw (In-Branch Only)
  const [emrAmount, setEmrAmount] = useState(100);
  const [matNet, setMatNet] = useState(0);
  const [matDia, setMatDia] = useState(1);
  const [matGol, setMatGol] = useState(0);
  const [matIon, setMatIon] = useState(0);
  const [matGug, setMatGug] = useState(0);
  const [matIug, setMatIug] = useState(0);

  // Denomination Counter + Tagged Chest Staging + MAT -> Emerald Conversion Fee
  const [tellerCounts, setTellerCounts] = useState<PhysicalCurrencyCounts>({
    ...EMPTY_PHYSICAL_COUNTS,
  });
  const [depositConvertMatToEmr, setDepositConvertMatToEmr] = useState(false);
  const [depositMatFeePct, setDepositMatFeePct] = useState(DEFAULT_MAT_TO_EMR_FEE_PCT);

  // Bank Deposit Checker (Blind Verification Console + Mismatch Dual Audit + History)
  const [checkerDepositLookup, setCheckerDepositLookup] = useState('');
  const [selectedCheckId, setSelectedCheckId] = useState('');
  const [checkerAllBranches, setCheckerAllBranches] = useState(true);
  const [checkerHistoryFilter, setCheckerHistoryFilter] = useState<
    'checked' | 'all' | 'Verified' | 'Closed' | 'ReversedMismatch' | 'Pending'
  >('checked');
  const [checkerHistoryFind, setCheckerHistoryFind] = useState('');
  const [verifyingCheckBusy, setVerifyingCheckBusy] = useState(false);
  const [checkerCounts, setCheckerCounts] = useState<PhysicalCurrencyCounts>({
    ...EMPTY_PHYSICAL_COUNTS,
  });
  const [tellerAuditNotes, setTellerAuditNotes] = useState<Record<string, string>>({});

  // Exchange (In-Branch Only — Teller supports tiered auto-fee, custom fee %, and custom EMR/ION rate)
  const [exchangeDir, setExchangeDir] = useState<CurrencyExchangeDir>('MAT_TO_EMR');
  const [exchangeMode, setExchangeMode] = useState<CurrencyExchangeMode>('spend');
  const [exchangeAmt, setExchangeAmt] = useState(100);
  const [useCustomExchangeFee, setUseCustomExchangeFee] = useState(false);
  const [exchangeMatFeePct, setExchangeMatFeePct] = useState(DEFAULT_MAT_TO_EMR_FEE_PCT);
  const [customEmrPerIon, setCustomEmrPerIon] = useState<string>('');

  // UPI Payment State (EMR: Bank Balance OR RuPay Credit Card; MAT: Bank-to-Bank ONLY)
  const [upiCurrency, setUpiCurrency] = useState<'EMR' | 'MAT'>('EMR');
  const [upiSource, setUpiSource] = useState<string>('bank'); // 'bank' | `card:${card.id}`
  const [upiTargetInput, setUpiTargetInput] = useState('');
  const [upiAmountEmr, setUpiAmountEmr] = useState(25);
  const [upiAmountIon, setUpiAmountIon] = useState(5);
  const [upiMemo, setUpiMemo] = useState('');
  const [upiItems, setUpiItems] = useState<BillLineItem[]>([]);
  const handleUpiItemsChange = (next: BillLineItem[], currentCurrency: 'EMR' | 'MAT') => {
    setUpiItems(next);
    if (next.length > 0) {
      const sumEmr = roundEmrPrice(next.reduce((s, it) => s + it.totalEmr, 0));
      if (sumEmr > 0) {
        if (currentCurrency === 'MAT') {
          setUpiAmountIon(Math.max(0.1, roundIonTenths(convertPriceEmrToIon(sumEmr, emrPerIon))));
        } else {
          setUpiAmountEmr(sumEmr);
        }
      }
    }
  };

  // Reset UPI source if selected card is no longer available or MAT mode is selected
  useEffect(() => {
    if (upiCurrency === 'MAT' && upiSource.startsWith('card:')) {
      setUpiSource('bank');
      return;
    }
    if (upiSource.startsWith('card:')) {
      const cid = upiSource.slice(5);
      if (!citizenRuPayCreditCards.some((c) => c.id === cid)) {
        setUpiSource('bank');
      }
    }
  }, [upiCurrency, upiSource, citizenRuPayCreditCards]);

  // Create Custom UPI ID
  const [newUpiName, setNewUpiName] = useState('');
  const [newUpiProvider, setNewUpiProvider] = useState<string>(UPI_PROVIDERS[0].handle);

  // Gov Tax Billing
  const [taxCitizenDocId, setTaxCitizenDocId] = useState('');
  const [taxCategory, setTaxCategory] = useState<'Land' | 'Civic' | 'Transit'>('Land');
  const [taxAmountIon, setTaxAmountIon] = useState(50);

  // Find Bars
  const [bankTxFind, setBankTxFind] = useState('');
  const [taxFind, setTaxFind] = useState('');

  const filteredBankTxs = useMemo(() => {
    const list = activeBank?.transactions || [];
    const q = bankTxFind.trim().toLowerCase();
    if (!q) return list;
    return list.filter((tx) =>
      [
        tx.txId || '',
        tx.type,
        tx.note,
        tx.counterparty || '',
        tx.upiId || '',
        tx.branchCode || '',
        tx.branchName || '',
        tx.tellerMark || '',
        tx.timestamp,
        tx.amountEmr !== undefined ? String(tx.amountEmr) : '',
        tx.amountIon !== undefined ? String(tx.amountIon) : '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeBank?.transactions, bankTxFind]);

  const filteredTaxes = useMemo(() => {
    const q = taxFind.trim().toLowerCase();
    if (!q) return visibleTaxes;
    return visibleTaxes.filter((t) =>
      [
        t.docId,
        t.citizenDocId || '',
        t.category || '',
        t.linkedPlotDocId || '',
        t.status || '',
        String(t.amountIon ?? ''),
        t.madeByMark || '',
        t.approvedByMark || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [visibleTaxes, taxFind]);

  // Live UPI Recipient Resolver (includes Business Name resolution for Business accounts)
  const resolvedUpiRecipient = useMemo(() => {
    const raw = upiTargetInput.trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();

    const decorateTarget = (
      targetBank: FinanceRecord,
      via: 'upi' | 'username',
      matchedHandle: string,
      directMerchant?: FinanceRecord
    ) => {
      const holder = citizens.find((c) => c.docId === targetBank.citizenDocId);
      const linkedMerchant =
        directMerchant ||
        merchants.find(
          (m) =>
            m.bankAccountId === targetBank.id ||
            m.bankDocId === targetBank.docId ||
            (targetBank.upiIds || []).some(
              (u) => u.toLowerCase() === (m.businessUpiId || '').toLowerCase()
            ) ||
            (targetBank.accountType === 'Business' &&
              m.citizenDocId === targetBank.citizenDocId)
        );
      const isBusiness =
        targetBank.accountType === 'Business' || Boolean(linkedMerchant);
      const businessName =
        linkedMerchant?.businessName ||
        (targetBank.accountType === 'Business'
          ? targetBank.accountLabel || 'Business Account'
          : undefined);
      return {
        found: true as const,
        via,
        matchedHandle,
        bank: targetBank,
        holderName: holder?.username || targetBank.citizenDocId || 'Unknown',
        merchant: linkedMerchant,
        isBusiness,
        businessName,
      };
    };

    if (lower.includes('@')) {
      let targetBank = bankAccounts.find((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === lower)
      );
      const directMerchant = merchants.find(
        (m) => (m.businessUpiId || '').toLowerCase() === lower
      );
      if (!targetBank && directMerchant) {
        targetBank = bankAccounts.find(
          (b) =>
            b.id === directMerchant.bankAccountId ||
            b.docId === directMerchant.bankDocId
        );
      }
      if (!targetBank) {
        return { found: false as const, reason: `No account registered with UPI ID "${raw}".` };
      }
      return decorateTarget(targetBank, 'upi', lower, directMerchant);
    }

    const directMerchant = merchants.find((m) => m.docId.toLowerCase() === lower);
    if (directMerchant) {
      const mBank = bankAccounts.find(
        (b) =>
          b.id === directMerchant.bankAccountId ||
          b.docId === directMerchant.bankDocId
      );
      if (mBank) {
        return decorateTarget(
          mBank,
          'upi',
          directMerchant.businessUpiId || directMerchant.docId,
          directMerchant
        );
      }
    }

    const holder = citizens.find(
      (c) => c.username.toLowerCase() === lower || c.docId.toLowerCase() === lower
    );
    if (!holder) {
      return {
        found: false as const,
        reason: `No citizen or business found matching "${raw}". Enter an exact MC username or a UPI ID (name@provider).`,
      };
    }
    const holderAccounts = bankAccounts.filter((b) => b.citizenDocId === holder.docId);
    if (holderAccounts.length === 0) {
      return {
        found: false as const,
        reason: `${holder.username} does not have an open Civic Bank account yet.`,
      };
    }
    const chosen =
      holderAccounts.find((b) => b.isDefaultUsernameReceive) || holderAccounts[0];
    return decorateTarget(chosen, 'username', holder.username);
  }, [upiTargetInput, bankAccounts, citizens, merchants]);

  const nowStr = () => new Date().toISOString().slice(0, 16).replace('T', ' ');

  const runSafe = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch {
      // CivicContext.upsertDoc already surfaced a clear toast error and logged details.
    }
  };

  // Helper: Fire a Big Payment Alert automatically when amountEmr >= account.bigPaymentAlertEmr
  const maybeEmitBigPaymentAlert = async (
    account: FinanceRecord,
    amountEmrVal: number,
    title: string,
    message: string
  ) => {
    const threshold = account.bigPaymentAlertEmr ?? DEFAULT_BIG_ALERT_LIMIT;
    if (threshold <= 0 || amountEmrVal < threshold) return;
    const alertId = `fin_alr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    await upsertDoc(
      'finance',
      alertId,
      {
        kind: 'bank_alert',
        docId: generateDocId('ALR', account.areaCode || 'BIG'),
        citizenDocId: (account.citizenDocId || '').slice(0, 40),
        bankAccountId: account.id.slice(0, 128),
        bankDocId: account.docId.slice(0, 40),
        branchCode: (account.branchCode || 'BR-MC01-MAIN').slice(0, 32),
        alertType: 'BigPayment',
        severity: 'high',
        title: title.slice(0, 120),
        message: `${message} (Threshold: ${threshold.toLocaleString()} EMR)`.slice(0, 320),
        amountEmr: Number(amountEmrVal.toFixed(2)),
        read: false,
        status: 'Active',
        madeByMark: (operatorSession?.officialMark || account.citizenDocId || 'CIVIC-BANK').slice(0, 80),
      },
      true
    );
  };

  // Quick Card / Account Finder (Debit or Credit card number, last 4 digits, or CD-... docId)
  const handleQuickCardFind = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = quickCardLookup.trim();
    if (!raw) return;
    const digitsOnly = raw.replace(/\D/g, '');
    const lower = raw.toLowerCase();

    const matchedCard = bankCards.find((c) => {
      const cardDigits = (c.cardNumber || '').replace(/\D/g, '');
      return (
        c.docId.toLowerCase() === lower ||
        (digitsOnly.length >= 4 && cardDigits === digitsOnly) ||
        (digitsOnly.length === 4 && (c.cardLast4 || '') === digitsOnly) ||
        (c.cardNumber || '').toLowerCase() === lower
      );
    });

    if (!matchedCard) {
      notify(`No card found matching "${raw}". Enter full 16-digit number, last 4 digits, or CD-... ID.`, 'error');
      return;
    }

    const linkedBank = bankAccounts.find(
      (b) => b.id === matchedCard.bankAccountId || b.docId === matchedCard.bankDocId
    );
    if (!linkedBank) {
      notify(`Card ${matchedCard.docId} is not linked to an active bank account.`, 'error');
      return;
    }

    if (linkedBank.citizenDocId) {
      setLookupBankCzId(linkedBank.citizenDocId);
    }
    setSelectedBankId(linkedBank.id);

    if (matchedCard.cardType === 'Debit' && matchedCard.status !== 'Frozen') {
      setVerifyMethod('debit_card');
      setSelectedDebitCardId(matchedCard.id);
      notify(
        `Card Verified (${matchedCard.cardNetwork} Debit •••• ${matchedCard.cardLast4}) — Loaded ${linkedBank.docId} (Limit ${(matchedCard.cardWithdrawalLimitEmr ?? 800).toLocaleString()} EMR)`,
        'success'
      );
    } else {
      notify(
        `Found ${matchedCard.cardNetwork} ${matchedCard.cardType} •••• ${matchedCard.cardLast4} — Loaded ${linkedBank.docId}`,
        'info'
      );
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageBranches) return;
    const cleanShort = newBrShortCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
    const cleanArea = newBrArea.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    if (!cleanShort || !newBrName.trim()) {
      notify('Enter both a Branch Code and Branch Name.', 'error');
      return;
    }
    const branchCode = `BR-${cleanArea}-${cleanShort}`.slice(0, 32);
    if (branches.some((b) => (b.branchCode || b.docId).toUpperCase() === branchCode)) {
      notify(`Branch ${branchCode} already exists.`, 'error');
      return;
    }
    const id = `fin_br_${Date.now()}`;
    const mark = (operatorSession?.officialMark || 'MC-01-GOV-D3-028').slice(0, 80);
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        id,
        {
          kind: 'branch',
          docId: branchCode,
          branchCode,
          branchName: newBrName.trim().slice(0, 120),
          areaCode: newBrArea.slice(0, 40),
          status: 'Active',
          madeByMark: mark,
          approvedByMark: mark,
          approvalStatus: 'Approved',
        },
        true
      );
      setActiveBranchId(id);
      setNewBrName('');
      setNewBrShortCode('');
      notify(`Created Bank Branch ${branchCode} (${newBrName.trim()})`, 'success');
    });
  };

  const handleOpenBankAccount = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isBankTeller) return;
    const czId = targetCitizenDocId;
    if (!czId) {
      notify('Look up a citizen CZ ID first.', 'error');
      return;
    }
    const chosenBranch =
      availableBranches.find((br) => br.id === newAccBranchId) || activeBranch;
    const existingForCz = bankAccounts.filter((b) => b.citizenDocId === czId);
    const typePrefix =
      newAccType === 'Business' ? 'B' : newAccType === 'Current' ? 'C' : 'S';
    const docId = generateDocId('BK', `${typePrefix}${czId.slice(-3)}`);
    const id = `fin_bk_${Date.now()}`;
    const mark = (operatorSession?.officialMark || 'MC-01-GOV-D3-028').slice(0, 80);
    const label = (
      newAccLabel.trim() ||
      (newAccType === 'Business'
        ? 'Business Operating Account'
        : newAccType === 'Current'
        ? 'Current Account'
        : 'Personal Savings')
    ).slice(0, 100);

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        id,
        {
          kind: 'bank',
          docId,
          citizenDocId: czId.slice(0, 40),
          branchCode: (chosenBranch?.branchCode || chosenBranch?.docId || 'BR-MC01-MAIN').slice(0, 32),
          branchName: (chosenBranch?.branchName || 'Marcus Central Main Branch').slice(0, 120),
          areaCode: (chosenBranch?.areaCode || 'MC-01').slice(0, 40),
          accountType: newAccType,
          accountLabel: label,
          upiIds: [],
          isDefaultUsernameReceive: existingForCz.length === 0,
          emeraldBalance: 0,
          matVaultIon: 0,
          usernameWithdrawLimitEmr: DEFAULT_USERNAME_LIMIT,
          appCodeWithdrawLimitEmr: DEFAULT_APP_CODE_LIMIT,
          upiPayLimitEmr: DEFAULT_BANK_UPI_PAY_LIMIT_EMR,
          bigPaymentAlertEmr: DEFAULT_BIG_ALERT_LIMIT,
          transactions: [],
          status: 'Active',
          madeByMark: mark,
          approvedByMark: mark,
          approvalStatus: 'Approved',
        },
        true
      );
      setSelectedBankId(id);
      setNewAccLabel('');
      setShowOpenAccount(false);
      notify(`Opened ${newAccType} Account ${docId} linked to ${chosenBranch?.branchCode || 'Main Branch'}`, 'success');
    });
  };

  // Send Branch Change Request to Manager (from the NEW branch when account belongs to a different branch)
  const handleSendBranchTransferRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBankTeller || !activeBank || !activeBranch) return;
    if (isAccountAtActiveBranch) return;
    if (pendingTransferForAccount) {
      notify(`A branch transfer request (${pendingTransferForAccount.docId}) is already pending Manager review.`, 'info');
      return;
    }
    const toCode = (activeBranch.branchCode || activeBranch.docId).slice(0, 32);
    const toName = (activeBranch.branchName || toCode).slice(0, 120);
    const toArea = (activeBranch.areaCode || 'MC-01').slice(0, 40);
    const reqDocId = generateDocId('BTR', toArea);
    const mark = (operatorSession?.officialMark || 'BANK-TELLER').slice(0, 80);

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        `fin_btr_${Date.now()}`,
        {
          kind: 'bank_request',
          requestType: 'BranchTransfer',
          docId: reqDocId,
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: toCode,
          fromBranchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          toBranchCode: toCode,
          toBranchName: toName,
          toAreaCode: toArea,
          reason: (transferReason.trim() || `Citizen requested branch change at ${toName} (${toCode})`).slice(0, 240),
          status: 'Pending',
          madeByMark: mark,
          approvedByMark: 'Pending Manager',
          approvalStatus: 'Pending_Gov_Worker',
        },
        true
      );

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_tr`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', toArea),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: toCode,
          alertType: 'BranchChange',
          severity: 'info',
          title: `Branch Transfer Requested (${activeBank.docId})`.slice(0, 120),
          message: `Branch ${toCode} (${toName}) submitted request ${reqDocId} to move your account from ${activeBank.branchCode || 'BR-MC01-MAIN'} to ${toCode}. Awaiting Manager approval.`.slice(0, 320),
          read: false,
          status: 'Active',
          madeByMark: mark,
        },
        true
      );

      setTransferReason('');
      notify(`Sent Branch Transfer Request ${reqDocId} (${activeBank.branchCode} → ${toCode}) to Manager`, 'success');
    });
  };

  // Transfer Business Bank Account (+ linked cards & directly linked merchant business) to another Citizen CZ ID
  const canTransferBusinessAccount = Boolean(
    !readOnly &&
      activeBank &&
      activeBank.accountType === 'Business' &&
      operatorSession?.type !== 'agent' &&
      ((scopedCitizenDocId && activeBank.citizenDocId === scopedCitizenDocId) ||
        Boolean(operatorSession?.canDeleteOrTransfer) ||
        isRegistryOwner)
  );

  const handleTransferBusinessAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || !canTransferBusinessAccount) return;
    const newOwner = citizens.find((c) => c.docId === bizTransferCzId);
    if (!newOwner) {
      notify('Select a valid recipient Citizen ID (CZ) to transfer this Business account to.', 'error');
      return;
    }
    if (newOwner.docId === activeBank.citizenDocId) {
      notify('This Business account already belongs to that citizen.', 'error');
      return;
    }

    const executeTransfer = async () => {
      await runSafe(async () => {
        const txId = generateBankTxId('TR', activeBank.branchCode || 'BIZ');
        const oldCz = activeBank.citizenDocId || 'Unknown';
        const actorMark = operatorSession?.officialMark || `CZ:${oldCz}`;

        // 1. Update Business Bank Account owner
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            citizenDocId: newOwner.docId.slice(0, 40),
            isDefaultUsernameReceive: false,
            transactions: [
              {
                id: `tx_${Date.now()}_own`,
                txId,
                timestamp: nowStr(),
                type: 'Transfer',
                amountEmr: 0,
                counterparty: `${newOwner.username} (${newOwner.docId})`,
                note: `Business account ownership transferred ${oldCz} → ${newOwner.docId} by ${actorMark}`,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );

        // 2. Transfer any cards linked to this Business account
        for (const card of activeBankCards) {
          await upsertDoc(
            'finance',
            card.id,
            { citizenDocId: newOwner.docId.slice(0, 40) },
            false
          );
        }

        // 3. Transfer Merchant registration if this bank account is its primary merchant account
        const linkedMerchant = merchants.find(
          (m) => m.bankAccountId === activeBank.id || m.bankDocId === activeBank.docId
        );
        if (linkedMerchant) {
          await upsertDoc(
            'finance',
            linkedMerchant.id,
            { citizenDocId: newOwner.docId.slice(0, 40) },
            false
          );
        }

        // 4. Notify new owner
        await upsertDoc(
          'finance',
          `fin_alr_${Date.now()}_btr`,
          {
            kind: 'bank_alert',
            docId: generateDocId('ALR', activeBank.areaCode || 'BIZ'),
            citizenDocId: newOwner.docId.slice(0, 40),
            bankAccountId: activeBank.id,
            bankDocId: activeBank.docId,
            branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
            alertType: 'BranchChange',
            severity: 'info',
            title: `Business Account Transferred to You (${activeBank.docId})`.slice(0, 120),
            message: `${activeBank.accountLabel || activeBank.docId}${
              linkedMerchant ? ` & Merchant ${linkedMerchant.businessName}` : ''
            } was transferred to ${newOwner.username} (${newOwner.docId}).`.slice(0, 320),
            read: false,
            status: 'Active',
            madeByMark: actorMark.slice(0, 80),
          },
          true
        );

        setShowBizTransfer(false);
        setBizTransferCzId('');
        notify(
          `Transferred Business Account ${activeBank.docId}${
            linkedMerchant ? ` & ${linkedMerchant.businessName}` : ''
          } to ${newOwner.username} (${newOwner.docId}).`,
          'success'
        );
      });
    };

    if (
      scopedCitizenDocId &&
      ((activeBank.upiPinSet && activeBank.upiPinHash) ||
        isCitizenOtpMode(holderCitizen))
    ) {
      setPinPrompt({
        title: 'Authorize Business Account Transfer',
        subtitle: `Transfer ownership of ${activeBank.accountLabel || activeBank.docId} to ${newOwner.username} (${newOwner.docId}).`,
        pinLabel: 'UPI PIN',
        pinLengthHint: '4–6 digits',
        expectedHash: activeBank.upiPinHash,
        onConfirm: executeTransfer,
      });
      return;
    }

    await executeTransfer();
  };

  // Save Account Payment, Withdrawal Limits & Big Payment Alert Threshold
  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || !canEditLimits) return;
    const uLim = Math.min(
      MAX_USERNAME_WITHDRAW_LIMIT_EMR,
      Math.max(0, Number(limitUsernameEmr) || 0)
    );
    const aLim = Math.min(
      MAX_APP_CODE_WITHDRAW_LIMIT_EMR,
      Math.max(uLim, Number(limitAppCodeEmr) || uLim)
    );
    const upiLim = Math.min(
      MAX_BANK_UPI_PAY_LIMIT_EMR,
      Math.max(1, Number(limitUpiPayEmr) || DEFAULT_BANK_UPI_PAY_LIMIT_EMR)
    );
    const bLim = Math.min(
      MAX_BIG_PAYMENT_ALERT_EMR,
      Math.max(0, Number(limitBigAlertEmr) || 0)
    );

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          usernameWithdrawLimitEmr: uLim,
          appCodeWithdrawLimitEmr: aLim,
          upiPayLimitEmr: upiLim,
          bigPaymentAlertEmr: bLim,
        },
        false
      );

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_lim`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', activeBank.areaCode || 'LIM'),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          alertType: 'LimitChange',
          severity: 'info',
          title: `Limits Updated on ${activeBank.docId}`.slice(0, 120),
          message: `UPI Pay max: ${upiLim.toLocaleString()} EMR · Username withdraw: ${uLim.toLocaleString()} EMR · App Code withdraw: ${aLim.toLocaleString()} EMR · Big Alert: ${bLim.toLocaleString()} EMR.`.slice(
            0,
            320
          ),
          read: false,
          status: 'Active',
          madeByMark: (operatorSession?.officialMark || activeBank.citizenDocId || 'HOLDER').slice(0, 80),
        },
        true
      );

      setShowLimitsPanel(false);
      notify(`Saved payment, withdrawal & alert limits for ${activeBank.docId}`, 'success');
    });
  };

  // Send 6-Digit Bank App Verification Code (OTP) to Citizen's Requests & Alerts Tab
  const handleSendWithdrawalCode = async (amountEmrPreview: number, amountIonPreview?: number) => {
    if (!isBankTeller || !activeBank || !activeBranch || !isAccountAtActiveBranch) return;
    const appMax = activeBank.appCodeWithdrawLimitEmr ?? DEFAULT_APP_CODE_LIMIT;
    if (amountEmrPreview > appMax) {
      notify(
        `Amount (${amountEmrPreview} EMR) exceeds this account's maximum Bank App Code withdrawal limit (${appMax} EMR).`,
        'error'
      );
      return;
    }

    const code = generateVerificationCode();
    const otpDocId = generateDocId('OTP', activeBranch.areaCode || 'BNK');
    const branchCode = activeBranch.branchCode || activeBranch.docId;
    const mark = operatorSession?.officialMark || 'BANK-TELLER';

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        `fin_otp_${Date.now()}`,
        {
          kind: 'bank_request',
          requestType: 'WithdrawalCode',
          docId: otpDocId,
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: branchCode.slice(0, 32),
          verificationCode: code,
          requestedAmountEmr: amountEmrPreview,
          requestedAmountIon: amountIonPreview,
          reason: `In-branch withdrawal verification at ${activeBranch.branchName || branchCode}`.slice(0, 240),
          status: 'Pending',
          madeByMark: mark.slice(0, 80),
        },
        true
      );

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_otp`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', activeBranch.areaCode || 'OTP'),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: branchCode.slice(0, 32),
          alertType: 'WithdrawalCode',
          severity: 'warning',
          title: `Withdrawal Code · ${activeBank.docId}`.slice(0, 120),
          message: `Use code ${code} to authorize withdrawal of ${amountEmrPreview.toLocaleString()} EMR from ${activeBank.docId} at ${branchCode} (teller ${mark}).`.slice(0, 320),
          amountEmr: amountEmrPreview,
          read: false,
          status: 'Active',
          madeByMark: mark.slice(0, 80),
        },
        true
      );

      setVerifyMethod('app_code');
      notify(
        `Verification code (${otpDocId}) sent to citizen's Bank App Requests & Alerts tab. Ask the citizen for the 6-digit code.`,
        'success'
      );
    });
  };

  // Validate Withdrawal Limit & Verification Method (shared for EMR & Mat Vault withdrawals)
  const validateAndConsumeWithdrawalAuth = async (
    effectiveEmr: number,
    isMatVault = false
  ): Promise<{ ok: boolean; label: string; creditCard?: FinanceRecord }> => {
    if (!activeBank) return { ok: false, label: '' };
    const accLimits = getBankAccountLimits(activeBank);
    const usernameMax = accLimits.usernameWithdrawLimitEmr;
    const appCodeMax = accLimits.appCodeWithdrawLimitEmr;

    if (verifyMethod === 'username') {
      if (effectiveEmr > usernameMax) {
        notify(
          `Exceeds Username Verification limit (${usernameMax.toLocaleString()} EMR). Switch to Debit Card or send a Bank App Verification Code (up to ${appCodeMax.toLocaleString()} EMR).`,
          'error'
        );
        return { ok: false, label: '' };
      }
      return { ok: true, label: 'Username Verified' };
    }

    if (verifyMethod === 'debit_card') {
      const card = activeDebitCards.find((c) => c.id === selectedDebitCardId);
      if (!card) {
        notify('Select an active Debit Card on this account for Card Verification.', 'error');
        return { ok: false, label: '' };
      }
      const cardLimInfo = getCardLimits(card, activeBank.emeraldBalance ?? 0);
      const cardLim = cardLimInfo.withdrawalLimitEmr;
      if (effectiveEmr > cardLim) {
        notify(
          `Exceeds ${card.cardNetwork} Debit Card (•••• ${card.cardLast4}) withdrawal limit (${cardLim.toLocaleString()} EMR · max 70% of balance = ${cardLimInfo.maxWithdrawalLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return { ok: false, label: '' };
      }
      if (card.cardPinSet && card.cardPinHash) {
        if (!enteredDebitCardPin.trim()) {
          notify(
            `Enter the 4-digit Card PIN for ${card.cardNetwork} Debit •••• ${card.cardLast4}.`,
            'error'
          );
          return { ok: false, label: '' };
        }
        const pinOk = await verifySecret(enteredDebitCardPin.trim(), card.cardPinHash);
        if (!pinOk) {
          notify('Incorrect 4-digit Card PIN.', 'error');
          return { ok: false, label: '' };
        }
        setEnteredDebitCardPin('');
      }
      return {
        ok: true,
        label: `${card.cardNetwork} Debit •••• ${card.cardLast4}${card.cardPinSet ? ' + PIN' : ''} Verified`,
      };
    }

    if (verifyMethod === 'credit_card') {
      if (isMatVault) {
        notify(
          'Credit Card cash withdrawal is for Emerald (EMR) cash only. Choose Username, Debit Card, or Bank App Code for Mat Vault.',
          'error'
        );
        return { ok: false, label: '' };
      }
      const card = activeCreditCards.find((c) => c.id === selectedCreditCardId);
      if (!card) {
        notify('Select an active Credit Card on this account for cash withdrawal.', 'error');
        return { ok: false, label: '' };
      }
      const limits = getCardLimits(card);
      const availCredit = Math.max(0, limits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0));
      if (effectiveEmr > limits.withdrawalLimitEmr) {
        notify(
          `Exceeds ${card.cardNetwork} Credit •••• ${card.cardLast4} cash withdrawal limit (${limits.withdrawalLimitEmr.toLocaleString()} EMR — max 30% of ${limits.bankSpendingLimitEmr.toLocaleString()} EMR spending limit).`,
          'error'
        );
        return { ok: false, label: '' };
      }
      if (effectiveEmr > availCredit) {
        notify(
          `Exceeds available credit (${availCredit.toLocaleString()} EMR) on ${card.cardNetwork} Credit •••• ${card.cardLast4}.`,
          'error'
        );
        return { ok: false, label: '' };
      }
      if (card.cardPinSet && card.cardPinHash) {
        if (!enteredDebitCardPin.trim()) {
          notify(
            `Enter the 4-digit Card PIN for ${card.cardNetwork} Credit •••• ${card.cardLast4}.`,
            'error'
          );
          return { ok: false, label: '' };
        }
        const pinOk = await verifySecret(enteredDebitCardPin.trim(), card.cardPinHash);
        if (!pinOk) {
          notify('Incorrect 4-digit Card PIN.', 'error');
          return { ok: false, label: '' };
        }
        setEnteredDebitCardPin('');
      }
      return {
        ok: true,
        label: `${card.cardNetwork} Credit Cash •••• ${card.cardLast4}${card.cardPinSet ? ' + PIN' : ''}`,
        creditCard: card,
      };
    }

    // verifyMethod === 'app_code'
    if (effectiveEmr > appCodeMax) {
      notify(
        `Exceeds maximum Bank App Code withdrawal limit (${appCodeMax} EMR). Update account limits first.`,
        'error'
      );
      return { ok: false, label: '' };
    }
    const cleanedCode = enteredAppCode.trim();
    if (!cleanedCode) {
      notify('Enter the 6-digit Bank App Verification Code from the citizen’s Requests & Alerts tab.', 'error');
      return { ok: false, label: '' };
    }
    const matchedOtp = pendingOtpsForAccount.find(
      (r) => (r.verificationCode || '').trim() === cleanedCode
    );
    if (!matchedOtp) {
      notify('Invalid or expired 6-digit Bank App Verification Code.', 'error');
      return { ok: false, label: '' };
    }

    await upsertDoc(
      'finance',
      matchedOtp.id,
      {
        status: 'Used',
        approvedByMark: operatorSession?.officialMark || 'BANK-TELLER',
      },
      false
    );
    setEnteredAppCode('');
    return { ok: true, label: `Bank App Code Verified (${matchedOtp.docId})` };
  };

  const handleSetDefaultUsernameAccount = async (targetAccount: FinanceRecord) => {
    if (!targetAccount.citizenDocId) return;
    await runSafe(async () => {
      const siblings = bankAccounts.filter((b) => b.citizenDocId === targetAccount.citizenDocId);
      for (const acc of siblings) {
        const shouldBeDefault = acc.id === targetAccount.id;
        if (Boolean(acc.isDefaultUsernameReceive) !== shouldBeDefault) {
          await upsertDoc(
            'finance',
            acc.id,
            { isDefaultUsernameReceive: shouldBeDefault },
            false
          );
        }
      }
      notify(
        `Username UPI payments will now go to ${targetAccount.accountLabel || targetAccount.docId} (${targetAccount.accountType || 'Savings'})`,
        'success'
      );
    });
  };

  const handleSetDefaultBank = async (targetAccount: FinanceRecord) => {
    const owner = citizens.find((c) => c.docId === targetAccount.citizenDocId);
    if (!owner) return;
    await runSafe(async () => {
      await upsertDoc(
        'citizens',
        owner.id,
        { defaultBankAccountId: targetAccount.id },
        false
      );
      setSelectedBankId(targetAccount.id);
      notify(
        `Default Bank set to ${targetAccount.accountLabel || targetAccount.docId} (${targetAccount.accountType || 'Savings'}). It will open first in Bank and be pre-selected for bank payments.`,
        'success'
      );
    });
  };

  const handleAddUpiId = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank) return;
    const cleanName = sanitizeUpiName(newUpiName);
    if (cleanName.length < 2) {
      notify('UPI handle name must be at least 2 letters or numbers.', 'error');
      return;
    }
    const fullUpi = formatUpiId(cleanName, newUpiProvider);
    const alreadyTaken = bankAccounts.some((b) =>
      (b.upiIds || []).some((u) => u.toLowerCase() === fullUpi.toLowerCase())
    );
    if (alreadyTaken) {
      notify(`UPI ID ${fullUpi} is already claimed. Choose another name or @provider.`, 'error');
      return;
    }
    const existingList = activeBank.upiIds || [];
    if (existingList.length >= 20) {
      notify('Maximum 20 UPI IDs per bank account reached.', 'error');
      return;
    }
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        activeBank.id,
        { upiIds: [...existingList, fullUpi] },
        false
      );
      setNewUpiName('');
      notify(`Registered UPI ID ${fullUpi} on ${activeBank.docId}`, 'success');
    });
  };

  const handleRemoveUpiId = async (upiToRemove: string) => {
    if (!activeBank) return;
    const nextList = (activeBank.upiIds || []).filter((u) => u !== upiToRemove);
    await runSafe(async () => {
      await upsertDoc('finance', activeBank.id, { upiIds: nextList }, false);
      notify(`Removed UPI ID ${upiToRemove}`, 'info');
    });
  };

  const handleEmrMove = async (dir: 'deposit' | 'withdraw') => {
    if (!isBankTeller || !activeBank || emrAmount <= 0) return;
    if (!activeBranch) {
      notify('Select or create a Bank Branch before processing deposits or withdrawals.', 'error');
      return;
    }
    if (!isAccountAtActiveBranch) {
      notify(
        `Account ${activeBank.docId} belongs to ${activeBank.branchCode}. Only workers at ${activeBank.branchCode} can manage it.`,
        'error'
      );
      return;
    }
    const cur = activeBank.emeraldBalance ?? 0;
    const isCreditCashWithdraw = dir === 'withdraw' && verifyMethod === 'credit_card';
    if (dir === 'withdraw' && !isCreditCashWithdraw && cur < emrAmount) {
      notify('Insufficient Emerald balance.', 'error');
      return;
    }

    await runSafe(async () => {
      let authLabel = '';
      let usedCreditCard: FinanceRecord | undefined;
      if (dir === 'withdraw') {
        const authRes = await validateAndConsumeWithdrawalAuth(emrAmount, false);
        if (!authRes.ok) return;
        authLabel = ` · ${authRes.label}`;
        usedCreditCard = authRes.creditCard;
      }

      const branchCode = activeBranch.branchCode || activeBranch.docId;
      const branchName = activeBranch.branchName || branchCode;
      const tellerMark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
      const txId = generateBankTxId(dir === 'deposit' ? 'DP' : 'WD', activeBranch.areaCode || branchCode);

      if (usedCreditCard) {
        await upsertDoc(
          'finance',
          usedCreditCard.id,
          {
            creditUsedEmr: Number(((usedCreditCard.creditUsedEmr ?? 0) + emrAmount).toFixed(2)),
          },
          false
        );
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'Withdrawal',
                amountEmr: -emrAmount,
                branchCode,
                branchName,
                tellerMark,
                note: `In-Branch Credit Cash Withdrawal at ${branchName}${authLabel}`,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
      } else {
        const next = dir === 'deposit' ? cur + emrAmount : cur - emrAmount;
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            emeraldBalance: Number(next.toFixed(2)),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
                amountEmr: dir === 'deposit' ? emrAmount : -emrAmount,
                branchCode,
                branchName,
                tellerMark,
                note:
                  dir === 'deposit'
                    ? `In-Branch Cash Deposit at ${branchName}`
                    : `In-Branch Cash Withdrawal at ${branchName}${authLabel}`,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
      }

      await emitCivicAlert(upsertDoc, {
        citizenDocId: activeBank.citizenDocId || '',
        bankAccountId: activeBank.id,
        bankDocId: activeBank.docId,
        branchCode,
        alertType: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
        severity:
          dir === 'withdraw' &&
          emrAmount >= (activeBank.bigPaymentAlertEmr ?? 500)
            ? 'high'
            : dir === 'withdraw'
              ? 'warning'
              : 'info',
        title:
          dir === 'deposit'
            ? `${emrAmount.toLocaleString()} EMR Deposited (${activeBank.docId})`
            : `${emrAmount.toLocaleString()} EMR Withdrawn (${activeBank.docId})`,
        message:
          dir === 'deposit'
            ? `${emrAmount.toLocaleString()} EMR deposited to ${activeBank.docId} at ${branchCode} (${txId}).`
            : `${emrAmount.toLocaleString()} EMR withdrawn from ${activeBank.docId}${authLabel || ' with teller verification'} at ${branchCode} (${txId}).`,
        amountEmr: emrAmount,
        madeByMark: tellerMark,
        dispatchLocal: Boolean(
          scopedCitizenDocId && scopedCitizenDocId === activeBank.citizenDocId
        ),
      });

      setLastReceipt({
        txId,
        kind: dir === 'deposit' ? 'In-Branch Deposit' : usedCreditCard ? 'Credit Cash Withdrawal' : 'In-Branch Withdrawal',
        summary: `${dir === 'deposit' ? '+' : '-'}${emrAmount} EMR on ${activeBank.docId}${authLabel}`,
        branch: `${branchCode} (${branchName})`,
      });
      notify(`${txId}: ${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${emrAmount} EMR at ${branchCode}`, 'success');
    });
  };

  const handleMatVaultMove = async (dir: 'deposit' | 'withdraw') => {
    if (!isBankTeller || !activeBank) return;
    if (!activeBranch) {
      notify('Select or create a Bank Branch first.', 'error');
      return;
    }
    if (!isAccountAtActiveBranch) {
      notify(`Only workers at ${activeBank.branchCode} can manage this account.`, 'error');
      return;
    }
    const deltaIon = matToIon({ net: matNet, dia: matDia, gol: matGol, ion: matIon, gug: matGug, iug: matIug });
    if (deltaIon <= 0) return;
    const cur = activeBank.matVaultIon ?? 0;
    if (dir === 'withdraw' && cur < deltaIon) {
      notify('Insufficient Mat Vault holdings.', 'error');
      return;
    }

    await runSafe(async () => {
      const eqEmr = ionToEmr(deltaIon, emrPerIon);
      let authLabel = '';
      if (dir === 'withdraw') {
        const authRes = await validateAndConsumeWithdrawalAuth(eqEmr, true);
        if (!authRes.ok) return;
        authLabel = ` · ${authRes.label}`;
      }

      const branchCode = activeBranch.branchCode || activeBranch.docId;
      const branchName = activeBranch.branchName || branchCode;
      const tellerMark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
      const txId = generateBankTxId(dir === 'deposit' ? 'DP' : 'WD', activeBranch.areaCode || branchCode);

      await upsertDoc(
        'finance',
        activeBank.id,
        {
          matVaultIon: roundIonTenths(dir === 'deposit' ? cur + deltaIon : Math.max(0, cur - deltaIon)),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId,
              timestamp: nowStr(),
              type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
              amountIon: dir === 'deposit' ? deltaIon : -deltaIon,
              branchCode,
              branchName,
              tellerMark,
              note: `${dir === 'deposit' ? 'Stored' : 'Withdrew'} ${formatMat(deltaIon)} at ${branchName}${authLabel}`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );

      await maybeEmitBigPaymentAlert(
        activeBank,
        eqEmr,
        `Big Mat Vault ${dir === 'deposit' ? 'Deposit' : 'Withdrawal'} (${formatMat(deltaIon)})`,
        `${txId}: ${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatMat(deltaIon)} (~${eqEmr.toLocaleString()} EMR) on ${activeBank.docId} at ${branchCode}${authLabel}.`
      );

      setLastReceipt({
        txId,
        kind: dir === 'deposit' ? 'In-Branch Mat Deposit' : 'In-Branch Mat Withdrawal',
        summary: `${dir === 'deposit' ? '+' : '-'}${formatMat(deltaIon)} on ${activeBank.docId}${authLabel}`,
        branch: `${branchCode} (${branchName})`,
      });
      notify(`${txId}: ${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatMat(deltaIon)} at ${branchCode}`, 'success');
    });
  };

  // Tagged Chest Deposit with Denomination Counter & Optional MAT -> EMR Conversion Fee
  const handleTaggedChestDeposit = async () => {
    if (!isBankTeller || !activeBank) return;
    if (!activeBranch) {
      notify('Select or create a Bank Branch first.', 'error');
      return;
    }
    if (!isAccountAtActiveBranch) {
      notify(`Only workers at ${activeBank.branchCode} can manage this account.`, 'error');
      return;
    }
    const evaluated = evaluatePhysicalCurrencyCounts(tellerCounts);
    if (evaluated.totalEmr <= 0 && evaluated.totalMatIon <= 0) {
      notify('Enter at least one Emerald or MAT item in the denomination counter.', 'error');
      return;
    }

    await runSafe(async () => {
      const branchCode = (activeBranch.branchCode || activeBranch.docId).toUpperCase();
      const branchName = activeBranch.branchName || branchCode;
      const tellerMark = (operatorSession?.officialMark || 'MC-01-GOV-D3-028').slice(0, 80);
      const knownDepositIds: string[] = [];
      for (const dc of depositChecks) {
        if (dc.depositTxId) knownDepositIds.push(dc.depositTxId);
        if (dc.docId) knownDepositIds.push(dc.docId);
      }
      for (const b of bankAccounts) {
        for (const t of b.transactions || []) {
          if (t.txId) knownDepositIds.push(t.txId);
        }
      }
      const txId = generateBankTxId('DP', activeBranch.areaCode || branchCode, knownDepositIds);
      const dckDocId = generateDocId('DCK', branchCode, knownDepositIds);

      const conversionApplied = Boolean(depositConvertMatToEmr && evaluated.totalMatIon > 0);
      const conv = conversionApplied
        ? calculateMatToEmrWithFee(evaluated.totalMatIon, emrPerIon, depositMatFeePct)
        : { grossEmr: 0, feePct: 0, feeEmr: 0, netEmr: 0 };

      const creditedEmr = Number((evaluated.totalEmr + conv.netEmr).toFixed(2));
      const creditedMatIon = conversionApplied ? 0 : evaluated.totalMatIon;
      const assetType: 'EMR' | 'MAT' | 'MIXED' =
        evaluated.totalEmr > 0 && evaluated.totalMatIon > 0
          ? 'MIXED'
          : evaluated.totalEmr > 0
          ? 'EMR'
          : 'MAT';

      const convSuffix = conversionApplied
        ? ` (MAT converted @ ${conv.feePct}% fee: -${conv.feeEmr} EMR → +${conv.netEmr} EMR)`
        : '';
      const packLabel = evaluated.boxUsed
        ? `BOX (${evaluated.totalSlots} stacks, Tag ${txId})`
        : `Single Tag ${txId}`;

      await upsertDoc(
        'finance',
        activeBank.id,
        {
          ...(creditedEmr > 0
            ? {
                emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + creditedEmr).toFixed(2)),
              }
            : {}),
          ...(creditedMatIon > 0
            ? { matVaultIon: (activeBank.matVaultIon ?? 0) + creditedMatIon }
            : {}),
          lastMovementAt: new Date().toISOString(),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId,
              timestamp: nowStr(),
              type: 'Deposit',
              ...(creditedEmr > 0 ? { amountEmr: creditedEmr } : {}),
              ...(creditedMatIon > 0 ? { amountIon: creditedMatIon } : {}),
              branchCode,
              branchName,
              tellerMark,
              note: `Tagged Chest Deposit [${packLabel}]: ${evaluated.summary}${convSuffix} · Awaiting Deposit Checker`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );

      const dckRecordId = `fin_dck_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      await upsertDoc(
        'finance',
        dckRecordId,
        {
          kind: 'deposit_check',
          docId: dckDocId.slice(0, 40),
          depositTxId: txId.slice(0, 40),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id.slice(0, 128),
          bankDocId: activeBank.docId.slice(0, 40),
          branchCode: branchCode.slice(0, 32),
          branchName: branchName.slice(0, 120),
          chestStatus: 'InChest',
          verificationStatus: 'PendingCheck',
          depositAssetType: assetType,
          expectedEmr: evaluated.totalEmr,
          expectedMatIon: evaluated.totalMatIon,
          creditedEmr,
          creditedMatIon,
          conversionApplied,
          conversionFeePct: conv.feePct,
          conversionFeeEmr: conv.feeEmr,
          stacksUsed: evaluated.totalSlots,
          boxUsed: evaluated.boxUsed,
          expectedCountsSummary: evaluated.summary.slice(0, 240),
          mismatchAttempts: 0,
          status: 'Pending',
          madeByMark: tellerMark,
          approvalStatus: 'Pending_Gov_Worker',
        },
        true
      );

      const bigEqEmr = creditedEmr + ionToEmr(creditedMatIon, emrPerIon);
      await emitCivicAlert(upsertDoc, {
        citizenDocId: activeBank.citizenDocId || '',
        bankAccountId: activeBank.id,
        bankDocId: activeBank.docId,
        branchCode,
        alertType: 'Deposit',
        severity: bigEqEmr >= (activeBank.bigPaymentAlertEmr ?? 500) ? 'warning' : 'info',
        title: `Chest Deposit Staged (${txId})`,
        message: `${txId}: Staged ${evaluated.summary} (${packLabel}) on ${activeBank.docId} at ${branchCode} for Deposit Checker verification.`,
        amountEmr: bigEqEmr,
        madeByMark: tellerMark,
        dispatchLocal: Boolean(
          scopedCitizenDocId && scopedCitizenDocId === activeBank.citizenDocId
        ),
      });

      setTellerCounts({ ...EMPTY_PHYSICAL_COUNTS });
      setLastReceipt({
        txId,
        kind: evaluated.boxUsed
          ? 'Boxed Chest Deposit (> 1 Stack)'
          : 'Tagged Chest Deposit',
        summary: `${evaluated.summary}${convSuffix} → Placed in ${branchCode} Chest for Deposit Checker`,
        branch: `${branchCode} (${branchName})`,
      });
      notify(
        `${txId}: Tagged${evaluated.boxUsed ? ' & Boxed' : ''} deposit placed in ${branchCode} Chest for verification.`,
        'success'
      );
    });
  };

  // Bank Deposit Checker: Blind Verification -> Money Safe OR Recheck -> Reversal + Dual Audit
  const handleVerifyChestDeposit = async (chk: FinanceRecord) => {
    if (!isDepositChecker || verifyingCheckBusy) return;
    const counted = evaluatePhysicalCurrencyCounts(checkerCounts);
    if (counted.totalEmr <= 0 && counted.totalMatIon <= 0) {
      notify('Enter the physical items you counted before verifying.', 'error');
      return;
    }

    const expectedEmr = chk.expectedEmr ?? 0;
    const expectedMatIon = chk.expectedMatIon ?? 0;
    const isExactMatch =
      counted.totalEmr === expectedEmr && counted.totalMatIon === expectedMatIon;
    const checkerMark = (operatorSession?.officialMark || 'BANK-CHECKER').slice(0, 80);

    setVerifyingCheckBusy(true);
    try {
      await runSafe(async () => {
        if (isExactMatch) {
          const attempts = chk.mismatchAttempts ?? 0;
          await upsertDoc(
            'finance',
            chk.id,
            {
              chestStatus: 'InSafe',
              verificationStatus: 'Verified',
              status: 'Approved',
              approvedByMark: checkerMark,
              approvalStatus: 'Approved',
              ...(attempts === 0
                ? { counted1Summary: counted.summary.slice(0, 240) }
                : { counted2Summary: counted.summary.slice(0, 240) }),
            },
            false
          );
          setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
          setCheckerDepositLookup('');
          setSelectedCheckId('');
          notify(
            `${chk.depositTxId || chk.docId} MATCHED (${counted.summary})! Moved from Chest to Money Safe.`,
            'success'
          );
          return;
        }

        // Mismatch #1 -> Require Recheck (do NOT reverse yet)
        if ((chk.mismatchAttempts ?? 0) === 0) {
          await upsertDoc(
            'finance',
            chk.id,
            {
              verificationStatus: 'RecheckRequired',
              mismatchAttempts: 1,
              counted1Summary: counted.summary.slice(0, 240),
            },
            false
          );
          setSelectedCheckId(chk.id);
          setCheckerDepositLookup(chk.depositTxId || chk.docId);
          setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
          notify(
            `1st Count Mismatch on ${chk.depositTxId || chk.docId} (You counted: ${counted.summary}). Please RECHECK carefully and submit a 2nd blind count.`,
            'error'
          );
          return;
        }

        // Mismatch #2 -> Undo / Reverse Deposit + Open Dual Audit with Depositor & Teller
        const targetBank = bankAccounts.find(
          (b) => b.id === chk.bankAccountId || b.docId === chk.bankDocId
        );
        const reversalTxId = generateBankTxId('RF', chk.branchCode || 'REV');
        const revEmr = chk.creditedEmr ?? 0;
        const revIon = chk.creditedMatIon ?? 0;

        if (targetBank && (revEmr > 0 || revIon > 0)) {
          const reversalTx: BankTransaction = {
            id: `tx_${Date.now()}_rev`,
            txId: reversalTxId,
            timestamp: nowStr(),
            type: 'DepositReversal',
            ...(revEmr > 0 ? { amountEmr: -revEmr } : {}),
            ...(revIon > 0 ? { amountIon: -revIon } : {}),
            branchCode: chk.branchCode,
            branchName: chk.branchName,
            tellerMark: checkerMark,
            note: `Auto-Reversed Deposit ${chk.depositTxId || chk.docId} after 2nd Deposit Checker count mismatch (Pending Depositor & Teller audit)`,
          };
          await upsertDoc(
            'finance',
            targetBank.id,
            {
              ...(revEmr > 0
                ? {
                    emeraldBalance: Number(
                      Math.max(0, (targetBank.emeraldBalance ?? 0) - revEmr).toFixed(2)
                    ),
                  }
                : {}),
              ...(revIon > 0
                ? { matVaultIon: Math.max(0, (targetBank.matVaultIon ?? 0) - revIon) }
                : {}),
              transactions: [reversalTx, ...(targetBank.transactions || [])].slice(0, 100),
            },
            false
          );
        }

        await upsertDoc(
          'finance',
          chk.id,
          {
            chestStatus: 'HeldMismatch',
            verificationStatus: 'ReversedMismatch',
            status: 'Declined',
            mismatchAttempts: 2,
            counted2Summary: counted.summary.slice(0, 240),
            reversalTxId: reversalTxId.slice(0, 40),
            depositorCheckStatus: 'Pending',
            tellerCheckStatus: 'Pending',
            approvedByMark: checkerMark,
            approvalStatus: 'Declined',
          },
          false
        );

        if (chk.citizenDocId) {
          const alrDocId = generateDocId('ALR', chk.branchCode || 'CHK');
          await upsertDoc(
            'finance',
            `fin_alr_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            {
              kind: 'bank_alert',
              docId: alrDocId.slice(0, 40),
              citizenDocId: chk.citizenDocId.slice(0, 40),
              bankAccountId: (chk.bankAccountId || '').slice(0, 128),
              bankDocId: (chk.bankDocId || '').slice(0, 40),
              branchCode: (chk.branchCode || 'BR-MAIN').slice(0, 32),
              alertType: 'DepositMismatch',
              severity: 'high',
              title: `Deposit ${chk.depositTxId || chk.docId} Undone — Count Mismatch`.slice(0, 120),
              message: `Deposit ${chk.depositTxId} (${chk.expectedCountsSummary}) did not match the Chest Check twice (Checker counted ${counted.summary}). Reversed (${reversalTxId}). Open Requests & Alerts to submit your Depositor check response alongside Teller ${chk.madeByMark || ''}.`.slice(0, 320),
              amountEmr: revEmr,
              read: false,
              status: 'Active',
              madeByMark: checkerMark,
              approvedByMark: checkerMark,
              approvalStatus: 'Approved',
            },
            true
          );
        }

        setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
        setCheckerDepositLookup('');
        setSelectedCheckId('');
        notify(
          `${chk.depositTxId || chk.docId} REVERSED (${reversalTxId}) after 2nd mismatch! Audit queries sent to Depositor & Teller.`,
          'error'
        );
      });
    } finally {
      setVerifyingCheckBusy(false);
    }
  };

  const handleSubmitTellerAuditResponse = async (chk: FinanceRecord) => {
    const resp = (tellerAuditNotes[chk.id] || '').trim();
    if (!resp) {
      notify('Enter an explanation from the Bank Teller before submitting.', 'error');
      return;
    }
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        chk.id,
        {
          tellerCheckStatus: 'Responded',
          tellerResponse: `${resp} (By ${operatorSession?.officialMark || 'Teller'})`.slice(0, 320),
        },
        false
      );
      setTellerAuditNotes((prev) => ({ ...prev, [chk.id]: '' }));
      notify(`Submitted Bank Teller audit explanation for ${chk.depositTxId || chk.docId}`, 'success');
    });
  };

  const handleCloseDepositMismatchAudit = async (chk: FinanceRecord) => {
    if (!isDepositChecker) return;
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        chk.id,
        {
          verificationStatus: 'Closed',
          approvedByMark: (operatorSession?.officialMark || 'BANK-CHECKER').slice(0, 80),
        },
        false
      );
      notify(`Closed mismatch audit for ${chk.depositTxId || chk.docId}`, 'info');
    });
  };

  const handleExchange = async () => {
    if (!isBankTeller || !activeBank || exchangeAmt <= 0 || !isAccountAtActiveBranch) return;
    const branchCode = activeBranch?.branchCode || activeBranch?.docId || activeBank.branchCode || 'BR-MC01-MAIN';
    const branchName = activeBranch?.branchName || activeBank.branchName || branchCode;
    const parsedCustomRate = customEmrPerIon.trim() ? Number(customEmrPerIon) : NaN;
    const hasCustomRate = Number.isFinite(parsedCustomRate) && parsedCustomRate > 0;
    const effectiveEmrPerIon = hasCustomRate ? parsedCustomRate : emrPerIon;
    const quote = calculateCurrencyExchange({
      dir: exchangeDir,
      mode: exchangeMode,
      amount: exchangeAmt,
      emrPerIon: effectiveEmrPerIon,
      customFeePct: useCustomExchangeFee ? exchangeMatFeePct : null,
    });
    const txId = generateBankTxId('TR', hasCustomRate || quote.isCustomFee ? 'TLR' : 'EX');
    const rateTag = hasCustomRate
      ? `Custom Rate 1 ION = ${effectiveEmrPerIon} EMR`
      : `Rate 1 ION = ${effectiveEmrPerIon} EMR`;
    const feeTag = quote.isCustomFee
      ? `Custom Fee ${quote.feePct}%`
      : `Tier ${quote.tierLabel} (${quote.feePct}%)`;

    await runSafe(async () => {
      if (exchangeDir === 'MAT_TO_EMR') {
        if ((activeBank.matVaultIon ?? 0) < quote.sourceDebitIon) {
          notify(
            `Insufficient Mat Vault ION. Need ${formatMat(quote.sourceDebitIon)}, have ${formatMat(activeBank.matVaultIon ?? 0)}.`,
            'error'
          );
          return;
        }
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            matVaultIon: roundIonTenths(Math.max(0, (activeBank.matVaultIon ?? 0) - quote.sourceDebitIon)),
            emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + quote.targetCreditEmr).toFixed(2)),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'Exchange',
                amountIon: -quote.sourceDebitIon,
                amountEmr: quote.targetCreditEmr,
                branchCode,
                branchName,
                note: `Teller Exchange ${formatMat(quote.sourceDebitIon)} → ${quote.targetCreditEmr.toLocaleString()} EMR · ${quote.formulaText} · ${feeTag} · ${rateTag}${exchangeMode === 'receive' ? ' · Exact Target' : ''}`,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
        notify(
          `${txId}: Exchanged ${formatMat(quote.sourceDebitIon)} → ${quote.targetCreditEmr.toLocaleString()} EMR (${feeTag})`,
          'success'
        );
      } else {
        if ((activeBank.emeraldBalance ?? 0) < quote.sourceDebitEmr) {
          notify(
            `Insufficient EMR balance. Need ${quote.sourceDebitEmr.toLocaleString()} EMR, have ${(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR.`,
            'error'
          );
          return;
        }
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - quote.sourceDebitEmr).toFixed(2)),
            matVaultIon: roundIonTenths((activeBank.matVaultIon ?? 0) + quote.targetCreditIon),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'Exchange',
                amountEmr: -quote.sourceDebitEmr,
                amountIon: quote.targetCreditIon,
                branchCode,
                branchName,
                note: `Teller Exchange ${quote.sourceDebitEmr.toLocaleString()} EMR → ${formatMat(quote.targetCreditIon)} · ${quote.formulaText} · ${feeTag} · ${rateTag}${exchangeMode === 'receive' ? ' · Exact Target' : ''}`,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
        notify(
          `${txId}: Exchanged ${quote.sourceDebitEmr.toLocaleString()} EMR → ${formatMat(quote.targetCreditIon)} (${feeTag})`,
          'success'
        );
      }
    });
  };

  // Issue Debit or Credit Card (RuPay / Visa / Mastercard) — Home Branch Teller Only
  const handleIssueCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBankTeller || !activeBank || !isAccountAtActiveBranch) return;
    const gen = generateCardNumber(newCardNetwork);
    const docId = generateDocId('CD', activeBank.areaCode || 'BNK');
    const mark = (operatorSession?.officialMark || 'BANK-TELLER').slice(0, 80);
    const isUpiCredit = newCardType === 'Credit' && newCardNetwork === 'RuPay';
    const qPayEligible = newCardNetwork === 'Visa' || newCardNetwork === 'Mastercard';

    const clampedCreditLimit = Math.min(
      MAX_CREDIT_SPENDING_LIMIT_EMR,
      Math.max(MIN_CREDIT_SPENDING_LIMIT_EMR, Number(newCardCreditLimit) || 1000)
    );
    const maxDebitWithdraw = getMaxDebitWithdrawalLimitEmr(activeBank.emeraldBalance ?? 0);
    const clampedDebitWithdraw = Math.min(
      maxDebitWithdraw,
      Math.max(0, Number(newCardDebitLimit) || Math.min(maxDebitWithdraw, DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR))
    );
    const initTxLimit =
      newCardType === 'Credit'
        ? clampedCreditLimit
        : DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR;
    const initWithdrawLimit =
      newCardType === 'Credit'
        ? Math.max(1, Math.floor(clampedCreditLimit * CREDIT_WITHDRAWAL_MAX_PCT))
        : clampedDebitWithdraw;
    const initQPayLimit = qPayEligible
      ? Math.max(1, Math.floor(initTxLimit * QPAY_MAX_PCT_OF_TX_LIMIT))
      : undefined;

    const pickedCardTier = qPayEligible
      ? cardTiersList.find((t) => t.id === newCardTierId && t.networks.includes(newCardNetwork)) ||
        cardTiersList.find((t) => t.networks.includes(newCardNetwork)) ||
        cardTiersList[0]
      : undefined;

    if (pickedCardTier && typeof pickedCardTier.maxSupply === 'number' && pickedCardTier.maxSupply > 0) {
      const issued = getCardTierIssuedCount(pickedCardTier.id, bankCards);
      if (issued >= pickedCardTier.maxSupply) {
        notify(
          `Limited card "${pickedCardTier.name}" is sold out (${issued}/${pickedCardTier.maxSupply} issued).`,
          'error'
        );
        return;
      }
    }

    const pickedRewardTier = qPayEligible
      ? (newCardRewardTierId ? rewardTiersList.find((r) => r.id === newCardRewardTierId) : undefined) ||
        (pickedCardTier?.defaultRewardTierId
          ? rewardTiersList.find((r) => r.id === pickedCardTier.defaultRewardTierId)
          : undefined) ||
        rewardTiersList[0]
      : undefined;

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        `fin_cd_${Date.now()}`,
        {
          kind: 'card',
          docId,
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: (activeBank.branchCode || activeBranch?.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          cardType: newCardType,
          cardNetwork: newCardNetwork,
          cardNumber: gen.formatted,
          cardLast4: gen.last4,
          cardExpiry: gen.expiry,
          cardExpThresholdPct: DEFAULT_CARD_EXP_THRESHOLD_PCT,
          cardWithdrawalLimitEmr: initWithdrawLimit,
          transactionLimitEmr: initTxLimit,
          quickPayEnabled: false,
          ...(initQPayLimit !== undefined ? { quickPayLimitEmr: initQPayLimit } : {}),
          ...(isUpiCredit ? { upiPayLimitEmr: initTxLimit } : {}),
          ...(newCardType === 'Credit'
            ? {
                creditLimitEmr: clampedCreditLimit,
                creditUsedEmr: 0,
                interestRatePct: getCreditCardInterestRatePct({ cardNetwork: newCardNetwork }),
                creditInterestAccruedEmr: 0,
              }
            : {}),
          upiCreditEnabled: isUpiCredit,
          ...(pickedCardTier
            ? {
                cardTierId: pickedCardTier.id.slice(0, 64),
                cardTierName: pickedCardTier.name.slice(0, 48),
                cardTierRank: Math.max(0, Number(pickedCardTier.rank) || 0),
              }
            : {}),
          ...(pickedRewardTier
            ? {
                rewardTierId: pickedRewardTier.id.slice(0, 64),
                rewardTierName: pickedRewardTier.name.slice(0, 48),
                rewardTierRank: Math.max(0, Number(pickedRewardTier.rank) || 0),
              }
            : {}),
          status: 'Active',
          madeByMark: mark,
          approvedByMark: mark,
          approvalStatus: 'Approved',
        },
        true
      );

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_cd`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', activeBank.areaCode || 'CRD'),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          alertType: 'CardActivity',
          severity: 'info',
          title: `New ${newCardNetwork} ${newCardType} Card Issued (${docId})`.slice(0, 120),
          message: `${newCardNetwork} ${newCardType} •••• ${gen.last4} linked to ${activeBank.docId}.${
            isUpiCredit
              ? ' Enabled for Pay-Later UPI!'
              : qPayEligible
              ? ' Quick Pay (Q Pay) is disabled by default — enable anytime in Card Limits.'
              : ''
          }`.slice(0, 320),
          read: false,
          status: 'Active',
          madeByMark: mark,
        },
        true
      );

      setShowIssueCard(false);
      notify(`Issued ${newCardNetwork} ${newCardType} Card ${docId} (•••• ${gen.last4})`, 'success');
    });
  };

  const handleToggleFreezeCard = async (card: FinanceRecord) => {
    const nextStatus = card.status === 'Frozen' ? 'Active' : 'Frozen';
    await runSafe(async () => {
      await upsertDoc('finance', card.id, { status: nextStatus }, false);
      if (activeBank) {
        await upsertDoc(
          'finance',
          `fin_alr_${Date.now()}_frz`,
          {
            kind: 'bank_alert',
            docId: generateDocId('ALR', activeBank.areaCode || 'CRD'),
            citizenDocId: (card.citizenDocId || activeBank.citizenDocId || '').slice(0, 40),
            bankAccountId: activeBank.id,
            bankDocId: activeBank.docId,
            branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
            alertType: 'CardActivity',
            severity: nextStatus === 'Frozen' ? 'warning' : 'info',
            title: `Card ${nextStatus}: ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`.slice(0, 120),
            message: `Card ${card.docId} is now ${nextStatus}.`.slice(0, 320),
            read: false,
            status: 'Active',
            madeByMark: (operatorSession?.officialMark || card.citizenDocId || 'HOLDER').slice(0, 80),
          },
          true
        );
      }
      notify(`Card ${card.docId} is now ${nextStatus}`, 'info');
    });
  };

  const openCardLimitsEditor = (card: FinanceRecord) => {
    const lim = getCardLimits(card, activeBank?.emeraldBalance ?? 0);
    setEditingLimitsCardId(card.id);
    setEditCardSpendingLimit(lim.bankSpendingLimitEmr || 1000);
    setEditCardTxLimit(lim.transactionLimitEmr);
    setEditCardWithdrawLimit(lim.withdrawalLimitEmr);
    setEditCardQPayEnabled(lim.quickPayEnabled);
    setEditCardQPayLimit(lim.quickPayLimitEmr || lim.maxQuickPayLimitEmr || 250);
    setEditCardUpiPayLimit(lim.upiPayLimitEmr || lim.maxUpiPayLimitEmr || lim.transactionLimitEmr);
    setEditCardExpThresholdPct(clampCardExpThresholdPct(card.cardExpThresholdPct));
    setEditCardTierId(
      isVisaOrMastercard(card) ? resolveCardTier(card, registry).id : ''
    );
    setEditCardRewardTierId(
      isVisaOrMastercard(card) ? resolveCardRewardTier(card, registry).id : ''
    );
    setEditCardRewardBoostPct(Math.max(0, Math.min(25, Number(card.rewardBoostPct ?? 0))));
  };

  const handleSaveCardLimits = async (card: FinanceRecord) => {
    if (!canEditLimits) return;
    const isCredit = card.cardType === 'Credit';
    const qPayEligible = isQuickPayNetworkEligible(card);
    const isRuPayCredit = isCredit && card.cardNetwork === 'RuPay' && card.upiCreditEnabled !== false;
    const canEditBankSpendingLimit = isCredit && isBankTeller && isAccountAtActiveBranch;

    const effectiveSpendingLimit = isCredit
      ? canEditBankSpendingLimit
        ? Math.min(
            MAX_CREDIT_SPENDING_LIMIT_EMR,
            Math.max(MIN_CREDIT_SPENDING_LIMIT_EMR, Number(editCardSpendingLimit) || 1000)
          )
        : getCardLimits(card).bankSpendingLimitEmr
      : 0;

    const maxTx = isCredit ? effectiveSpendingLimit : MAX_DEBIT_TRANSACTION_LIMIT_EMR;
    const clampedTx = Math.min(maxTx, Math.max(1, Number(editCardTxLimit) || maxTx));

    const maxWithdraw = isCredit
      ? Math.max(1, Math.floor(effectiveSpendingLimit * CREDIT_WITHDRAWAL_MAX_PCT))
      : getMaxDebitWithdrawalLimitEmr(activeBank?.emeraldBalance ?? 0);
    const clampedWithdraw = Math.min(
      maxWithdraw,
      Math.max(0, Number(editCardWithdrawLimit) || 0)
    );

    const maxQPay = qPayEligible
      ? Math.max(1, Math.floor(clampedTx * QPAY_MAX_PCT_OF_TX_LIMIT))
      : 0;
    const clampedQPayEnabled = qPayEligible && Boolean(editCardQPayEnabled);
    const clampedQPayLimit = qPayEligible
      ? Math.min(maxQPay, Math.max(1, Number(editCardQPayLimit) || maxQPay))
      : 0;

    const clampedUpiLimit = isRuPayCredit
      ? Math.min(clampedTx, Math.max(1, Number(editCardUpiPayLimit) || clampedTx))
      : undefined;

    const clampedExpPct = clampCardExpThresholdPct(editCardExpThresholdPct);

    const patch: Record<string, unknown> = {
      transactionLimitEmr: clampedTx,
      cardWithdrawalLimitEmr: clampedWithdraw,
      quickPayEnabled: clampedQPayEnabled,
      cardExpThresholdPct: clampedExpPct,
    };
    if (qPayEligible) {
      patch.quickPayLimitEmr = clampedQPayLimit;
    }
    if (canEditBankSpendingLimit) {
      patch.creditLimitEmr = effectiveSpendingLimit;
    }
    if (clampedUpiLimit !== undefined) {
      patch.upiPayLimitEmr = clampedUpiLimit;
    }
    if (qPayEligible && isBankTeller && isAccountAtActiveBranch && editCardTierId) {
      const picked = cardTiersList.find((t) => t.id === editCardTierId);
      if (picked) {
        if (
          picked.id !== card.cardTierId &&
          typeof picked.maxSupply === 'number' &&
          picked.maxSupply > 0 &&
          getCardTierIssuedCount(picked.id, bankCards) >= picked.maxSupply
        ) {
          notify(
            `Limited card "${picked.name}" is sold out (${picked.maxSupply}/${picked.maxSupply} issued).`,
            'error'
          );
          return;
        }
        patch.cardTierId = picked.id.slice(0, 64);
        patch.cardTierName = picked.name.slice(0, 48);
        patch.cardTierRank = Math.max(0, Number(picked.rank) || 0);
      }
      const pickedReward = rewardTiersList.find((r) => r.id === editCardRewardTierId);
      if (pickedReward) {
        patch.rewardTierId = pickedReward.id.slice(0, 64);
        patch.rewardTierName = pickedReward.name.slice(0, 48);
        patch.rewardTierRank = Math.max(0, Number(pickedReward.rank) || 0);
      }
      patch.rewardBoostPct = Math.max(0, Math.min(25, Number(editCardRewardBoostPct) || 0));
    }

    await runSafe(async () => {
      await upsertDoc('finance', card.id, patch, false);
      if (activeBank) {
        await upsertDoc(
          'finance',
          `fin_alr_${Date.now()}_clim`,
          {
            kind: 'bank_alert',
            docId: generateDocId('ALR', activeBank.areaCode || 'CLM'),
            citizenDocId: (card.citizenDocId || activeBank.citizenDocId || '').slice(0, 40),
            bankAccountId: activeBank.id,
            bankDocId: activeBank.docId,
            branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
            alertType: 'LimitChange',
            severity: 'info',
            title: `Card Limits Updated (${card.cardNetwork} •••• ${card.cardLast4})`.slice(0, 120),
            message: `${
              isCredit ? `Bank Limit: ${effectiveSpendingLimit.toLocaleString()} EMR · ` : ''
            }Tx: ${clampedTx.toLocaleString()} EMR · EXP ≥ ${clampedExpPct}% · PIN ≥ 50% · Withdraw: ${clampedWithdraw.toLocaleString()} EMR${
              qPayEligible
                ? ` · Q Pay: ${clampedQPayEnabled ? `ON (${clampedQPayLimit.toLocaleString()} EMR)` : 'OFF'}`
                : ''
            }${clampedUpiLimit !== undefined ? ` · UPI Pay: ${clampedUpiLimit.toLocaleString()} EMR` : ''}.`.slice(
              0,
              320
            ),
            read: false,
            status: 'Active',
            madeByMark: (operatorSession?.officialMark || card.citizenDocId || 'HOLDER').slice(0, 80),
          },
          true
        );
      }
      setEditingLimitsCardId('');
      notify(`Saved limits for ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`, 'success');
    });
  };

  // Credit Card Direct Purchase (Pay Later — Visa / Mastercard / RuPay)
  const executeCreditCardSpend = async (card: FinanceRecord) => {
    if (!activeBank || cardSpendAmt <= 0 || card.status === 'Frozen') return;
    const limits = getCardLimits(card);
    if (cardSpendAmt > limits.transactionLimitEmr) {
      notify(
        `Exceeds card Transaction Limit (${limits.transactionLimitEmr.toLocaleString()} EMR) on ${card.cardNetwork} Credit •••• ${card.cardLast4}.`,
        'error'
      );
      return;
    }
    const avail = Math.max(0, limits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0));
    if (cardSpendAmt > avail) {
      notify(`Exceeds available credit (${avail.toLocaleString()} EMR) on ${card.cardNetwork} Credit •••• ${card.cardLast4}.`, 'error');
      return;
    }
    const txId = generateBankTxId('CC', card.cardNetwork || 'CRD');
    await runSafe(async () => {
      const spendNote = cardSpendMemo.trim() || `Pay-Later Card Spend (${card.cardNetwork} •••• ${card.cardLast4})`;
      const spendBillItems: BillLineItem[] =
        cardSpendItems.length > 0
          ? cardSpendItems
          : [
              {
                id: `li_cc_${Date.now()}`,
                name: spendNote.slice(0, 80),
                qty: 1,
                unitPriceEmr: roundEmrPrice(cardSpendAmt),
                totalEmr: roundEmrPrice(cardSpendAmt),
              },
            ];
      const spendSubtotal = roundEmrPrice(spendBillItems.reduce((s, it) => s + it.totalEmr, 0));
      const createdSpendBill = await createTransactionBill({
        upsertDoc,
        txId,
        paymentMode: 'CreditCard',
        isCashRegistered: false,
        buyerCitizenDocId: activeBank.citizenDocId || 'UNKNOWN',
        buyerUsername: citizens.find((c) => c.docId === activeBank.citizenDocId)?.username || activeBank.citizenDocId || 'Citizen',
        sellerName: `${card.cardNetwork} Credit •••• ${card.cardLast4}`,
        branchCode: activeBank.branchCode,
        items: spendBillItems,
        subtotalEmr: spendSubtotal > 0 ? spendSubtotal : cardSpendAmt,
        taxEmr: 0,
        totalEmr: roundEmrPrice(cardSpendAmt),
        totalIon: emrPerIon > 0 ? roundIonTenths(cardSpendAmt / emrPerIon) : undefined,
        status: 'Paid',
        note: spendNote,
        madeByMark: operatorSession?.officialMark || `CZ:${activeBank.citizenDocId || 'USER'}`,
        scopeCode: card.cardNetwork || 'CRD',
      });

      await upsertDoc(
        'finance',
        card.id,
        { creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + cardSpendAmt).toFixed(2)) },
        false
      );
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId,
              timestamp: nowStr(),
              type: 'CreditCardSpend',
              amountEmr: -cardSpendAmt,
              counterparty: `${card.cardNetwork} Credit •••• ${card.cardLast4}`,
              cardId: card.id,
              cardLast4: card.cardLast4,
              cardNetwork: card.cardNetwork,
              paymentMethod: 'CreditSpend',
              billDocId: createdSpendBill.docId,
              billItems: createdSpendBill.items,
              note: spendNote,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
      await maybeEmitBigPaymentAlert(
        activeBank,
        cardSpendAmt,
        `Big Credit Card Spend (${cardSpendAmt.toLocaleString()} EMR)`,
        `${txId}: Charged ${cardSpendAmt.toLocaleString()} EMR to ${card.cardNetwork} Credit •••• ${card.cardLast4} (${spendNote}).`
      );
      let cbNote = '';
      if (isVisaOrMastercard(card)) {
        const cbRes = await queueCardCashbackIfEligible({
          upsertDoc,
          card,
          bankAccount: activeBank,
          txId,
          amountEmr: cardSpendAmt,
          registry,
        });
        if (cbRes.queuedCount > 0) {
          cbNote = ` · +${cbRes.totalRewardEmr.toLocaleString()} EMR cashback scheduled (7d)`;
        }
        if (cbRes.pointsEarned > 0) {
          cbNote += ` · +${cbRes.pointsEarned.toLocaleString()} pts`;
        }
      } else {
        const pts = await awardRewardPointsForSpend({
          upsertDoc,
          bankAccount: activeBank,
          amountEmr: cardSpendAmt,
          card,
          registry,
        });
        if (pts > 0) cbNote = ` · +${pts.toLocaleString()} pts`;
      }
      setCardSpendTargetId('');
      setCardSpendMemo('');
      setCardSpendItems([]);
      notify(
        `${txId}: Charged ${cardSpendAmt} EMR to ${card.cardNetwork} Credit •••• ${card.cardLast4} (${createdSpendBill.docId})${cbNote}`,
        'success'
      );
    });
  };

  const handleCreditCardSpend = async (card: FinanceRecord) => {
    if (!activeBank || cardSpendAmt <= 0 || card.status === 'Frozen') return;
    const limits = getCardLimits(card);
    if (cardSpendAmt > limits.transactionLimitEmr) {
      notify(
        `Exceeds card Transaction Limit (${limits.transactionLimitEmr.toLocaleString()} EMR) on ${card.cardNetwork} Credit •••• ${card.cardLast4}.`,
        'error'
      );
      return;
    }
    const avail = Math.max(0, limits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0));
    if (cardSpendAmt > avail) {
      notify(`Exceeds available credit (${avail.toLocaleString()} EMR) on ${card.cardNetwork} Credit •••• ${card.cardLast4}.`, 'error');
      return;
    }
    if ((card.cardPinSet && card.cardPinHash) || isCitizenOtpMode(holderCitizen)) {
      setPinPrompt({
        title: `Authorize ${card.cardNetwork} Credit Spend`,
        subtitle: `Charge ${cardSpendAmt.toLocaleString()} EMR to •••• ${card.cardLast4} (Pay Later)`,
        pinLabel: 'Card PIN',
        pinLengthHint: '4 digits',
        expectedHash: card.cardPinHash,
        onConfirm: async () => {
          await executeCreditCardSpend(card);
        },
      });
      return;
    }
    await executeCreditCardSpend(card);
  };

  // Credit Monthly Automatic Idle-Balance Interest (2% -> 10% curve) to Bank Account
  const handleCreditBankIdleInterest = async () => {
    if (!activeBank) return;
    const summary = computeBankIdleInterestSummary(activeBank);
    if (summary.idleEligibleEmr <= 0 || summary.projectedMonthlyInterestEmr <= 0) {
      notify('No untouched 30-day idle balance available to earn interest.', 'info');
      return;
    }
    if (!summary.cycleReady && !isBankTeller) {
      const daysLeft = Math.max(1, 30 - (summary.daysSinceLastCredit ?? 0));
      notify(
        `Monthly interest was already credited ${summary.daysSinceLastCredit}d ago. Next automatic cycle unlocks in ${daysLeft}d.`,
        'info'
      );
      return;
    }

    const payout = summary.projectedMonthlyInterestEmr;
    const txId = generateBankTxId('DP', 'INT');
    const isoNow = new Date().toISOString().slice(0, 40);
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + payout).toFixed(2)),
          lastInterestCreditedAt: isoNow,
          totalInterestEarnedEmr: Number((summary.totalInterestEarnedEmr + payout).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}_bint`,
              txId,
              timestamp: nowStr(),
              type: 'InterestPayout',
              amountEmr: payout,
              branchCode: activeBank.branchCode,
              branchName: activeBank.branchName,
              note: `Monthly Idle-Balance Interest (${summary.ratePct.toFixed(2)}% ${summary.tierName} on ${summary.idleEligibleEmr.toLocaleString()} EMR untouched 30d)`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_int`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', activeBank.areaCode || 'INT'),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          alertType: 'InterestPayout',
          severity: 'info',
          title: `Bank Interest Credited (+${payout.toLocaleString()} EMR)`.slice(0, 120),
          message: `${txId}: Earned ${summary.ratePct.toFixed(2)}% (${summary.tierName}) on ${summary.idleEligibleEmr.toLocaleString()} EMR idle balance in ${activeBank.docId}.`.slice(
            0,
            320
          ),
          amountEmr: payout,
          read: false,
          status: 'Active',
          madeByMark: (operatorSession?.officialMark || 'CIVIC-BANK-AUTO').slice(0, 80),
        },
        true
      );
      notify(
        `${txId}: Credited +${payout.toLocaleString()} EMR (${summary.ratePct.toFixed(2)}% idle interest) to ${activeBank.docId}`,
        'success'
      );
    });
  };

  // Submit Fraud Dispute / Refund Request from Account Ledger
  const handleSubmitFraudDispute = async (tx: BankTransaction) => {
    if (!activeBank) return;
    const policy = evaluateTransactionDisputePolicy(tx, bankCards, merchants);
    if (!policy.canOpenDispute || !policy.disputeSourceType) {
      notify(policy.policyLabel, 'error');
      return;
    }
    if (policy.requiresFraudProof && disputeProof.trim().length < 8) {
      notify(
        'Quick Pay transactions are NON-REFUNDABLE unless you provide proof of fraud / non-user transaction (at least 8 characters) or the merchant is flagged as fraud.',
        'error'
      );
      return;
    }

    const amt = Math.abs(Number(tx.amountEmr ?? 0));
    const frdDocId = generateDocId('FRD', activeBank.areaCode || 'BNK');
    const mark = (
      operatorSession?.officialMark ||
      holderCitizen?.username ||
      activeBank.citizenDocId ||
      'CITIZEN'
    ).slice(0, 80);

    await runSafe(async () => {
      await upsertDoc(
        'finance',
        `fin_frd_${Date.now()}`,
        {
          kind: 'bank_request',
          requestType: 'FraudDispute',
          docId: frdDocId.slice(0, 40),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id.slice(0, 128),
          bankDocId: activeBank.docId.slice(0, 40),
          branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          disputedTxId: (tx.txId || tx.id).slice(0, 64),
          disputedAmountEmr: Number(amt.toFixed(2)),
          disputeSourceType: policy.disputeSourceType,
          fraudProof: (
            disputeProof.trim() ||
            (policy.merchantFlaggedFraud
              ? 'Merchant already flagged as fraudulent by Federal Bank.'
              : 'Credit card transaction ≥ 10% of total limit reported as unauthorized.')
          ).slice(0, 320),
          reason: (
            disputeReason.trim() ||
            (policy.isQuickPay
              ? 'Quick Pay unauthorized/fraudulent charge dispute'
              : `Credit card fraud report (${policy.creditPctOfTotalLimit ?? 10}% of total limit)`)
          ).slice(0, 240),
          ...(tx.merchantId ? { merchantId: tx.merchantId.slice(0, 128) } : {}),
          ...(tx.merchantDocId ? { merchantDocId: tx.merchantDocId.slice(0, 40) } : {}),
          ...(tx.merchantName || tx.counterparty
            ? { merchantName: (tx.merchantName || tx.counterparty || '').slice(0, 100) }
            : {}),
          ...(tx.cardId ? { cardId: tx.cardId.slice(0, 128) } : {}),
          ...(tx.cardLast4 ? { cardLast4: tx.cardLast4.slice(0, 8) } : {}),
          ...(tx.cardNetwork ? { cardNetwork: tx.cardNetwork } : {}),
          status: 'Pending',
          madeByMark: mark,
          approvedByMark: 'Pending Review',
          approvalStatus: 'Pending_Gov_Worker',
        },
        true
      );

      // Mark transaction as disputeStatus: 'Pending'
      const updatedTxs = (activeBank.transactions || []).map((t) =>
        t.id === tx.id ? { ...t, disputeStatus: 'Pending' as const } : t
      );
      await upsertDoc('finance', activeBank.id, { transactions: updatedTxs }, false);

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_frd`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', activeBank.areaCode || 'FRD'),
          citizenDocId: (activeBank.citizenDocId || '').slice(0, 40),
          bankAccountId: activeBank.id,
          bankDocId: activeBank.docId,
          branchCode: (activeBank.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          alertType: 'FraudDispute',
          severity: 'high',
          title: `Fraud Dispute Filed (${frdDocId} · ${amt.toLocaleString()} EMR)`.slice(0, 120),
          message: `Disputed ${policy.disputeSourceType} transaction ${tx.txId || tx.id} (${amt.toLocaleString()} EMR). Awaiting Bank Manager refund review in Requests & Alerts.`.slice(
            0,
            320
          ),
          amountEmr: Number(amt.toFixed(2)),
          read: false,
          status: 'Active',
          madeByMark: mark,
        },
        true
      );

      setDisputingTxId('');
      setDisputeReason('');
      setDisputeProof('');
      notify(
        `Submitted Fraud Dispute ${frdDocId} (${amt.toLocaleString()} EMR) to Bank Requests & Alerts.`,
        'success'
      );
    });
  };

  // Settle Credit Card Bill (Principal + Accrued Network Interest) from Linked Bank Account EMR Balance
  const handlePayCreditBill = async (card: FinanceRecord) => {
    if (!activeBank) return;
    const calc = calculateMonthlyCreditCardInterest(card);
    const due = calc.totalDueEmr;
    if (due <= 0) {
      notify('No balance due on this credit card.', 'info');
      return;
    }
    if ((activeBank.emeraldBalance ?? 0) < due) {
      notify(`Insufficient EMR balance (${activeBank.emeraldBalance ?? 0} EMR) to pay ${due} EMR bill (auto-includes ${calc.accruedInterestEmr} EMR ${calc.ratePct}% interest).`, 'error');
      return;
    }
    const txId = generateBankTxId('CC', 'BILL');
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        card.id,
        { creditUsedEmr: 0, creditInterestAccruedEmr: 0 },
        false
      );
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - due).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId,
              timestamp: nowStr(),
              type: 'CreditCardBill',
              amountEmr: -due,
              cardId: card.id,
              cardLast4: card.cardLast4,
              cardNetwork: card.cardNetwork,
              counterparty: `${card.cardNetwork} Credit •••• ${card.cardLast4}`,
              note: `Settled ${card.cardNetwork} Credit Card Bill (${card.docId}${calc.accruedInterestEmr > 0 ? ` · auto-incl. ${calc.accruedInterestEmr} EMR ${calc.ratePct}% interest` : ''})`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
      await maybeEmitBigPaymentAlert(
        activeBank,
        due,
        `Big Credit Bill Payment (${due.toLocaleString()} EMR)`,
        `${txId}: Paid ${due.toLocaleString()} EMR bill for ${card.cardNetwork} Credit •••• ${card.cardLast4} from ${activeBank.docId}.`
      );
      notify(`${txId}: Paid ${due.toLocaleString()} EMR bill for ${card.cardNetwork} Credit •••• ${card.cardLast4}${calc.accruedInterestEmr > 0 ? ` (incl. ${calc.accruedInterestEmr.toLocaleString()} EMR ${calc.ratePct}% interest)` : ''}`, 'success');
    });
  };

  // Send Instant UPI Payment — EMR: Bank Balance OR RuPay Credit Card; MAT (ION): Bank-to-Bank ONLY!
  const executeUpiPayment = async () => {
    if (!activeBank || !resolvedUpiRecipient?.found) return;
    const isMatUpi = upiCurrency === 'MAT';
    const safeIon = roundIonTenths(upiAmountIon);
    if (isMatUpi ? safeIon <= 0 : upiAmountEmr <= 0) return;
    const targetBank = resolvedUpiRecipient.bank;

    if (isMatUpi && upiSource.startsWith('card:')) {
      notify('MAT (ION) UPI transfers are bank-to-bank only. Cards cannot send MAT.', 'error');
      return;
    }

    const usingRuPayCredit = !isMatUpi && upiSource.startsWith('card:');
    const ruPayCard = usingRuPayCredit
      ? citizenRuPayCreditCards.find((c) => c.id === upiSource.slice(5))
      : undefined;

    if (!usingRuPayCredit && targetBank.id === activeBank.id) {
      notify('Cannot send a UPI payment to the exact same bank account.', 'error');
      return;
    }

    const equivEmr = isMatUpi ? ionToEmr(safeIon, emrPerIon) : upiAmountEmr;

    if (usingRuPayCredit) {
      if (!ruPayCard) {
        notify('Selected RuPay Credit Card is not active.', 'error');
        return;
      }
      const cLim = getCardLimits(ruPayCard);
      if (upiAmountEmr > cLim.upiPayLimitEmr) {
        notify(
          `Exceeds RuPay Credit UPI Pay Limit (${cLim.upiPayLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      if (upiAmountEmr > cLim.transactionLimitEmr) {
        notify(
          `Exceeds card Transaction Limit (${cLim.transactionLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      const availCredit = Math.max(0, cLim.bankSpendingLimitEmr - (ruPayCard.creditUsedEmr ?? 0));
      if (availCredit < upiAmountEmr) {
        notify(
          `Insufficient RuPay Credit limit. Available: ${availCredit.toLocaleString()} EMR.`,
          'error'
        );
        return;
      }
    } else {
      const bankUpiMax = getBankAccountLimits(activeBank).upiPayLimitEmr;
      if (equivEmr > bankUpiMax) {
        notify(
          isMatUpi
            ? `${formatMat(safeIon)} (≈ ${equivEmr.toLocaleString()} EMR) exceeds account UPI Pay Limit (${bankUpiMax.toLocaleString()} EMR).`
            : `Exceeds account UPI Pay Limit (${bankUpiMax.toLocaleString()} EMR). Adjust it in Limits & Alerts.`,
          'error'
        );
        return;
      }
      if (isMatUpi) {
        if ((activeBank.matVaultIon ?? 0) < safeIon) {
          notify(
            `Insufficient Mat Vault ION. Have ${formatMat(activeBank.matVaultIon ?? 0)}.`,
            'error'
          );
          return;
        }
      } else if ((activeBank.emeraldBalance ?? 0) < upiAmountEmr) {
        notify('Insufficient Emerald balance in the selected source account.', 'error');
        return;
      }
    }

    const txId = generateBankTxId('UP', isMatUpi ? 'MAT' : usingRuPayCredit ? 'RUPAY' : 'UPI');
    const senderHolder =
      citizens.find((c) => c.docId === activeBank.citizenDocId)?.username ||
      activeBank.citizenDocId ||
      'Sender';
    const receiverBusinessName = resolvedUpiRecipient.businessName;
    const receiverCounterparty = receiverBusinessName
      ? `${receiverBusinessName} (Business · ${targetBank.docId})`
      : `${resolvedUpiRecipient.holderName} (${targetBank.docId})`;
    const receiverDisplay = receiverBusinessName
      ? `${receiverBusinessName} (${resolvedUpiRecipient.matchedHandle})`
      : resolvedUpiRecipient.via === 'upi'
        ? resolvedUpiRecipient.matchedHandle
        : `${resolvedUpiRecipient.holderName} (MC Username)`;

    await runSafe(async () => {
      if (isMatUpi) {
        const matNote = upiMemo.trim() || `MAT UPI Pay (${formatMat(safeIon)}) to ${receiverDisplay}`;
        const createdMatUpiBill =
          upiItems.length > 0
            ? await createTransactionBill({
                upsertDoc,
                txId,
                paymentMode: 'UPI',
                isCashRegistered: false,
                buyerCitizenDocId: activeBank.citizenDocId || 'UNKNOWN',
                buyerUsername: senderHolder,
                sellerMerchantDocId: resolvedUpiRecipient.merchant?.docId,
                sellerName: receiverCounterparty,
                sellerCitizenDocId: targetBank.citizenDocId,
                branchCode: activeBank.branchCode,
                items: upiItems,
                subtotalEmr: roundEmrPrice(upiItems.reduce((s, it) => s + it.totalEmr, 0)) || equivEmr,
                taxEmr: 0,
                totalEmr: roundEmrPrice(equivEmr),
                totalIon: safeIon,
                status: 'Paid',
                note: matNote,
                madeByMark: operatorSession?.officialMark || `CZ:${senderHolder}`,
                scopeCode: 'MAT',
              })
            : null;

        await upsertDoc(
          'finance',
          activeBank.id,
          {
            matVaultIon: roundIonTenths(Math.max(0, (activeBank.matVaultIon ?? 0) - safeIon)),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'UPIPayment',
                amountIon: -safeIon,
                counterparty: receiverCounterparty,
                upiId: resolvedUpiRecipient.matchedHandle,
                merchantId: resolvedUpiRecipient.merchant?.id,
                merchantDocId: resolvedUpiRecipient.merchant?.docId,
                merchantName: receiverBusinessName,
                ...(createdMatUpiBill
                  ? { billDocId: createdMatUpiBill.docId, billItems: createdMatUpiBill.items }
                  : {}),
                note: matNote,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );

        await maybeEmitBigPaymentAlert(
          activeBank,
          equivEmr,
          `Big Outgoing MAT UPI Payment (${formatMat(safeIon)})`,
          `${txId}: Sent ${formatMat(safeIon)} (≈ ${equivEmr.toLocaleString()} EMR) from ${activeBank.docId} to ${receiverDisplay}.`
        );

        await upsertDoc(
          'finance',
          targetBank.id,
          {
            matVaultIon: roundIonTenths((targetBank.matVaultIon ?? 0) + safeIon),
            transactions: [
              {
                id: `tx_${Date.now()}_r`,
                txId,
                timestamp: nowStr(),
                type: 'UPIPayment',
                amountIon: safeIon,
                counterparty: `${senderHolder} (${activeBank.docId})`,
                upiId: resolvedUpiRecipient.matchedHandle,
                merchantId: resolvedUpiRecipient.merchant?.id,
                merchantDocId: resolvedUpiRecipient.merchant?.docId,
                merchantName: receiverBusinessName,
                ...(createdMatUpiBill
                  ? { billDocId: createdMatUpiBill.docId, billItems: createdMatUpiBill.items }
                  : {}),
                note:
                  upiMemo.trim() ||
                  `MAT UPI Received (${formatMat(safeIon)}) from ${senderHolder} via ${receiverDisplay}`,
              },
              ...(targetBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );

        await maybeEmitBigPaymentAlert(
          targetBank,
          equivEmr,
          `Big Incoming MAT UPI Payment (${formatMat(safeIon)})`,
          `${txId}: Received ${formatMat(safeIon)} (≈ ${equivEmr.toLocaleString()} EMR) into ${targetBank.docId} from ${senderHolder}.`
        );

        await sendPlayerTxMessage({
          upsertDoc,
          senderCitizenDocId: activeBank.citizenDocId,
          senderUsername: senderHolder,
          recipientCitizenDocId: targetBank.citizenDocId,
          recipientUsername: resolvedUpiRecipient.holderName || targetBank.citizenDocId,
          isSenderBusinessAccount: activeBank.accountType === 'Business',
          isRecipientBusiness:
            Boolean(resolvedUpiRecipient.merchant) ||
            Boolean(receiverBusinessName) ||
            targetBank.accountType === 'Business',
          txId,
          currency: 'MAT',
          amountIon: safeIon,
          amountEmr: equivEmr,
          methodLabel: 'MAT UPI',
          fromBankDocId: activeBank.docId,
          toBankDocId: targetBank.docId,
          billDocId: createdMatUpiBill?.docId,
          note: upiMemo.trim() || undefined,
          timestamp: nowStr(),
          citizens,
        });

        setUpiMemo('');
        setUpiTargetInput('');
        setUpiItems([]);
        notify(
          `MAT UPI ${txId}: Sent ${formatMat(safeIon)} to ${receiverDisplay}${createdMatUpiBill ? ` (${createdMatUpiBill.docId})` : ''}`,
          'success'
        );
        return;
      }

      const upiBillNote =
        upiMemo.trim() ||
        (usingRuPayCredit && ruPayCard
          ? `RuPay Credit UPI (•••• ${ruPayCard.cardLast4} · Pay Later · 0% Tax) to ${receiverDisplay}`
          : `UPI Pay to ${receiverDisplay}`);
      const createdUpiBill =
        upiItems.length > 0
          ? await createTransactionBill({
              upsertDoc,
              txId,
              paymentMode: usingRuPayCredit ? 'CreditCard' : 'UPI',
              isCashRegistered: false,
              buyerCitizenDocId: activeBank.citizenDocId || 'UNKNOWN',
              buyerUsername: senderHolder,
              sellerMerchantDocId: resolvedUpiRecipient.merchant?.docId,
              sellerName: receiverCounterparty,
              sellerCitizenDocId: targetBank.citizenDocId,
              branchCode: activeBank.branchCode,
              items: upiItems,
              subtotalEmr: roundEmrPrice(upiItems.reduce((s, it) => s + it.totalEmr, 0)) || upiAmountEmr,
              taxEmr: 0,
              totalEmr: roundEmrPrice(upiAmountEmr),
              totalIon: emrPerIon > 0 ? roundIonTenths(upiAmountEmr / emrPerIon) : undefined,
              status: 'Paid',
              note: upiBillNote,
              madeByMark: operatorSession?.officialMark || `CZ:${senderHolder}`,
              scopeCode: usingRuPayCredit ? 'RUPAY' : 'UPI',
            })
          : null;

      if (usingRuPayCredit && ruPayCard) {
        // Pay via RuPay Credit Card on UPI (Pay Later!)
        await upsertDoc(
          'finance',
          ruPayCard.id,
          {
            creditUsedEmr: Number(((ruPayCard.creditUsedEmr ?? 0) + upiAmountEmr).toFixed(2)),
          },
          false
        );

        const cardLinkedBank =
          bankAccounts.find((b) => b.id === ruPayCard.bankAccountId) || activeBank;
        await upsertDoc(
          'finance',
          cardLinkedBank.id,
          {
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'CreditCardUPI',
                amountEmr: -upiAmountEmr,
                counterparty: receiverCounterparty,
                upiId: resolvedUpiRecipient.matchedHandle,
                cardId: ruPayCard.id,
                cardLast4: ruPayCard.cardLast4,
                cardNetwork: ruPayCard.cardNetwork,
                merchantId: resolvedUpiRecipient.merchant?.id,
                merchantDocId: resolvedUpiRecipient.merchant?.docId,
                merchantName: receiverBusinessName,
                paymentMethod: 'CreditSpend',
                cardTaxEmr: 0,
                cardTaxPaidBy: 'Free',
                ...(createdUpiBill
                  ? { billDocId: createdUpiBill.docId, billItems: createdUpiBill.items }
                  : {}),
                note: upiBillNote,
              },
              ...(cardLinkedBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );

        await maybeEmitBigPaymentAlert(
          cardLinkedBank,
          upiAmountEmr,
          `Big RuPay Credit UPI Payment (${upiAmountEmr.toLocaleString()} EMR)`,
          `${txId}: Paid ${upiAmountEmr.toLocaleString()} EMR via RuPay Credit •••• ${ruPayCard.cardLast4} to ${receiverDisplay}.`
        );
      } else {
        await upsertDoc(
          'finance',
          activeBank.id,
          {
            emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - upiAmountEmr).toFixed(2)),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                txId,
                timestamp: nowStr(),
                type: 'UPIPayment',
                amountEmr: -upiAmountEmr,
                counterparty: receiverCounterparty,
                upiId: resolvedUpiRecipient.matchedHandle,
                merchantId: resolvedUpiRecipient.merchant?.id,
                merchantDocId: resolvedUpiRecipient.merchant?.docId,
                merchantName: receiverBusinessName,
                ...(createdUpiBill
                  ? { billDocId: createdUpiBill.docId, billItems: createdUpiBill.items }
                  : {}),
                note: upiBillNote,
              },
              ...(activeBank.transactions || []),
            ].slice(0, 100),
          },
          false
        );

        await maybeEmitBigPaymentAlert(
          activeBank,
          upiAmountEmr,
          `Big Outgoing UPI Payment (${upiAmountEmr.toLocaleString()} EMR)`,
          `${txId}: Sent ${upiAmountEmr.toLocaleString()} EMR from ${activeBank.docId} to ${receiverDisplay}.`
        );
      }

      // Credit Recipient Bank Account immediately
      await upsertDoc(
        'finance',
        targetBank.id,
        {
          emeraldBalance: Number(((targetBank.emeraldBalance ?? 0) + upiAmountEmr).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}_r`,
              txId,
              timestamp: nowStr(),
              type: 'UPIPayment',
              amountEmr: upiAmountEmr,
              counterparty: `${senderHolder} (${usingRuPayCredit ? 'RuPay Credit UPI' : activeBank.docId})`,
              upiId: resolvedUpiRecipient.matchedHandle,
              merchantId: resolvedUpiRecipient.merchant?.id,
              merchantDocId: resolvedUpiRecipient.merchant?.docId,
              merchantName: receiverBusinessName,
              ...(createdUpiBill
                ? { billDocId: createdUpiBill.docId, billItems: createdUpiBill.items }
                : {}),
              note:
                upiMemo.trim() ||
                `UPI Received from ${senderHolder}${usingRuPayCredit ? ' (RuPay Credit)' : ''} via ${receiverDisplay}`,
            },
            ...(targetBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );

      await maybeEmitBigPaymentAlert(
        targetBank,
        upiAmountEmr,
        `Big Incoming UPI Payment (${upiAmountEmr.toLocaleString()} EMR)`,
        `${txId}: Received ${upiAmountEmr.toLocaleString()} EMR into ${targetBank.docId} from ${senderHolder}.`
      );

      const pointsBank =
        usingRuPayCredit && ruPayCard
          ? bankAccounts.find((b) => b.id === ruPayCard.bankAccountId) || activeBank
          : activeBank;

      await sendPlayerTxMessage({
        upsertDoc,
        senderCitizenDocId: activeBank.citizenDocId,
        senderUsername: senderHolder,
        recipientCitizenDocId: targetBank.citizenDocId,
        recipientUsername: resolvedUpiRecipient.holderName || targetBank.citizenDocId,
        isSenderBusinessAccount: pointsBank.accountType === 'Business',
        isRecipientBusiness:
          Boolean(resolvedUpiRecipient.merchant) ||
          Boolean(receiverBusinessName) ||
          targetBank.accountType === 'Business',
        txId,
        currency: 'EMR',
        amountEmr: upiAmountEmr,
        methodLabel: usingRuPayCredit ? 'RuPay Credit UPI' : 'Bank UPI',
        fromBankDocId: pointsBank.docId,
        toBankDocId: targetBank.docId,
        billDocId: createdUpiBill?.docId,
        note: upiMemo.trim() || undefined,
        timestamp: nowStr(),
        citizens,
      });
      const ptsEarned = await awardRewardPointsForSpend({
        upsertDoc,
        bankAccount: pointsBank,
        amountEmr: upiAmountEmr,
        card: usingRuPayCredit ? ruPayCard : undefined,
        registry,
      });
      const ptsNote = ptsEarned > 0 ? ` · +${ptsEarned.toLocaleString()} pts` : '';

      setUpiMemo('');
      setUpiTargetInput('');
      setUpiItems([]);
      notify(
        usingRuPayCredit
          ? `RuPay Credit UPI ${txId}: Sent ${upiAmountEmr} EMR to ${receiverDisplay}${createdUpiBill ? ` (${createdUpiBill.docId})` : ''}${ptsNote}`
          : `UPI Payment ${txId}: Sent ${upiAmountEmr} EMR to ${receiverDisplay}${createdUpiBill ? ` (${createdUpiBill.docId})` : ''}${ptsNote}`,
        'success'
      );
    });
  };

  const handleSendUpiPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || !resolvedUpiRecipient?.found) return;
    const isMatUpi = upiCurrency === 'MAT';
    const safeIon = roundIonTenths(upiAmountIon);
    if (isMatUpi ? safeIon <= 0 : upiAmountEmr <= 0) return;

    const targetBank = resolvedUpiRecipient.bank;
    if (isMatUpi && upiSource.startsWith('card:')) {
      notify('MAT (ION) UPI transfers are bank-to-bank only. Cards cannot send MAT.', 'error');
      return;
    }

    const usingRuPayCredit = !isMatUpi && upiSource.startsWith('card:');
    const ruPayCard = usingRuPayCredit
      ? citizenRuPayCreditCards.find((c) => c.id === upiSource.slice(5))
      : undefined;

    if (!usingRuPayCredit && targetBank.id === activeBank.id) {
      notify('Cannot send a UPI payment to the exact same bank account.', 'error');
      return;
    }

    const recipientSummaryName = resolvedUpiRecipient.businessName
      ? `${resolvedUpiRecipient.businessName} (Business)`
      : resolvedUpiRecipient.holderName;

    if (isMatUpi) {
      const equivEmr = ionToEmr(safeIon, emrPerIon);
      const bankUpiMax = getBankAccountLimits(activeBank).upiPayLimitEmr;
      if (equivEmr > bankUpiMax) {
        notify(
          `${formatMat(safeIon)} (≈ ${equivEmr.toLocaleString()} EMR) exceeds account UPI Pay Limit (${bankUpiMax.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      if ((activeBank.matVaultIon ?? 0) < safeIon) {
        notify(
          `Insufficient Mat Vault ION. Have ${formatMat(activeBank.matVaultIon ?? 0)}.`,
          'error'
        );
        return;
      }
      if ((activeBank.upiPinSet && activeBank.upiPinHash) || isCitizenOtpMode(holderCitizen)) {
        setPinPrompt({
          title: 'Authorize MAT Bank-to-Bank UPI',
          subtitle: `Send ${formatMat(safeIon)} (≈ ${equivEmr.toLocaleString()} EMR) to ${recipientSummaryName} (${resolvedUpiRecipient.matchedHandle})`,
          pinLabel: 'UPI PIN',
          pinLengthHint: '4–6 digits',
          expectedHash: activeBank.upiPinHash,
          onConfirm: executeUpiPayment,
        });
        return;
      }
      await executeUpiPayment();
      return;
    }

    if (usingRuPayCredit) {
      if (!ruPayCard) {
        notify('Selected RuPay Credit Card is not active.', 'error');
        return;
      }
      const cLim = getCardLimits(ruPayCard);
      if (upiAmountEmr > cLim.upiPayLimitEmr) {
        notify(
          `Exceeds RuPay Credit UPI Pay Limit (${cLim.upiPayLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      if (upiAmountEmr > cLim.transactionLimitEmr) {
        notify(
          `Exceeds card Transaction Limit (${cLim.transactionLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      const availCredit = Math.max(0, cLim.bankSpendingLimitEmr - (ruPayCard.creditUsedEmr ?? 0));
      if (availCredit < upiAmountEmr) {
        notify(`Insufficient RuPay Credit limit. Available: ${availCredit.toLocaleString()} EMR.`, 'error');
        return;
      }
      const requiredHash =
        ruPayCard.cardPinSet && ruPayCard.cardPinHash
          ? ruPayCard.cardPinHash
          : activeBank.upiPinSet && activeBank.upiPinHash
          ? activeBank.upiPinHash
          : '';
      if (requiredHash || isCitizenOtpMode(holderCitizen)) {
        const isCardPin = Boolean(ruPayCard.cardPinSet && ruPayCard.cardPinHash);
        setPinPrompt({
          title: 'Authorize RuPay Credit UPI',
          subtitle: `Pay ${upiAmountEmr.toLocaleString()} EMR to ${recipientSummaryName} via RuPay •••• ${ruPayCard.cardLast4}`,
          pinLabel: isCardPin ? 'RuPay Card PIN' : 'UPI PIN',
          pinLengthHint: isCardPin ? '4 digits' : '4–6 digits',
          expectedHash: requiredHash || undefined,
          onConfirm: executeUpiPayment,
        });
        return;
      }
    } else {
      const bankUpiMax = getBankAccountLimits(activeBank).upiPayLimitEmr;
      if (upiAmountEmr > bankUpiMax) {
        notify(
          `Exceeds account UPI Pay Limit (${bankUpiMax.toLocaleString()} EMR). Adjust it in Limits & Alerts.`,
          'error'
        );
        return;
      }
      if ((activeBank.emeraldBalance ?? 0) < upiAmountEmr) {
        notify('Insufficient Emerald balance in the selected source account.', 'error');
        return;
      }
      if ((activeBank.upiPinSet && activeBank.upiPinHash) || isCitizenOtpMode(holderCitizen)) {
        setPinPrompt({
          title: 'Authorize Instant UPI Payment',
          subtitle: `Send ${upiAmountEmr.toLocaleString()} EMR to ${recipientSummaryName} (${resolvedUpiRecipient.matchedHandle})`,
          pinLabel: 'UPI PIN',
          pinLengthHint: '4–6 digits',
          expectedHash: activeBank.upiPinHash,
          onConfirm: executeUpiPayment,
        });
        return;
      }
    }

    await executeUpiPayment();
  };

  const handlePayTax = async (tax: FinanceRecord, currency: 'EMR' | 'MAT') => {
    const citizenAccs = bankAccounts.filter((b) => b.citizenDocId === tax.citizenDocId);
    const bank =
      citizenAccs.find((b) => b.isDefaultUsernameReceive) || citizenAccs[0];
    const amountIon = tax.amountIon ?? 0;
    await runSafe(async () => {
      if (currency === 'EMR' && bank) {
        const emrNeeded = ionToEmr(amountIon, emrPerIon);
        if ((bank.emeraldBalance ?? 0) < emrNeeded) {
          notify(`Need ${emrNeeded} EMR in Bank Account ${bank.docId}.`, 'error');
          return;
        }
        await upsertDoc(
          'finance',
          bank.id,
          {
            emeraldBalance: Number(((bank.emeraldBalance ?? 0) - emrNeeded).toFixed(2)),
            transactions: [
              {
                id: `tx_${Date.now()}`,
                timestamp: nowStr(),
                type: 'TaxPayment',
                amountEmr: -emrNeeded,
                note: `Paid Tax Bill ${tax.docId} (${tax.category})`,
              },
              ...(bank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
        await maybeEmitBigPaymentAlert(
          bank,
          emrNeeded,
          `Big Tax Payment (${emrNeeded.toLocaleString()} EMR)`,
          `Paid Tax Bill ${tax.docId} (${emrNeeded.toLocaleString()} EMR) from ${bank.docId}.`
        );
      } else if (currency === 'MAT' && bank) {
        if ((bank.matVaultIon ?? 0) < amountIon) {
          notify(`Need ${formatMat(amountIon)} in Mat Vault.`, 'error');
          return;
        }
        await upsertDoc(
          'finance',
          bank.id,
          {
            matVaultIon: (bank.matVaultIon ?? 0) - amountIon,
            transactions: [
              {
                id: `tx_${Date.now()}`,
                timestamp: nowStr(),
                type: 'TaxPayment',
                amountIon: -amountIon,
                note: `Paid Tax Bill ${tax.docId} via Mat Vault`,
              },
              ...(bank.transactions || []),
            ].slice(0, 100),
          },
          false
        );
      }
      await upsertDoc('finance', tax.id, { status: 'Paid', paidCurrency: currency }, false);
      notify(`Tax Bill ${tax.docId} marked Paid (${currency})`, 'success');
    });
  };

  const handleIssueTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taxCitizenDocId || taxAmountIon <= 0) return;
    const docId = generateDocId('TX', '2026');
    const mark = (operatorSession?.officialMark || 'MC-01-GOV-D3-028').slice(0, 80);
    await runSafe(async () => {
      await upsertDoc(
        'finance',
        `fin_tx_${Date.now()}`,
        {
          kind: 'tax',
          docId,
          citizenDocId: taxCitizenDocId.slice(0, 40),
          category: taxCategory,
          amountIon: taxAmountIon,
          status: 'Unpaid',
          madeByMark: mark,
          approvedByMark: mark,
          approvalStatus: 'Approved',
        },
        true
      );
      notify(`Issued Tax Bill ${docId}`, 'success');
    });
  };

  const autoCalcLandTax = () => {
    const ownedPlots = plots.filter((p) => p.citizenDocId === taxCitizenDocId);
    const totalVal = ownedPlots.reduce((s, p) => s + p.totalIon, 0);
    setTaxAmountIon(Math.max(10, Math.round(totalVal * 0.1)));
    setTaxCategory('Land');
  };

  const holderCitizen = activeBank
    ? citizens.find((c) => c.docId === activeBank.citizenDocId)
    : undefined;

  const activeBankLimits = getBankAccountLimits(activeBank);
  const usernameLim = activeBankLimits.usernameWithdrawLimitEmr;
  const appCodeLim = activeBankLimits.appCodeWithdrawLimitEmr;
  const upiPayLim = activeBankLimits.upiPayLimitEmr;
  const bigAlertLim = activeBankLimits.bigPaymentAlertEmr;
  const activeSelectedDebit = activeDebitCards.find((c) => c.id === selectedDebitCardId);
  const activeDebitLim = activeSelectedDebit
    ? getCardLimits(activeSelectedDebit, activeBank?.emeraldBalance ?? 0).withdrawalLimitEmr
    : getMaxDebitWithdrawalLimitEmr(activeBank?.emeraldBalance ?? 0);
  const activeSelectedCredit = activeCreditCards.find((c) => c.id === selectedCreditCardId);
  const activeCreditWithdrawLim = activeSelectedCredit
    ? getCardLimits(activeSelectedCredit).withdrawalLimitEmr
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Civic Bank (BK), Cards, Limits &amp; UPI
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Home-branch account management, Debit/Credit cards (RuPay UPI Credit, Visa, Mastercard), withdrawal verification limits, and instant UPI payments.
          </p>
        </div>

        {!scopedCitizenDocId && canUseBank && (
          <div className="flex flex-wrap items-end gap-3 w-full xl:w-auto">
            <div className="w-full sm:w-72">
              <CitizenCodeInput
                label="Lookup Citizen (CZ ID or Username)"
                value={lookupBankCzId}
                onChange={(czId) => setLookupBankCzId(czId)}
                requireAgentAuth={false}
                placeholder="Type CZ ID or exact MC username..."
              />
            </div>
            <form onSubmit={handleQuickCardFind} className="w-full sm:w-64">
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Quick Find by Card # / Last 4 / CD-ID
              </label>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={quickCardLookup}
                    onChange={(e) => setQuickCardLookup(e.target.value)}
                    placeholder="e.g. 6101 or CD-MC01-6101"
                    autoComplete="off"
                    className="w-full pl-8 pr-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  className="px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  Find
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* Bank Branch Bar & Branch Manager (Bank Teller Mode Only) */}
      {isBankTeller && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-4 h-4 text-blue-700" />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Active Bank Branch Counter (Home-Branch Lock Enforced)
                </p>
                <p className="text-[11px] text-slate-500">
                  Only workers at an account&apos;s home branch can manage it. Other branches can submit a <strong>Branch Change Request</strong> to the Manager.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {lockedBranchCodes.length === 1 && activeBranch ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <Lock className="w-3.5 h-3.5 text-emerald-700" />
                  <span>
                    Locked: {activeBranch.branchCode || activeBranch.docId} — {activeBranch.branchName} ({activeBranch.areaCode})
                  </span>
                </div>
              ) : (
                <select
                  value={activeBranch?.id || ''}
                  onChange={(e) => setActiveBranchId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {availableBranches.length === 0 ? (
                    <option value="">
                      {lockedBranchCodes.length > 0
                        ? `Assigned Branch (${lockedBranchCodes.join(', ')}) not found`
                        : 'No Bank Branches yet'}
                    </option>
                  ) : (
                    availableBranches.map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.branchCode || br.docId} — {br.branchName} ({br.areaCode})
                      </option>
                    ))
                  )}
                </select>
              )}
              {canManageBranches && (
                <button
                  type="button"
                  onClick={() => setShowBranchMgr((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showBranchMgr ? 'Close Branch Form' : 'New Bank Branch'}</span>
                </button>
              )}
              {targetCitizenDocId && (
                <button
                  type="button"
                  onClick={() => setShowOpenAccount((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Open Another Account</span>
                </button>
              )}
            </div>
          </div>

          {showBranchMgr && canManageBranches && (
            <form
              onSubmit={(e) => void handleCreateBranch(e)}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">City Area</label>
                <select
                  value={newBrArea}
                  onChange={(e) => setNewBrArea(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.fullCode}>
                      {a.fullCode} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Short Code</label>
                <input
                  type="text"
                  required
                  value={newBrShortCode}
                  onChange={(e) => setNewBrShortCode(e.target.value)}
                  placeholder="MAIN / HUB / NTH"
                  className="w-full px-2.5 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Branch Name</label>
                <input
                  type="text"
                  required
                  value={newBrName}
                  onChange={(e) => setNewBrName(e.target.value)}
                  placeholder="Marcus East Plaza Branch"
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Create Branch (BR)
              </button>
            </form>
          )}

          {showOpenAccount && targetCitizenDocId && (
            <form
              onSubmit={(e) => void handleOpenBankAccount(e)}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 items-end bg-slate-50/70 p-3.5 rounded-lg"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Account Type for {targetCitizenDocId}
                </label>
                <select
                  value={newAccType}
                  onChange={(e) => setNewAccType(e.target.value as BankAccountType)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t} Account
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Account / Business Name
                </label>
                <input
                  type="text"
                  value={newAccLabel}
                  onChange={(e) => setNewAccLabel(e.target.value)}
                  placeholder={
                    newAccType === 'Business'
                      ? 'e.g. Apex Shop Operating'
                      : `e.g. Secondary ${newAccType}`
                  }
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Home Branch</label>
                <select
                  value={newAccBranchId || activeBranch?.id || ''}
                  onChange={(e) => setNewAccBranchId(e.target.value)}
                  disabled={lockedBranchCodes.length === 1}
                  className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                >
                  {availableBranches.map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.branchCode || br.docId}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                Open {newAccType} Account
              </button>
            </form>
          )}
        </div>
      )}

      {/* BANK DEPOSIT CHECKER — CHEST TO MONEY SAFE BLIND VERIFICATION STATION */}
      {isDepositChecker && (() => {
        const sortedDeposits = [...depositChecks].sort((a, b) => b.id.localeCompare(a.id));
        const accessibleDeposits = sortedDeposits.filter((d) => {
          if (lockedBranchCodes.length > 0) {
            return lockedBranchCodes.includes((d.branchCode || '').toUpperCase());
          }
          return true;
        });
        const branchDepositChecks = accessibleDeposits.filter((d) => {
          if (lockedBranchCodes.length === 0 && !checkerAllBranches && activeBranchCode) {
            return (d.branchCode || '').toUpperCase() === activeBranchCode;
          }
          return true;
        });

        const leftToCheckList = branchDepositChecks.filter(
          (d) => !d.verificationStatus || d.verificationStatus === 'PendingCheck'
        );
        const recheckList = branchDepositChecks.filter(
          (d) => d.verificationStatus === 'RecheckRequired'
        );
        const pendingChestChecks = [...recheckList, ...leftToCheckList];
        const mismatchAudits = branchDepositChecks.filter(
          (d) => d.verificationStatus === 'ReversedMismatch'
        );
        const safeVerifiedList = branchDepositChecks.filter(
          (d) => d.verificationStatus === 'Verified' || d.chestStatus === 'InSafe'
        );
        const closedAuditList = branchDepositChecks.filter(
          (d) => d.verificationStatus === 'Closed'
        );
        const checkedHistoryList = branchDepositChecks.filter(
          (d) =>
            d.verificationStatus === 'Verified' ||
            d.chestStatus === 'InSafe' ||
            d.verificationStatus === 'Closed' ||
            d.verificationStatus === 'ReversedMismatch'
        );

        const lookupClean = checkerDepositLookup.trim().toLowerCase();
        const activeCheckTarget =
          (selectedCheckId
            ? accessibleDeposits.find((d) => d.id === selectedCheckId)
            : undefined) ||
          (lookupClean
            ? accessibleDeposits.find(
                (d) =>
                  (d.depositTxId || '').toLowerCase() === lookupClean ||
                  d.docId.toLowerCase() === lookupClean
              )
            : pendingChestChecks[0]) ||
          null;

        const historyQuery = checkerHistoryFind.trim().toLowerCase();
        const baseHistory =
          checkerHistoryFilter === 'checked'
            ? checkedHistoryList
            : checkerHistoryFilter === 'all'
            ? branchDepositChecks
            : checkerHistoryFilter === 'Verified'
            ? safeVerifiedList
            : checkerHistoryFilter === 'Closed'
            ? closedAuditList
            : checkerHistoryFilter === 'ReversedMismatch'
            ? mismatchAudits
            : pendingChestChecks;

        const filteredPreviousDeposits = baseHistory.filter((d) => {
          if (!historyQuery) return true;
          const cz = citizens.find((c) => c.docId === d.citizenDocId);
          return [
            d.depositTxId || '',
            d.docId,
            d.bankDocId || '',
            d.citizenDocId || '',
            cz?.username || '',
            d.branchCode || '',
            d.verificationStatus || '',
            d.chestStatus || '',
            d.expectedCountsSummary || '',
            d.counted1Summary || '',
            d.counted2Summary || '',
            d.madeByMark || '',
            d.approvedByMark || '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(historyQuery);
        });

        const isPendingStatus = (d: FinanceRecord) =>
          !d.verificationStatus ||
          d.verificationStatus === 'PendingCheck' ||
          d.verificationStatus === 'RecheckRequired';

        return (
          <div className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ClipboardCheck className="w-5 h-5 text-indigo-700 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Bank Deposit Checker — Chest → Money Safe Station
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Select or enter a tagged <strong>Deposit ID (DP-...)</strong> from the chest bag/box and blind-count all physical Emeralds &amp; MAT items. Match moves funds to the <strong>Money Safe</strong>; 1st mismatch triggers a <strong>Recheck</strong>; 2nd mismatch reverses the deposit and opens a <strong>Depositor + Teller Audit</strong>.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="px-2.5 py-1 bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md font-semibold">
                  Left to Check: {leftToCheckList.length}
                </span>
                <span className="px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-900 rounded-md font-semibold">
                  To Be Rechecked: {recheckList.length}
                </span>
                <span className="px-2.5 py-1 bg-red-50 border border-red-200 text-red-900 rounded-md font-semibold">
                  Mismatch Audits: {mismatchAudits.length}
                </span>
                <span className="px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md font-semibold">
                  In Safe: {safeVerifiedList.length}
                </span>
              </div>
            </div>

            {lockedBranchCodes.length === 0 && activeBranchCode && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
                <span className="text-slate-600">
                  Branch Scope:{' '}
                  <strong className="font-mono text-slate-900">
                    {checkerAllBranches ? 'All Bank Branches' : activeBranchCode}
                  </strong>
                </span>
                <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setCheckerAllBranches(true)}
                    className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      checkerAllBranches
                        ? 'bg-indigo-700 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    All Branches ({accessibleDeposits.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckerAllBranches(false)}
                    className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer border-l border-slate-300 ${
                      !checkerAllBranches
                        ? 'bg-indigo-700 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {activeBranchCode} Only
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Enter Deposit Tag ID (DP-...) or Verification Doc ID (DCK-...)
                </label>
                <input
                  type="text"
                  value={checkerDepositLookup}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCheckerDepositLookup(val);
                    const q = val.trim().toLowerCase();
                    const exact = q
                      ? accessibleDeposits.find(
                          (d) =>
                            (d.depositTxId || '').toLowerCase() === q ||
                            d.docId.toLowerCase() === q
                        )
                      : undefined;
                    setSelectedCheckId(exact?.id || '');
                    setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
                  }}
                  placeholder="e.g. DP-MC03-4812"
                  className="w-full px-3 py-2 text-xs font-mono uppercase bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:border-indigo-700"
                />
              </div>
              {pendingChestChecks.length > 0 && (
                <div className="md:col-span-7 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500 mr-1">
                    Chest Queue ({pendingChestChecks.length}):
                  </span>
                  {pendingChestChecks.map((d) => {
                    const selected = activeCheckTarget?.id === d.id;
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          setSelectedCheckId(d.id);
                          setCheckerDepositLookup(d.depositTxId || d.docId);
                          setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-mono rounded-lg border cursor-pointer ${
                          selected
                            ? 'bg-indigo-700 text-white border-indigo-700'
                            : d.verificationStatus === 'RecheckRequired'
                            ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                            : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        <Tag className="w-3 h-3" />
                        <span>{d.depositTxId || d.docId}</span>
                        <span className="opacity-75">({d.branchCode})</span>
                        {d.boxUsed && <span className="opacity-80">[BOX]</span>}
                        {d.verificationStatus === 'RecheckRequired' && (
                          <span className="font-sans font-bold">· RECHECK</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {activeCheckTarget ? (
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    <span className="font-bold text-indigo-800">
                      Tag {activeCheckTarget.depositTxId || activeCheckTarget.docId}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span>{activeCheckTarget.branchCode || 'BR-MAIN'}</span>
                    <span className="text-slate-400">·</span>
                    <span>Account {activeCheckTarget.bankDocId}</span>
                    <span className="text-slate-400">·</span>
                    <span>Teller {activeCheckTarget.madeByMark}</span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold ${
                        activeCheckTarget.boxUsed
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      <Archive className="w-3 h-3" />
                      <span>
                        {activeCheckTarget.boxUsed
                          ? `Box Used (${activeCheckTarget.stacksUsed ?? 2}+ stacks)`
                          : 'Single Tag Only'}
                      </span>
                    </span>
                  </div>
                  <span
                    className={`font-semibold text-xs ${
                      activeCheckTarget.verificationStatus === 'Verified' ||
                      activeCheckTarget.chestStatus === 'InSafe'
                        ? 'text-emerald-700'
                        : activeCheckTarget.verificationStatus === 'RecheckRequired'
                        ? 'text-amber-700'
                        : activeCheckTarget.verificationStatus === 'ReversedMismatch'
                        ? 'text-red-700'
                        : activeCheckTarget.verificationStatus === 'Closed'
                        ? 'text-slate-700'
                        : 'text-indigo-700'
                    }`}
                  >
                    {activeCheckTarget.verificationStatus === 'RecheckRequired'
                      ? 'RECHECK REQUIRED (Attempt #2)'
                      : activeCheckTarget.verificationStatus === 'Verified' ||
                        activeCheckTarget.chestStatus === 'InSafe'
                      ? 'In Money Safe (Verified)'
                      : activeCheckTarget.verificationStatus === 'ReversedMismatch'
                      ? 'Reversed — Mismatch Audit Open'
                      : activeCheckTarget.verificationStatus === 'Closed'
                      ? 'Audit Closed'
                      : 'Left to Check (In Chest)'}
                  </span>
                </div>

                {isPendingStatus(activeCheckTarget) ? (
                  <>
                    {activeCheckTarget.verificationStatus === 'RecheckRequired' && (
                      <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 text-xs text-amber-950">
                        <strong>1st Count Did Not Match</strong> (1st count recorded:{' '}
                        <span className="font-mono">{activeCheckTarget.counted1Summary}</span>). Recount every Emerald &amp; MAT stack/block carefully. If this 2nd check still does not match, the deposit will be automatically undone and audited with both Depositor &amp; Bank Teller.
                      </div>
                    )}

                    <DenominationCounterPanel
                      counts={checkerCounts}
                      onChange={setCheckerCounts}
                      mode="combined"
                      title={`Blind Count for Tag ${activeCheckTarget.depositTxId || activeCheckTarget.docId}`}
                      subtitle="Expected teller numbers are hidden during inspection. Count exact physical items in chest bag/box."
                      showPackaging={false}
                      compact
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={verifyingCheckBusy}
                        onClick={() => void handleVerifyChestDeposit(activeCheckTarget)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-lg cursor-pointer"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        <span>
                          {verifyingCheckBusy
                            ? 'Updating Deposit...'
                            : activeCheckTarget.verificationStatus === 'RecheckRequired'
                            ? 'Submit 2nd Recheck Count'
                            : 'Verify & Move to Money Safe'}
                        </span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                    <p className="font-semibold text-slate-900">
                      Inspection Summary ({activeCheckTarget.docId})
                    </p>
                    <p className="text-slate-600 font-mono text-[11px]">
                      Teller Logged: {activeCheckTarget.expectedCountsSummary || '—'}
                      {activeCheckTarget.counted1Summary
                        ? ` · 1st Count: ${activeCheckTarget.counted1Summary}`
                        : ''}
                      {activeCheckTarget.counted2Summary
                        ? ` · 2nd Count: ${activeCheckTarget.counted2Summary}`
                        : ''}
                    </p>
                    <p className="text-slate-500 text-[11px]">
                      Verified / Closed by: <span className="font-mono">{activeCheckTarget.approvedByMark || '—'}</span>
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 text-center py-3">
                {pendingChestChecks.length === 0
                  ? 'All staged chest deposits have been checked. New teller deposits appear here automatically.'
                  : 'Enter a Deposit ID (DP-...) or click a staged chest deposit above to begin verification.'}
              </p>
            )}

            {/* Dual Mismatch Audits (Teller + Depositor Explanations) */}
            {mismatchAudits.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-slate-200">
                <div className="flex items-center gap-2 text-xs font-bold text-red-900">
                  <ShieldAlert className="w-4 h-4 text-red-700" />
                  <span>Reversed Deposit Mismatch Audits ({mismatchAudits.length})</span>
                </div>
                {mismatchAudits.map((aud) => (
                  <div
                    key={aud.id}
                    className="bg-red-50/60 border border-red-200 rounded-xl p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-mono">
                        <strong className="text-red-900">{aud.depositTxId || aud.docId}</strong> ·{' '}
                        <span>Account {aud.bankDocId} ({aud.citizenDocId})</span> ·{' '}
                        <span className="text-red-700 font-semibold">
                          Reversed ({aud.reversalTxId || 'RF'})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCloseDepositMismatchAudit(aud)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                      >
                        Mark Audit Closed
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px] bg-white border border-red-200/70 rounded-lg p-2.5">
                      <div>
                        <span className="block font-sans text-slate-500">Teller Logged</span>
                        <strong className="text-slate-900">{aud.expectedCountsSummary || '—'}</strong>
                      </div>
                      <div>
                        <span className="block font-sans text-slate-500">Checker 1st Count</span>
                        <strong className="text-amber-800">{aud.counted1Summary || '—'}</strong>
                      </div>
                      <div>
                        <span className="block font-sans text-slate-500">Checker 2nd Count</span>
                        <strong className="text-red-700">{aud.counted2Summary || '—'}</strong>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                        <p className="font-semibold text-slate-800">
                          Depositor Response ({aud.depositorCheckStatus || 'Pending'}):
                        </p>
                        {aud.depositorResponse ? (
                          <p className="text-slate-700">{aud.depositorResponse}</p>
                        ) : (
                          <p className="text-slate-400 italic">
                            Waiting for Depositor ({aud.citizenDocId}) to reply in Requests &amp; Alerts.
                          </p>
                        )}
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                        <p className="font-semibold text-slate-800">
                          Bank Teller Response ({aud.tellerCheckStatus || 'Pending'}):
                        </p>
                        {aud.tellerResponse ? (
                          <p className="text-slate-700">{aud.tellerResponse}</p>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={tellerAuditNotes[aud.id] || ''}
                              onChange={(e) =>
                                setTellerAuditNotes((prev) => ({
                                  ...prev,
                                  [aud.id]: e.target.value,
                                }))
                              }
                              placeholder="Did teller mis-enter or box miss an item?"
                              className="flex-1 min-w-0 px-2 py-1 text-xs border border-slate-300 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSubmitTellerAuditResponse(aud)}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer shrink-0"
                            >
                              Submit
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* PREVIOUS & CHECKED DEPOSITS HISTORY */}
            <div className="space-y-3 pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Archive className="w-4 h-4 text-slate-700" />
                  <h4 className="text-xs font-bold text-slate-900">
                    Previous &amp; Checked Deposits ({checkedHistoryList.length} checked · {branchDepositChecks.length} total)
                  </h4>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'checked', label: `Previous Checked (${checkedHistoryList.length})` },
                      { id: 'Verified', label: `In Safe (${safeVerifiedList.length})` },
                      { id: 'Closed', label: `Closed (${closedAuditList.length})` },
                      { id: 'ReversedMismatch', label: `Reversed (${mismatchAudits.length})` },
                      { id: 'Pending', label: `Pending / Recheck (${pendingChestChecks.length})` },
                      { id: 'all', label: `All (${branchDepositChecks.length})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCheckerHistoryFilter(tab.id)}
                      className={`px-2 py-1 text-[11px] rounded-md font-medium cursor-pointer ${
                        checkerHistoryFilter === tab.id
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <FindBar
                value={checkerHistoryFind}
                onChange={setCheckerHistoryFind}
                placeholder="Search previous deposits by DP- ID, DCK- ID, CZ-, BK-, branch, teller, checker, or status..."
                matchCount={filteredPreviousDeposits.length}
                totalCount={baseHistory.length}
                compact
              />

              {filteredPreviousDeposits.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4 bg-slate-50/70 rounded-lg border border-slate-200/70">
                  {branchDepositChecks.length === 0
                    ? 'No tagged chest deposits recorded yet.'
                    : 'No deposits match the selected filter/search.'}
                </p>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {filteredPreviousDeposits.map((dc) => {
                    const cz = citizens.find((c) => c.docId === dc.citizenDocId);
                    const vStatus =
                      dc.verificationStatus ||
                      (dc.chestStatus === 'InSafe' ? 'Verified' : 'PendingCheck');
                    const badgeClass =
                      vStatus === 'Verified' || dc.chestStatus === 'InSafe'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : vStatus === 'Closed'
                        ? 'bg-slate-100 border-slate-300 text-slate-800'
                        : vStatus === 'ReversedMismatch'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : vStatus === 'RecheckRequired'
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-indigo-50 border-indigo-200 text-indigo-800';
                    const badgeLabel =
                      vStatus === 'Verified' || dc.chestStatus === 'InSafe'
                        ? 'Verified · In Money Safe'
                        : vStatus === 'Closed'
                        ? 'Audit Closed'
                        : vStatus === 'ReversedMismatch'
                        ? 'Reversed (Mismatch)'
                        : vStatus === 'RecheckRequired'
                        ? 'To Be Rechecked'
                        : 'Left to Check';
                    const showTellerExpected = !isPendingStatus(dc);

                    return (
                      <div
                        key={dc.id}
                        className="border border-slate-200 rounded-lg p-3 bg-slate-50/40 text-xs flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono">
                            <strong className="text-slate-900">
                              {dc.depositTxId || dc.docId}
                            </strong>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600">{dc.docId}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-blue-700 font-semibold">{dc.bankDocId}</span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600">{dc.branchCode || 'BR-MAIN'}</span>
                            <span
                              className={`font-sans text-[10px] font-semibold px-2 py-0.5 rounded border ${badgeClass}`}
                            >
                              {badgeLabel}
                            </span>
                            <span className="font-sans text-[10px] text-slate-600 bg-white border border-slate-200 rounded px-1.5 py-0.5">
                              {dc.boxUsed ? `BOX (${dc.stacksUsed ?? 2}+ stacks)` : 'Single Tag'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-700">
                            Depositor:{' '}
                            <strong className="font-mono">
                              {cz ? `${cz.username} (${dc.citizenDocId})` : dc.citizenDocId || '—'}
                            </strong>
                            {' · '}
                            Credited:{' '}
                            <strong className="font-mono">
                              {[
                                (dc.creditedEmr ?? 0) > 0
                                  ? `${(dc.creditedEmr ?? 0).toLocaleString()} EMR`
                                  : '',
                                (dc.creditedMatIon ?? 0) > 0
                                  ? formatMat(dc.creditedMatIon ?? 0)
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' + ') || '0'}
                            </strong>
                            {dc.conversionApplied
                              ? ` (MAT→EMR @ ${dc.conversionFeePct ?? 0}% fee)`
                              : ''}
                          </p>
                          <p className="text-[11px] font-mono text-slate-600">
                            {showTellerExpected
                              ? `Teller: ${dc.expectedCountsSummary || '—'}`
                              : 'Teller count hidden until verified'}
                            {dc.counted1Summary ? ` · Count #1: ${dc.counted1Summary}` : ''}
                            {dc.counted2Summary ? ` · Count #2: ${dc.counted2Summary}` : ''}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            Teller: {dc.madeByMark || '—'}
                            {dc.approvedByMark ? ` · Checker: ${dc.approvedByMark}` : ''}
                            {dc.reversalTxId ? ` · Reversal: ${dc.reversalTxId}` : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isPendingStatus(dc) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCheckId(dc.id);
                                setCheckerDepositLookup(dc.depositTxId || dc.docId);
                                setCheckerCounts({ ...EMPTY_PHYSICAL_COUNTS });
                              }}
                              className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md cursor-pointer"
                            >
                              {vStatus === 'RecheckRequired' ? 'Recheck Now' : 'Count Now'}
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
        );
      })()}

      {/* Teller Receipt Confirmation Banner */}
      {lastReceipt && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <p className="font-semibold text-emerald-950">
                {lastReceipt.kind} Receipt:{' '}
                <span className="font-mono">{lastReceipt.txId}</span>
              </p>
              <p className="text-emerald-800">
                {lastReceipt.summary} · Branch {lastReceipt.branch}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(lastReceipt.txId);
              notify(`Copied Receipt ID ${lastReceipt.txId}`, 'info');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100 cursor-pointer"
          >
            <Copy className="w-3 h-3" />
            <span>Copy ID</span>
          </button>
        </div>
      )}

      {/* Multiple Bank Accounts Switcher */}
      {canUseBank && citizenBanks.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">
              {targetCitizenDocId
                ? `Bank Accounts for ${targetCitizenDocId} (${citizenBanks.length})`
                : `Registered Bank Accounts (${citizenBanks.length})`}
            </p>
            {scopedCitizenDocId && (
              <p className="text-[11px] text-slate-500">
                Starred account receives payments sent to your MC username
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {citizenBanks.map((acc) => {
              const selected = activeBank?.id === acc.id;
              const accType = acc.accountType || 'Savings';
              const accBranchMatches =
                !isBankTeller ||
                !activeBranch ||
                (acc.branchCode || 'BR-MC01-MAIN').toUpperCase() === activeBranchCode;
              const linkedCardsCount = bankCards.filter(
                (c) => c.bankAccountId === acc.id || c.bankDocId === acc.docId
              ).length;

              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => setSelectedBankId(acc.id)}
                  className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
                    selected
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-blue-700 font-semibold">
                        {acc.docId} · {accType}
                      </p>
                      <p className="text-sm font-bold text-slate-900 truncate mt-0.5">
                        {acc.accountLabel || `${accType} Account`}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {targetCitizen?.defaultBankAccountId === acc.id && (
                        <span
                          title="Default bank opened in Bank & pre-selected on bank payments"
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0"
                        >
                          <Star className="w-2.5 h-2.5 fill-emerald-600 text-emerald-600" />
                          <span>Default Bank</span>
                        </span>
                      )}
                      {acc.isDefaultUsernameReceive ? (
                        <span
                          title="Default account when paid by Minecraft username"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 shrink-0"
                        >
                          <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-600" />
                          <span>Username Pay</span>
                        </span>
                      ) : isBankTeller && !accBranchMatches ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 shrink-0">
                          <Lock className="w-2.5 h-2.5" />
                          <span>Other Branch</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <p className="text-xs font-mono font-semibold text-emerald-700 mt-2 tabular-nums">
                    {(acc.emeraldBalance ?? 0).toLocaleString()} EMR
                    <span className="text-slate-400 font-normal">
                      {' '}· {(acc.matVaultIon ?? 0).toLocaleString()} ION
                    </span>
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-1 truncate">
                    {acc.branchCode || 'BR-MC01-MAIN'} · {linkedCardsCount} card{linkedCardsCount === 1 ? '' : 's'} · {(acc.upiIds || []).length} UPI
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!activeBank && canUseBank ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-900">
            {targetCitizenDocId
              ? `No Civic Bank Account Found for ${targetCitizenDocId}`
              : 'No Civic Bank Account Opened Yet'}
          </p>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            {readOnly
              ? 'Visit a Civic Bank Branch to open a Savings, Current, or Business bank account linked to your CZ ID.'
              : 'Open a Savings, Current, or Business bank account at a Bank Branch counter.'}
          </p>
          {isBankTeller && targetCitizenDocId && (
            <button
              type="button"
              onClick={() => void handleOpenBankAccount()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Open Civic Bank Account (BK)
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Account Details, Home-Branch Counter, Limits, Cards & UPI */}
          {canUseBank && activeBank && (
            <div className="lg:col-span-7 space-y-5">
              {/* Account Overview & Counter Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                  <div className="flex items-start gap-2.5">
                    <Landmark className="w-5 h-5 text-blue-700 mt-0.5" />
                    <div>
                      <p className="text-xs font-mono text-blue-700 font-semibold">
                        {activeBank.docId} · {activeBank.accountType || 'Savings'} Account
                      </p>
                      <h3 className="text-base font-bold text-slate-900">
                        {activeBank.accountLabel || `${activeBank.accountType || 'Savings'} Account`}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Holder:{' '}
                        <span className="font-mono text-slate-800">
                          {holderCitizen ? `${holderCitizen.username} (${activeBank.citizenDocId})` : activeBank.citizenDocId}
                        </span>{' '}
                        · Home Branch:{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {activeBank.branchCode || 'BR-MC01-MAIN'}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span className="text-xs font-mono text-emerald-700 font-medium">
                      1 ION = {emrPerIon} EMR
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {!isGovMode && !hideSecuritySection && holderCitizen && (
                        <button
                          type="button"
                          onClick={() => setShowSecurityPanel((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>{showSecurityPanel ? 'Hide PINs & Auth' : 'PINs & Device Auth'}</span>
                        </button>
                      )}
                      {canEditLimits && (
                        <button
                          type="button"
                          onClick={() => setShowLimitsPanel((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Limits &amp; Alerts</span>
                        </button>
                      )}
                      {canTransferBusinessAccount && (
                        <button
                          type="button"
                          onClick={() => setShowBizTransfer((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
                        >
                          <ArrowRightLeft className="w-3 h-3" />
                          <span>Transfer Business</span>
                        </button>
                      )}
                      {(() => {
                        const activeOwner = citizens.find((c) => c.docId === activeBank.citizenDocId);
                        if (!activeOwner) return null;
                        const isDefBank = activeOwner.defaultBankAccountId === activeBank.id;
                        return !isDefBank ? (
                          <button
                            type="button"
                            onClick={() => void handleSetDefaultBank(activeBank)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                          >
                            <Star className="w-3 h-3" />
                            <span>Set Default Bank</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <Star className="w-3 h-3 fill-emerald-600 text-emerald-600" />
                            <span>Default Bank</span>
                          </span>
                        );
                      })()}
                      {!activeBank.isDefaultUsernameReceive ? (
                        <button
                          type="button"
                          onClick={() => void handleSetDefaultUsernameAccount(activeBank)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                        >
                          <Star className="w-3 h-3" />
                          <span>Username Pay Here</span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                          <Star className="w-3 h-3 fill-emerald-600 text-emerald-600" />
                          <span>Default Username Pay</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Business Account Ownership Transfer Drawer */}
                {showBizTransfer && canTransferBusinessAccount && (
                  <form
                    onSubmit={(e) => void handleTransferBusinessAccount(e)}
                    className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-indigo-950">
                          Transfer Business Account Ownership ({activeBank.docId})
                        </p>
                        <p className="text-[11px] text-indigo-900/80 mt-0.5">
                          Transfers this Business bank account, linked cards, and any primary Merchant registration to the recipient Citizen ID (CZ).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowBizTransfer(false)}
                        className="text-xs text-indigo-700 hover:underline cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-8">
                        <CitizenCodeInput
                          label="Recipient Citizen CZ ID or MC Username"
                          value={bizTransferCzId}
                          onChange={(czId) => setBizTransferCzId(czId)}
                          requireAgentAuth={false}
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={!bizTransferCzId || bizTransferCzId === activeBank.citizenDocId}
                        className="sm:col-span-4 px-3.5 py-2.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-40 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Transfer Ownership
                      </button>
                    </div>
                  </form>
                )}

                {/* Balances */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Emerald Banking Balance</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                      {(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                    <p className="text-xs text-slate-500">Mat Currency Vault</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                      {(activeBank.matVaultIon ?? 0).toLocaleString()} ION
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {formatMat(activeBank.matVaultIon ?? 0)}
                    </p>
                    {Math.round((activeBank.matVaultIon ?? 0) * 10) % 10 !== 0 && (
                      <p className="text-[10px] font-mono text-indigo-700 mt-0.5">
                        Cash sub-units: {formatMat(activeBank.matVaultIon ?? 0, { includeSubUnits: true, includeAltIug: true })}
                      </p>
                    )}
                  </div>
                  <div className="bg-violet-50/70 border border-violet-200 rounded-lg p-4">
                    <p className="text-xs text-violet-700 font-medium">Reward Points</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-violet-950 mt-1">
                      {(activeBank.rewardPoints ?? 0).toLocaleString()} pts
                    </p>
                    <p className="text-[11px] font-mono text-violet-700 mt-0.5">
                      ≈ {pointsToRedeemableIon(activeBank.rewardPoints ?? 0).toFixed(1)} ION · 1 EMR = 1 pt
                    </p>
                  </div>
                </div>

                {/* Compact Active Limits Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 font-mono tabular-nums">
                  <div>
                    <span className="block font-sans text-slate-500">Pay Limit (UPI)</span>
                    <strong className="text-emerald-700">{upiPayLim.toLocaleString()} EMR</strong>
                  </div>
                  <div>
                    <span className="block font-sans text-slate-500">Username Withdraw</span>
                    <strong className="text-slate-900">{usernameLim.toLocaleString()} EMR</strong>
                  </div>
                  <div>
                    <span className="block font-sans text-slate-500">App Code Withdraw</span>
                    <strong className="text-blue-700">{appCodeLim.toLocaleString()} EMR</strong>
                  </div>
                  <div>
                    <span className="block font-sans text-slate-500">Big Payment Alert</span>
                    <strong className="text-red-700">≥ {bigAlertLim.toLocaleString()} EMR</strong>
                  </div>
                </div>

                {/* Automatic Idle-Balance Bank Interest Panel (2% -> 10% curve) */}
                {(() => {
                  const yieldInfo = computeBankIdleInterestSummary(activeBank);
                  return (
                    <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-2">
                          <TrendingUp className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
                          <div>
                            <p className="text-xs font-semibold text-emerald-950">
                              Automatic Idle-Balance Interest ·{' '}
                              <span className="font-mono tabular-nums text-emerald-700">
                                {yieldInfo.ratePct.toFixed(2)}% / mo
                              </span>{' '}
                              ({yieldInfo.tierName})
                            </p>
                            <p className="text-[11px] text-emerald-900/80 mt-0.5">
                              Untouched money over the last 30 days earns auto-scaling interest from{' '}
                              <strong>2.00%</strong> up to <strong>10.00%</strong> cap (8%+ unlocks at 500,000 EMR idle).
                            </p>
                          </div>
                        </div>
                        {!readOnly && (
                          <button
                            type="button"
                            disabled={yieldInfo.projectedMonthlyInterestEmr <= 0}
                            onClick={() => void handleCreditBankIdleInterest()}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Credit +{yieldInfo.projectedMonthlyInterestEmr.toLocaleString()} EMR
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-emerald-200/70">
                        <div>
                          <span className="block font-sans text-emerald-900/70">Idle Eligible (30d)</span>
                          <strong className="text-emerald-950">
                            {yieldInfo.idleEligibleEmr.toLocaleString()} EMR
                          </strong>
                        </div>
                        <div>
                          <span className="block font-sans text-emerald-900/70">Moved Out (30d)</span>
                          <strong className="text-slate-700">
                            {yieldInfo.movedLast30DaysEmr.toLocaleString()} EMR
                          </strong>
                        </div>
                        <div>
                          <span className="block font-sans text-emerald-900/70">Next Tier Goal</span>
                          <strong className="text-emerald-950">
                            {yieldInfo.nextTierMinEmr !== null
                              ? `${yieldInfo.nextTierRatePct?.toFixed(1)}% @ ${yieldInfo.nextTierMinEmr.toLocaleString()}`
                              : '10.0% Max Cap'}
                          </strong>
                        </div>
                        <div>
                          <span className="block font-sans text-emerald-900/70">Total Earned</span>
                          <strong className="text-emerald-700">
                            +{yieldInfo.totalInterestEarnedEmr.toLocaleString()} EMR
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Collapsible Account Payment, Withdrawal Limits & Big Payment Alert Settings */}
                {showLimitsPanel && canEditLimits && (
                  <form
                    onSubmit={(e) => void handleSaveLimits(e)}
                    className="bg-blue-50/50 border border-blue-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-900">
                        Account Limit Settings ({activeBank.docId})
                      </p>
                      <span className="text-[11px] text-slate-500">
                        Card limits (Tx, Q Pay, Withdrawal &amp; Bank Spending) are set per card below
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Pay Limit (UPI)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={MAX_BANK_UPI_PAY_LIMIT_EMR}
                          value={limitUpiPayEmr}
                          onChange={(e) => setLimitUpiPayEmr(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                        />
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          Max: {MAX_BANK_UPI_PAY_LIMIT_EMR.toLocaleString()} EMR per UPI payment
                        </p>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Max Withdrawal (Username)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={MAX_USERNAME_WITHDRAW_LIMIT_EMR}
                          value={limitUsernameEmr}
                          onChange={(e) => setLimitUsernameEmr(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                        />
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          Max: {MAX_USERNAME_WITHDRAW_LIMIT_EMR.toLocaleString()} EMR
                        </p>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Max Withdrawal (Bank App Code)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={MAX_APP_CODE_WITHDRAW_LIMIT_EMR}
                          value={limitAppCodeEmr}
                          onChange={(e) => setLimitAppCodeEmr(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                        />
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          Max: {MAX_APP_CODE_WITHDRAW_LIMIT_EMR.toLocaleString()} EMR
                        </p>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Big Payment Alert (EMR ≥)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={MAX_BIG_PAYMENT_ALERT_EMR}
                          value={limitBigAlertEmr}
                          onChange={(e) => setLimitBigAlertEmr(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                        />
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          Max: {MAX_BIG_PAYMENT_ALERT_EMR.toLocaleString()} EMR
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowLimitsPanel(false)}
                        className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                      >
                        Save Account Limits
                      </button>
                    </div>
                  </form>
                )}

                {/* STRICT BRANCH OWNERSHIP LOCK OR IN-BRANCH COUNTER */}
                {isBankTeller ? (
                  !isAccountAtActiveBranch ? (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div className="text-xs text-amber-950 space-y-1">
                          <p className="font-semibold">
                            Branch Ownership Lock — Managed Exclusively by{' '}
                            <span className="font-mono">{activeBank.branchCode || 'BR-MC01-MAIN'}</span>
                          </p>
                          <p className="text-amber-900">
                            Your active counter is{' '}
                            <strong className="font-mono">{activeBranch?.branchCode}</strong>. Deposits, withdrawals, currency exchange, and card issuance are blocked here. To move this account to{' '}
                            <strong className="font-mono">{activeBranch?.branchCode}</strong>, submit a Branch Change Request to the Manager below.
                          </p>
                        </div>
                      </div>

                      {pendingTransferForAccount ? (
                        <div className="bg-white border border-amber-300 rounded-lg px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
                          <ArrowRightLeft className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>
                            Pending Manager Approval:{' '}
                            <strong className="font-mono">{pendingTransferForAccount.docId}</strong> ({pendingTransferForAccount.fromBranchCode} → {pendingTransferForAccount.toBranchCode})
                          </span>
                        </div>
                      ) : (
                        <form
                          onSubmit={(e) => void handleSendBranchTransferRequest(e)}
                          className="flex flex-wrap items-center gap-2 pt-1"
                        >
                          <input
                            type="text"
                            value={transferReason}
                            onChange={(e) => setTransferReason(e.target.value)}
                            placeholder="Reason for branch transfer (optional)..."
                            className="flex-1 min-w-0 sm:min-w-48 px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                          />
                          <button
                            type="submit"
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-amber-700 rounded-lg hover:bg-amber-800 cursor-pointer whitespace-nowrap"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>
                              Request Branch Change → {activeBranch?.branchCode}
                            </span>
                          </button>
                        </form>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4 pt-3 border-t border-slate-100">
                      {/* Withdrawal Verification Bar */}
                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <ShieldCheck className="w-4 h-4 text-blue-700" />
                            <span>Withdrawal Verification Method</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setVerifyMethod('username')}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                verifyMethod === 'username'
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Username (≤ {usernameLim} EMR)
                            </button>
                            <button
                              type="button"
                              disabled={activeDebitCards.length === 0}
                              onClick={() => setVerifyMethod('debit_card')}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer disabled:opacity-40 ${
                                verifyMethod === 'debit_card'
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Debit Card {activeDebitCards.length > 0 ? `(≤ ${activeDebitLim.toLocaleString()} EMR)` : '(None)'}
                            </button>
                            {activeCreditCards.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setVerifyMethod('credit_card')}
                                className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                  verifyMethod === 'credit_card'
                                    ? 'bg-indigo-700 text-white'
                                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                Credit Cash (≤ {activeCreditWithdrawLim.toLocaleString()} EMR)
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setVerifyMethod('app_code')}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                verifyMethod === 'app_code'
                                  ? 'bg-blue-700 text-white'
                                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              Bank App Code (≤ {appCodeLim.toLocaleString()} EMR)
                            </button>
                          </div>
                        </div>

                        {verifyMethod === 'debit_card' && activeDebitCards.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-slate-600">Active Debit Card:</span>
                            <select
                              value={selectedDebitCardId}
                              onChange={(e) => {
                                setSelectedDebitCardId(e.target.value);
                                setEnteredDebitCardPin('');
                              }}
                              className="px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            >
                              {activeDebitCards.map((c) => {
                                const cLim = getCardLimits(c, activeBank.emeraldBalance ?? 0);
                                return (
                                  <option key={c.id} value={c.id}>
                                    {c.cardNetwork} Debit •••• {c.cardLast4} (Limit{' '}
                                    {cLim.withdrawalLimitEmr.toLocaleString()} EMR · 70% max{' '}
                                    {cLim.maxWithdrawalLimitEmr.toLocaleString()})
                                    {c.cardPinSet ? ' · PIN Req' : ''}
                                  </option>
                                );
                              })}
                            </select>
                            {activeSelectedDebit?.cardPinSet && activeSelectedDebit?.cardPinHash && (
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={4}
                                value={enteredDebitCardPin}
                                onChange={(e) =>
                                  setEnteredDebitCardPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                                }
                                placeholder="4-digit Card PIN"
                                autoComplete="off"
                                className="w-36 px-2.5 py-1 text-xs font-mono tracking-widest bg-white border border-emerald-400 rounded-md"
                              />
                            )}
                          </div>
                        )}

                        {verifyMethod === 'credit_card' && activeCreditCards.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-slate-600">Credit Card Cash Advance:</span>
                            <select
                              value={selectedCreditCardId}
                              onChange={(e) => {
                                setSelectedCreditCardId(e.target.value);
                                setEnteredDebitCardPin('');
                              }}
                              className="px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            >
                              {activeCreditCards.map((c) => {
                                const lim = getCardLimits(c);
                                return (
                                  <option key={c.id} value={c.id}>
                                    {c.cardNetwork} Credit •••• {c.cardLast4} (Withdraw ≤{' '}
                                    {lim.withdrawalLimitEmr.toLocaleString()} / 30% max{' '}
                                    {lim.maxWithdrawalLimitEmr.toLocaleString()} EMR)
                                    {c.cardPinSet ? ' · PIN Req' : ''}
                                  </option>
                                );
                              })}
                            </select>
                            {activeSelectedCredit?.cardPinSet && activeSelectedCredit?.cardPinHash && (
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={4}
                                value={enteredDebitCardPin}
                                onChange={(e) =>
                                  setEnteredDebitCardPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                                }
                                placeholder="4-digit Card PIN"
                                autoComplete="off"
                                className="w-36 px-2.5 py-1 text-xs font-mono tracking-widest bg-white border border-indigo-400 rounded-md"
                              />
                            )}
                          </div>
                        )}

                        {verifyMethod === 'app_code' && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleSendWithdrawalCode(emrAmount)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              <span>Send 6-Digit Code to Citizen Bank App</span>
                            </button>
                            <input
                              type="text"
                              maxLength={6}
                              value={enteredAppCode}
                              onChange={(e) => setEnteredAppCode(e.target.value.replace(/\D/g, ''))}
                              placeholder="Enter 6-digit code..."
                              autoComplete="off"
                              className="w-44 px-2.5 py-1.5 text-xs font-mono tracking-widest bg-white border border-blue-300 rounded-md"
                            />
                            {pendingOtpsForAccount.length > 0 && (
                              <span className="text-[11px] font-mono text-blue-700">
                                {pendingOtpsForAccount.length} active code{pendingOtpsForAccount.length === 1 ? '' : 's'} waiting
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Deposit / Withdraw Controls */}
                      {!isPureDepositChecker && (
                        <div className="space-y-4">
                          {/* Tagged Chest Deposit with Denomination Counter + Optional MAT -> Emerald Fee */}
                          <div className="bg-emerald-50/40 border border-emerald-200 rounded-xl p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="text-xs font-bold text-slate-900">
                                  Teller Tagged Deposit → Branch Chest ({activeBranch?.branchCode})
                                </p>
                                <p className="text-[11px] text-slate-600">
                                  Tags the deposit with a unique <span className="font-mono">DP-</span> ID, auto-boxes deposits over 1 stack, and stages them in the Chest for Deposit Checker verification.
                                </p>
                              </div>
                            </div>

                            <DenominationCounterPanel
                              counts={tellerCounts}
                              onChange={setTellerCounts}
                              mode="combined"
                              title="Deposit Denomination Counter (Emeralds & MAT)"
                              subtitle="Single (1), Stack (64), Block (9), Stack of Blocks (576). Counts > 1 stack automatically use a Box."
                              tagPreview={`DP-${(activeBranch?.areaCode || activeBranch?.branchCode || 'BNK').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6)}-XXXX`}
                              showPackaging
                              compact
                            />

                            {(() => {
                              const evalPreview = evaluatePhysicalCurrencyCounts(tellerCounts);
                              const hasMat = evalPreview.totalMatIon > 0;
                              const convPreview =
                                depositConvertMatToEmr && hasMat
                                  ? calculateMatToEmrWithFee(
                                      evalPreview.totalMatIon,
                                      emrPerIon,
                                      depositMatFeePct
                                    )
                                  : null;
                              return (
                                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                  <div className="flex flex-wrap items-center gap-3 text-xs">
                                    <label className="inline-flex items-center gap-1.5 text-slate-800 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={depositConvertMatToEmr}
                                        onChange={(e) =>
                                          setDepositConvertMatToEmr(e.target.checked)
                                        }
                                        className="rounded border-slate-300"
                                      />
                                      <span>Convert MAT → Emerald on deposit</span>
                                    </label>
                                    {depositConvertMatToEmr && (
                                      <label className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-700">
                                        <span>Fee %:</span>
                                        <input
                                          type="number"
                                          min={0}
                                          max={50}
                                          value={depositMatFeePct}
                                          onChange={(e) =>
                                            setDepositMatFeePct(
                                              Math.min(50, Math.max(0, Number(e.target.value) || 0))
                                            )
                                          }
                                          className="w-14 px-1.5 py-1 text-xs bg-white border border-slate-300 rounded text-center"
                                        />
                                      </label>
                                    )}
                                    {convPreview && (
                                      <span className="text-[11px] font-mono text-emerald-800">
                                        Gross {convPreview.grossEmr} EMR − {convPreview.feePct}% fee ({convPreview.feeEmr} EMR) = <strong>+{convPreview.netEmr} EMR</strong>
                                      </span>
                                    )}
                                  </div>

                                  <button
                                    type="button"
                                    disabled={evalPreview.totalEmr <= 0 && evalPreview.totalMatIon <= 0}
                                    onClick={() => void handleTaggedChestDeposit()}
                                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 rounded-lg cursor-pointer whitespace-nowrap"
                                  >
                                    <Tag className="w-3.5 h-3.5" />
                                    <span>
                                      Tag{evalPreview.boxUsed ? ' & Box' : ''} Deposit → Chest
                                    </span>
                                  </button>
                                </div>
                              );
                            })()}

                            {(() => {
                              const accountDeposits = [...depositChecks]
                                .filter(
                                  (d) =>
                                    d.bankAccountId === activeBank.id ||
                                    d.bankDocId === activeBank.docId
                                )
                                .sort((a, b) => b.id.localeCompare(a.id))
                                .slice(0, 5);
                              if (accountDeposits.length === 0) return null;
                              return (
                                <div className="pt-2 border-t border-emerald-200/80 space-y-1.5">
                                  <p className="text-[11px] font-semibold text-slate-800">
                                    Recent Tagged Deposits on {activeBank.docId}
                                  </p>
                                  <div className="space-y-1">
                                    {accountDeposits.map((dc) => {
                                      const st =
                                        dc.verificationStatus ||
                                        (dc.chestStatus === 'InSafe'
                                          ? 'Verified'
                                          : 'PendingCheck');
                                      const badgeClass =
                                        st === 'Verified' || dc.chestStatus === 'InSafe'
                                          ? 'text-emerald-800 bg-emerald-100 border-emerald-300'
                                          : st === 'ReversedMismatch'
                                          ? 'text-red-800 bg-red-100 border-red-300'
                                          : st === 'RecheckRequired'
                                          ? 'text-amber-900 bg-amber-100 border-amber-300'
                                          : st === 'Closed'
                                          ? 'text-slate-700 bg-slate-100 border-slate-300'
                                          : 'text-indigo-800 bg-indigo-100 border-indigo-300';
                                      return (
                                        <div
                                          key={dc.id}
                                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-emerald-200/70 rounded-md px-2.5 py-1.5"
                                        >
                                          <span className="font-mono text-slate-900">
                                            <strong>{dc.depositTxId || dc.docId}</strong> ·{' '}
                                            {dc.expectedCountsSummary}
                                          </span>
                                          <span
                                            className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badgeClass}`}
                                          >
                                            {st === 'Verified' || dc.chestStatus === 'InSafe'
                                              ? 'In Safe (Verified)'
                                              : st === 'RecheckRequired'
                                              ? 'Recheck Required'
                                              : st === 'ReversedMismatch'
                                              ? 'Reversed (Audit)'
                                              : st === 'Closed'
                                              ? 'Closed'
                                              : 'In Chest (Left to Check)'}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })()}
                          </div>

                          {/* In-Branch Quick Withdrawals (EMR & MAT Vault) */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <p className="text-xs font-semibold text-slate-900">
                                In-Branch Emerald Withdrawal ({activeBranch?.branchCode})
                              </p>
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  min={0.0001}
                                  step="any"
                                  value={emrAmount}
                                  onChange={(e) => setEmrAmount(Number(e.target.value))}
                                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleEmrMove('withdraw')}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                                >
                                  Withdraw EMR
                                </button>
                              </div>
                              <WithdrawalItemHelper mode="emr" emrAmount={emrAmount} />
                            </div>

                            <div className="space-y-2">
                              <p className="text-xs font-semibold text-slate-900">
                                In-Branch Mat Vault Withdrawal (Cash Sub-Units: GUG 0.5 / IUG 0.1 ION)
                              </p>
                              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                                <input type="number" min={0} value={matNet} onChange={(e) => setMatNet(Number(e.target.value))} placeholder="NET" title="Netherite (1000 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                                <input type="number" min={0} value={matDia} onChange={(e) => setMatDia(Number(e.target.value))} placeholder="DIA" title="Diamond (100 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                                <input type="number" min={0} value={matGol} onChange={(e) => setMatGol(Number(e.target.value))} placeholder="GOL" title="Gold (10 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                                <input type="number" min={0} value={matIon} onChange={(e) => setMatIon(Number(e.target.value))} placeholder="ION" title="Iron (1 ION — main unit)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                                <input type="number" min={0} value={matGug} onChange={(e) => setMatGug(Number(e.target.value))} placeholder="GUG" title="Bank ↔ cash sub-unit: 0.5 ION (5 IUG)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                                <input type="number" min={0} value={matIug} onChange={(e) => setMatIug(Number(e.target.value))} placeholder="IUG" title="Bank ↔ cash sub-unit: 0.1 ION" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleMatVaultMove('withdraw')}
                                className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                              >
                                Withdraw Mat
                              </button>
                              <WithdrawalItemHelper
                                mode="mat"
                                net={matNet}
                                dia={matDia}
                                gol={matGol}
                                ion={matIon}
                                gug={matGug}
                                iug={matIug}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 bg-slate-50 rounded-lg p-3">
                    <strong>Home Branch Managed ({activeBank.branchCode || 'BR-MC01-MAIN'}):</strong> Visit your home branch for deposits/withdrawals. For withdrawals above <strong>{usernameLim} EMR</strong>, use an active Debit Card or read your 6-digit code in <strong>Requests &amp; Alerts</strong>. To change branches, visit the new branch to send a request to the Manager.
                  </div>
                )}

                <ProvenanceStamp
                  madeByMark={activeBank.madeByMark}
                  approvedByMark={activeBank.approvedByMark}
                  approvalStatus={activeBank.approvalStatus}
                />
              </div>

              {/* DEBIT & CREDIT CARDS PANEL (RuPay / Visa / Mastercard) */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-blue-700" />
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Debit &amp; Credit Cards ({activeBankCards.length})
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        RuPay Credit supports UPI Pay-Later · Debit cards provide quick account lookup &amp; separate withdrawal limits.
                      </p>
                    </div>
                  </div>
                  {isBankTeller && isAccountAtActiveBranch && (
                    <button
                      type="button"
                      onClick={() => setShowIssueCard((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showIssueCard ? 'Cancel' : 'Issue Card'}</span>
                    </button>
                  )}
                </div>

                {showIssueCard && isBankTeller && isAccountAtActiveBranch && (
                  <form
                    onSubmit={(e) => void handleIssueCard(e)}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Card Type</label>
                        <select
                          value={newCardType}
                          onChange={(e) => setNewCardType(e.target.value as CardType)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        >
                          <option value="Debit">Debit Card</option>
                          <option value="Credit">Credit Card (Pay Later)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Card Network</label>
                        <select
                          value={newCardNetwork}
                          onChange={(e) => setNewCardNetwork(e.target.value as CardNetwork)}
                          className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                        >
                          {CARD_NETWORKS.map((net) => (
                            <option key={net} value={net}>
                              {net}
                              {newCardType === 'Credit'
                                ? ` (${CREDIT_CARD_MONTHLY_INTEREST_PCT[net]}%/mo${net === 'RuPay' ? ' · UPI Pay Later · 0% Tax' : ' · Q Pay Ready'})`
                                : net === 'RuPay'
                                ? ' (0% Card Tax Free)'
                                : ' (Q Pay Ready)'}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">
                          {newCardType === 'Debit'
                            ? `Debit Withdraw Limit (70% Max: ${getMaxDebitWithdrawalLimitEmr(activeBank.emeraldBalance ?? 0).toLocaleString()})`
                            : `Bank Spending Limit (Max ${MAX_CREDIT_SPENDING_LIMIT_EMR.toLocaleString()})`}
                        </label>
                        <input
                          type="number"
                          min={newCardType === 'Debit' ? 0 : MIN_CREDIT_SPENDING_LIMIT_EMR}
                          max={
                            newCardType === 'Debit'
                              ? getMaxDebitWithdrawalLimitEmr(activeBank.emeraldBalance ?? 0)
                              : MAX_CREDIT_SPENDING_LIMIT_EMR
                          }
                          value={newCardType === 'Debit' ? newCardDebitLimit : newCardCreditLimit}
                          onChange={(e) =>
                            newCardType === 'Debit'
                              ? setNewCardDebitLimit(Number(e.target.value))
                              : setNewCardCreditLimit(Number(e.target.value))
                          }
                          className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                      >
                        Issue {newCardNetwork} {newCardType}
                      </button>
                    </div>
                    {(newCardNetwork === 'Visa' || newCardNetwork === 'Mastercard') && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                            Card Tier ({newCardNetwork})
                          </label>
                          <select
                            value={newCardTierId || cardTiersList.find((t) => t.networks.includes(newCardNetwork))?.id || ''}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setNewCardTierId(nextId);
                              const match = cardTiersList.find((t) => t.id === nextId);
                              if (match?.defaultRewardTierId) {
                                setNewCardRewardTierId(match.defaultRewardTierId);
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          >
                            {cardTiersList
                              .filter((t) => t.networks.includes(newCardNetwork))
                              .map((t) => {
                                const rm = getRarityMeta(t.rarity);
                                const issued = getCardTierIssuedCount(t.id, bankCards);
                                const capTxt =
                                  typeof t.maxSupply === 'number' && t.maxSupply > 0
                                    ? ` · ${issued}/${t.maxSupply}`
                                    : '';
                                return (
                                  <option key={t.id} value={t.id}>
                                    [{rm.shortLabel}] {t.name} (R{t.rank}){capTxt}
                                  </option>
                                );
                              })}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-0.5">
                            Reward Tier (Offers Access)
                          </label>
                          <select
                            value={
                              newCardRewardTierId ||
                              cardTiersList.find((t) => t.id === newCardTierId)?.defaultRewardTierId ||
                              rewardTiersList[0]?.id ||
                              ''
                            }
                            onChange={(e) => setNewCardRewardTierId(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                          >
                            {rewardTiersList.map((rt) => (
                              <option key={rt.id} value={rt.id}>
                                {rt.name} (R{rt.rank} · {getRarityMeta(rt.rarity).shortLabel})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500">
                      {newCardType === 'Credit'
                        ? `Credit Withdrawal Limit defaults to 30% of Bank Spending Limit (${Math.floor(
                            Math.min(MAX_CREDIT_SPENDING_LIMIT_EMR, Math.max(MIN_CREDIT_SPENDING_LIMIT_EMR, newCardCreditLimit || 1000)) *
                              CREDIT_WITHDRAWAL_MAX_PCT
                          ).toLocaleString()} EMR max).`
                        : `Debit Transaction Limit defaults to ${DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR.toLocaleString()} EMR (max ${MAX_DEBIT_TRANSACTION_LIMIT_EMR.toLocaleString()} EMR) · Debit Withdrawal max is ${Math.round(
                            DEBIT_WITHDRAWAL_MAX_PCT * 100
                          )}% of account balance (${getMaxDebitWithdrawalLimitEmr(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR).`}{' '}
                      {newCardNetwork === 'Visa' || newCardNetwork === 'Mastercard'
                        ? 'Quick Pay (Q Pay) is disabled by default and can be enabled up to 50% of Transaction Limit.'
                        : 'RuPay cards do not support Quick Pay (Visa & Mastercard only).'}
                    </p>
                  </form>
                )}

                {activeBankCards.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    No Debit or Credit cards linked to {activeBank.docId} yet.
                    {isBankTeller && isAccountAtActiveBranch
                      ? ' Click "Issue Card" to issue a RuPay, Visa, or Mastercard.'
                      : ' Visit your home branch to issue a RuPay, Visa, or Mastercard.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {activeBankCards.map((card) => {
                      const lim = getCardLimits(card, activeBank.emeraldBalance ?? 0);
                      const isCredit = lim.isCredit;
                      const isFrozen = card.status === 'Frozen';
                      const isRuPayUpi = lim.isRuPayCreditUpi;
                      const creditUsed = card.creditUsedEmr ?? 0;
                      const creditLimit = lim.bankSpendingLimitEmr;
                      const creditAvail = Math.max(0, creditLimit - creditUsed);
                      const isEditingThisCard = editingLimitsCardId === card.id;
                      const canEditBankSpendingLimit =
                        isCredit && isBankTeller && isAccountAtActiveBranch;

                      // Live dynamic max calculations while editing
                      const previewSpending = isCredit
                        ? canEditBankSpendingLimit
                          ? Math.min(
                              MAX_CREDIT_SPENDING_LIMIT_EMR,
                              Math.max(MIN_CREDIT_SPENDING_LIMIT_EMR, Number(editCardSpendingLimit) || 1000)
                            )
                          : creditLimit
                        : 0;
                      const previewMaxTx = isCredit
                        ? previewSpending
                        : MAX_DEBIT_TRANSACTION_LIMIT_EMR;
                      const previewTx = Math.min(
                        previewMaxTx,
                        Math.max(1, Number(editCardTxLimit) || previewMaxTx)
                      );
                      const previewMaxWithdraw = isCredit
                        ? Math.max(1, Math.floor(previewSpending * CREDIT_WITHDRAWAL_MAX_PCT))
                        : getMaxDebitWithdrawalLimitEmr(activeBank.emeraldBalance ?? 0);
                      const previewMaxQPay = lim.qPayEligible
                        ? Math.max(1, Math.floor(previewTx * QPAY_MAX_PCT_OF_TX_LIMIT))
                        : 0;

                      return (
                        <div
                          key={card.id}
                          className={`border rounded-xl p-4 space-y-3 ${
                            isFrozen
                              ? 'bg-slate-100/80 border-slate-300 opacity-80'
                              : isCredit
                              ? 'bg-slate-900 text-white border-slate-800'
                              : 'bg-slate-50 border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`text-xs font-bold tracking-wide ${
                                    isCredit && !isFrozen ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {card.cardNetwork} {card.cardType}
                                </span>
                                {isRuPayUpi && (
                                  <span className="text-[10px] font-mono font-semibold text-emerald-300">
                                    · UPI Pay Later
                                  </span>
                                )}
                                {lim.qPayEligible && (
                                  <span
                                    className={`text-[10px] font-mono font-semibold ${
                                      lim.quickPayEnabled
                                        ? isCredit && !isFrozen
                                          ? 'text-emerald-300'
                                          : 'text-emerald-700'
                                        : isCredit && !isFrozen
                                        ? 'text-slate-400'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    · Q Pay {lim.quickPayEnabled ? 'ON' : 'OFF'}
                                  </span>
                                )}
                                {isFrozen && (
                                  <span className="text-[10px] font-mono font-semibold text-red-700">
                                    · FROZEN
                                  </span>
                                )}
                                {card.cardPinSet && (
                                  <span
                                    className={`text-[10px] font-mono ${
                                      isCredit && !isFrozen ? 'text-slate-300' : 'text-emerald-700'
                                    }`}
                                  >
                                    · PIN Set
                                  </span>
                                )}
                                {isVisaOrMastercard(card) && (() => {
                                  const t = resolveCardTier(card, registry);
                                  const rt = resolveCardRewardTier(card, registry);
                                  const rm = getRarityMeta(t.rarity);
                                  const pendingCb = cardCashbacks
                                    .filter((cb) => cb.cardId === card.id && cb.status === 'Pending')
                                    .reduce((s, cb) => s + (cb.rewardAmountEmr ?? 0), 0);
                                  return (
                                    <>
                                      <span
                                        className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded ${getTierBadgeClasses(
                                          t.colorHint,
                                          isCredit && !isFrozen
                                        )}`}
                                        title={`Card Tier: ${t.name} (${rm.label})`}
                                      >
                                        {t.name} · {rm.shortLabel}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 text-[10px] font-mono font-medium rounded ${
                                          isCredit && !isFrozen
                                            ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-400/30'
                                            : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                        }`}
                                        title={`Reward Offer Tier: ${rt.name} (Rank ${rt.rank})`}
                                      >
                                        Offers: {rt.name}
                                      </span>
                                      {(card.rewardBoostPct ?? 0) > 0 && (
                                        <span
                                          className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded ${
                                            isCredit && !isFrozen
                                              ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                                          }`}
                                          title="Card Cashback Boost"
                                        >
                                          +{card.rewardBoostPct}% Boost
                                        </span>
                                      )}
                                      {pendingCb > 0 && (
                                        <span className="text-[10px] font-mono text-emerald-500 font-semibold">
                                          +{Number(pendingCb.toFixed(2))} CB pending
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                              <p
                                className={`text-[11px] font-mono mt-0.5 ${
                                  isCredit && !isFrozen ? 'text-slate-400' : 'text-slate-500'
                                }`}
                              >
                                {card.docId} · Exp {card.cardExpiry || '12/30'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(card.cardNumber || card.docId);
                                notify(`Copied card number ${card.cardNumber || card.docId}`, 'info');
                              }}
                              className={`p-1.5 rounded-md cursor-pointer ${
                                isCredit && !isFrozen
                                  ? 'text-slate-300 hover:bg-slate-800'
                                  : 'text-slate-500 hover:bg-slate-200'
                              }`}
                              title="Copy card number"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <p
                            className={`text-sm font-mono font-semibold tracking-wider tabular-nums ${
                              isCredit && !isFrozen ? 'text-white' : 'text-slate-900'
                            }`}
                          >
                            {card.cardNumber || `•••• •••• •••• ${card.cardLast4}`}
                          </p>

                          {/* Card Limits, Interest & POS Threshold Summary */}
                          {(() => {
                            const creditCalc = isCredit
                              ? calculateMonthlyCreditCardInterest(card)
                              : null;
                            const expPct = clampCardExpThresholdPct(card.cardExpThresholdPct);
                            return (
                              <div className="space-y-1 text-[11px] font-mono tabular-nums">
                                {isCredit && creditCalc && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-1 border-b border-white/10">
                                    <span className={isFrozen ? 'text-slate-600' : 'text-slate-300'}>
                                      Used: <strong>{creditUsed.toLocaleString()} EMR</strong>
                                      {creditCalc.accruedInterestEmr > 0 && (
                                        <span className="text-amber-300">
                                          {' '}
                                          +{creditCalc.accruedInterestEmr.toLocaleString()} ({creditCalc.ratePct}% auto)
                                        </span>
                                      )}
                                    </span>
                                    <span className={isFrozen ? 'text-slate-600' : 'text-emerald-300'}>
                                      Avail: <strong>{creditAvail.toLocaleString()} EMR</strong>
                                    </span>
                                  </div>
                                )}

                                <div
                                  className={`grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 ${
                                    isCredit && !isFrozen ? 'text-slate-300' : 'text-slate-700'
                                  }`}
                                >
                                  {isCredit && creditCalc && (
                                    <>
                                      <p>
                                        Bank Limit:{' '}
                                        <strong className={isFrozen ? 'text-slate-900' : 'text-white'}>
                                          {creditLimit.toLocaleString()} EMR
                                        </strong>
                                      </p>
                                      <p>
                                        Interest:{' '}
                                        <strong className={isFrozen ? 'text-slate-900' : 'text-amber-300'}>
                                          {creditCalc.ratePct}%/mo ({creditCalc.annualAprPct}% APR)
                                        </strong>
                                      </p>
                                    </>
                                  )}
                                  <p>
                                    Tx Limit:{' '}
                                    <strong>{lim.transactionLimitEmr.toLocaleString()} EMR</strong>
                                  </p>
                                  <p>
                                    Withdraw:{' '}
                                    <strong>{lim.withdrawalLimitEmr.toLocaleString()} EMR</strong>
                                  </p>
                                  <p className="col-span-2 opacity-90">
                                    POS Auth: EXP ≥ <strong>{expPct}%</strong> · PIN ≥{' '}
                                    <strong>{CARD_PIN_REQUIRED_THRESHOLD_PCT}%</strong>
                                    {isCredit && (
                                      <span>
                                        {' '}
                                        · Fraud Refund ≥ <strong>{CREDIT_FRAUD_REPORT_MIN_PCT}%</strong> (
                                        {Math.round(creditLimit * 0.1).toLocaleString()} EMR)
                                      </span>
                                    )}
                                  </p>
                                  {lim.qPayEligible ? (
                                    <p className="col-span-2">
                                      Q Pay:{' '}
                                      <strong>
                                        {lim.quickPayEnabled
                                          ? `Enabled · ${lim.quickPayLimitEmr.toLocaleString()} EMR`
                                          : 'Disabled (Default)'}
                                      </strong>{' '}
                                      <span className="opacity-70">
                                        (max {lim.maxQuickPayLimitEmr.toLocaleString()} · Non-refundable)
                                      </span>
                                    </p>
                                  ) : (
                                    <p className="col-span-2 opacity-75">
                                      {isRuPayUpi
                                        ? `UPI Pay: ${lim.upiPayLimitEmr.toLocaleString()} EMR (0% Tax Free) · Q Pay: Visa/MC only`
                                        : 'RuPay Card Tax: 0% Free · Q Pay: Visa & Mastercard only'}
                                    </p>
                                  )}
                                </div>
                              </div>
                            );
                          })()}

                          {/* Unified Per-Card Limit Settings Panel */}
                          {isEditingThisCard && canEditLimits && (
                            <div
                              className={`rounded-lg p-3 space-y-2.5 border text-xs ${
                                isCredit && !isFrozen
                                  ? 'bg-slate-800 border-slate-700 text-slate-100'
                                  : 'bg-white border-slate-300 text-slate-900'
                              }`}
                            >
                              <p className="text-[11px] font-semibold">
                                Card Limit Settings ({card.cardNetwork} {card.cardType})
                              </p>

                              {/* Credit Bank Spending Limit (Bank Teller Only) */}
                              {isCredit && (
                                <div>
                                  <label className="block text-[10px] opacity-80 mb-0.5">
                                    Bank Spending Limit (Credit Only · Max{' '}
                                    {MAX_CREDIT_SPENDING_LIMIT_EMR.toLocaleString()} EMR)
                                  </label>
                                  {canEditBankSpendingLimit ? (
                                    <input
                                      type="number"
                                      min={MIN_CREDIT_SPENDING_LIMIT_EMR}
                                      max={MAX_CREDIT_SPENDING_LIMIT_EMR}
                                      value={editCardSpendingLimit}
                                      onChange={(e) =>
                                        setEditCardSpendingLimit(Number(e.target.value))
                                      }
                                      className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-900 text-white border border-slate-600 rounded"
                                    />
                                  ) : (
                                    <p className="text-[11px] font-mono opacity-80">
                                      {creditLimit.toLocaleString()} EMR (Managed exclusively by your home bank branch)
                                    </p>
                                  )}
                                </div>
                              )}

                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[10px] opacity-80 mb-0.5">
                                    Transaction Limit
                                  </label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={previewMaxTx}
                                    value={editCardTxLimit}
                                    onChange={(e) => setEditCardTxLimit(Number(e.target.value))}
                                    className={`w-full px-2 py-1 text-xs font-mono tabular-nums border rounded ${
                                      isCredit && !isFrozen
                                        ? 'bg-slate-900 text-white border-slate-600'
                                        : 'bg-slate-50 text-slate-900 border-slate-300'
                                    }`}
                                  />
                                  <p className="text-[10px] font-mono opacity-70 mt-0.5">
                                    Max: {previewMaxTx.toLocaleString()} EMR
                                  </p>
                                </div>

                                <div>
                                  <label className="block text-[10px] opacity-80 mb-0.5">
                                    Withdrawal Limit
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={previewMaxWithdraw}
                                    value={editCardWithdrawLimit}
                                    onChange={(e) =>
                                      setEditCardWithdrawLimit(Number(e.target.value))
                                    }
                                    className={`w-full px-2 py-1 text-xs font-mono tabular-nums border rounded ${
                                      isCredit && !isFrozen
                                        ? 'bg-slate-900 text-white border-slate-600'
                                        : 'bg-slate-50 text-slate-900 border-slate-300'
                                    }`}
                                  />
                                  <p className="text-[10px] font-mono opacity-70 mt-0.5">
                                    Max: {previewMaxWithdraw.toLocaleString()} EMR
                                    {isCredit ? ' (30%)' : ' (70% of balance)'}
                                  </p>
                                </div>
                              </div>

                              {/* RuPay Credit UPI Pay Limit */}
                              {isRuPayUpi && (
                                <div>
                                  <label className="block text-[10px] opacity-80 mb-0.5">
                                    Pay Limit (UPI — RuPay Credit)
                                  </label>
                                  <input
                                    type="number"
                                    min={1}
                                    max={previewTx}
                                    value={editCardUpiPayLimit}
                                    onChange={(e) => setEditCardUpiPayLimit(Number(e.target.value))}
                                    className="w-full px-2 py-1 text-xs font-mono tabular-nums bg-slate-900 text-white border border-slate-600 rounded"
                                  />
                                  <p className="text-[10px] font-mono opacity-70 mt-0.5">
                                    Max: {previewTx.toLocaleString()} EMR (Transaction Limit)
                                  </p>
                                </div>
                              )}

                              {/* Quick Pay (Q Pay) Toggle & Limit — Visa & Mastercard ONLY */}
                              {lim.qPayEligible ? (
                                <div className="pt-2 border-t border-slate-500/20 space-y-2">
                                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                                    <span className="text-[11px] font-semibold">
                                      Enable Quick Pay (Q Pay)
                                    </span>
                                    <input
                                      type="checkbox"
                                      checked={editCardQPayEnabled}
                                      onChange={(e) => setEditCardQPayEnabled(e.target.checked)}
                                      className="w-4 h-4 accent-emerald-600 cursor-pointer"
                                    />
                                  </label>
                                  <div>
                                    <label className="block text-[10px] opacity-80 mb-0.5">
                                      Q Pay Limit (50% of Transaction Limit max)
                                    </label>
                                    <input
                                      type="number"
                                      min={1}
                                      max={previewMaxQPay}
                                      disabled={!editCardQPayEnabled}
                                      value={editCardQPayLimit}
                                      onChange={(e) =>
                                        setEditCardQPayLimit(Number(e.target.value))
                                      }
                                      className={`w-full px-2 py-1 text-xs font-mono tabular-nums border rounded disabled:opacity-45 ${
                                        isCredit && !isFrozen
                                          ? 'bg-slate-900 text-white border-slate-600'
                                          : 'bg-slate-50 text-slate-900 border-slate-300'
                                      }`}
                                    />
                                    <p className="text-[10px] font-mono opacity-70 mt-0.5">
                                      Max: {previewMaxQPay.toLocaleString()} EMR (50% of{' '}
                                      {previewTx.toLocaleString()} EMR Tx Limit)
                                    </p>
                                  </div>
                                </div>
                              ) : (
                                  <p className="text-[10px] opacity-75 pt-1 border-t border-slate-500/20">
                                    Quick Pay (Q Pay) is only available on Visa and Mastercard cards.
                                  </p>
                                )}

                                {lim.qPayEligible && isBankTeller && isAccountAtActiveBranch && (
                                  <div className="pt-2 border-t border-slate-500/20 grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div>
                                      <label className="block text-[10px] opacity-80 mb-0.5">
                                        Card Tier (Bank Teller)
                                      </label>
                                      <select
                                        value={editCardTierId}
                                        onChange={(e) => {
                                          const nextId = e.target.value;
                                          setEditCardTierId(nextId);
                                          const match = cardTiersList.find((t) => t.id === nextId);
                                          if (match?.defaultRewardTierId) {
                                            setEditCardRewardTierId(match.defaultRewardTierId);
                                          }
                                        }}
                                        className={`w-full px-2 py-1 text-xs border rounded ${
                                          isCredit && !isFrozen
                                            ? 'bg-slate-900 text-white border-slate-600'
                                            : 'bg-slate-50 text-slate-900 border-slate-300'
                                        }`}
                                      >
                                        {cardTiersList
                                          .filter((t) => !card.cardNetwork || t.networks.includes(card.cardNetwork as 'Visa' | 'Mastercard'))
                                          .map((t) => (
                                            <option key={t.id} value={t.id}>
                                              [{getRarityMeta(t.rarity).shortLabel}] {t.name} (R{t.rank})
                                            </option>
                                          ))}
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] opacity-80 mb-0.5">
                                        Reward Tier (Offers)
                                      </label>
                                      <select
                                        value={editCardRewardTierId}
                                        onChange={(e) => setEditCardRewardTierId(e.target.value)}
                                        className={`w-full px-2 py-1 text-xs border rounded ${
                                          isCredit && !isFrozen
                                            ? 'bg-slate-900 text-white border-slate-600'
                                            : 'bg-slate-50 text-slate-900 border-slate-300'
                                        }`}
                                      >
                                        {rewardTiersList.map((rt) => (
                                          <option key={rt.id} value={rt.id}>
                                            {rt.name} (R{rt.rank})
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div className="sm:col-span-2">
                                      <label className="block text-[10px] opacity-80 mb-0.5">
                                        Extra Cashback Boost % (0–25% · Bank Teller)
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        max={25}
                                        step="0.5"
                                        value={editCardRewardBoostPct}
                                        onChange={(e) =>
                                          setEditCardRewardBoostPct(Number(e.target.value))
                                        }
                                        className={`w-28 px-2 py-1 text-xs font-mono border rounded ${
                                          isCredit && !isFrozen
                                            ? 'bg-slate-900 text-white border-slate-600'
                                            : 'bg-slate-50 text-slate-900 border-slate-300'
                                        }`}
                                      />
                                    </div>
                                  </div>
                                )}

                                {/* POS Card EXP Required Threshold (11%–30%, Default 20%) */}
                                <div className="pt-2 border-t border-slate-500/20">
                                  <label className="block text-[10px] opacity-85 mb-0.5">
                                    POS Expiry (EXP) Required Threshold ({MIN_CARD_EXP_THRESHOLD_PCT}%–
                                    {MAX_CARD_EXP_THRESHOLD_PCT}% · Default {DEFAULT_CARD_EXP_THRESHOLD_PCT}%)
                                  </label>
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="number"
                                      min={MIN_CARD_EXP_THRESHOLD_PCT}
                                      max={MAX_CARD_EXP_THRESHOLD_PCT}
                                      value={editCardExpThresholdPct}
                                      onChange={(e) =>
                                        setEditCardExpThresholdPct(Number(e.target.value))
                                      }
                                      className={`w-24 px-2 py-1 text-xs font-mono tabular-nums border rounded ${
                                        isCredit && !isFrozen
                                          ? 'bg-slate-900 text-white border-slate-600'
                                          : 'bg-slate-50 text-slate-900 border-slate-300'
                                      }`}
                                    />
                                    <span className="text-[10px] font-mono opacity-75">
                                      % of total limit · Card PIN always required at ≥{' '}
                                      {CARD_PIN_REQUIRED_THRESHOLD_PCT}%
                                    </span>
                                  </div>
                                </div>

                              <div className="flex justify-end gap-1.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingLimitsCardId('')}
                                  className="px-2.5 py-1 text-[11px] opacity-80 hover:opacity-100 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSaveCardLimits(card)}
                                  className="px-3 py-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded cursor-pointer"
                                >
                                  Save Card Limits
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Credit Card Quick Pay-Later Spend Inline Box */}
                          {isCredit && cardSpendTargetId === card.id && !isFrozen && (
                            <div className="bg-slate-800 border border-slate-700 rounded-lg p-2.5 space-y-2">
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="number"
                                  min={0.0001}
                                  step="any"
                                  max={Math.min(creditAvail, lim.transactionLimitEmr)}
                                  value={cardSpendAmt}
                                  onChange={(e) => setCardSpendAmt(Number(e.target.value))}
                                  placeholder="EMR"
                                  className="px-2 py-1 text-xs font-mono bg-slate-900 text-white border border-slate-600 rounded"
                                />
                                <input
                                  type="text"
                                  value={cardSpendMemo}
                                  onChange={(e) => setCardSpendMemo(e.target.value)}
                                  placeholder="Merchant / Memo"
                                  className="px-2 py-1 text-xs bg-slate-900 text-white border border-slate-600 rounded"
                                />
                              </div>
                              <CollapsibleBillItemsEditor
                                items={cardSpendItems}
                                onChange={handleCardSpendItemsChange}
                                emrPerIon={emrPerIon}
                                toggleLabel="Billing Items (optional)"
                                title="Card Charge Items"
                                darkSurface
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setCardSpendTargetId('')}
                                  className="px-2 py-1 text-[11px] text-slate-300 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleCreditCardSpend(card)}
                                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-600 rounded hover:bg-emerald-700 cursor-pointer"
                                >
                                  Charge Card
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Card Action Buttons */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {isCredit && !isFrozen && (() => {
                              const creditCalc = calculateMonthlyCreditCardInterest(card);
                              return (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setCardSpendTargetId(cardSpendTargetId === card.id ? '' : card.id)}
                                    className="px-2.5 py-1 text-[11px] font-medium bg-white/10 text-white border border-white/20 rounded-md hover:bg-white/20 cursor-pointer"
                                  >
                                    Pay Later Spend
                                  </button>
                                  {creditCalc.totalDueEmr > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => void handlePayCreditBill(card)}
                                      className="px-2.5 py-1 text-[11px] font-medium bg-emerald-600 text-white rounded-md hover:bg-emerald-700 cursor-pointer"
                                      title={`Auto-includes ${creditCalc.accruedInterestEmr.toLocaleString()} EMR (${creditCalc.ratePct}% ${card.cardNetwork} interest)`}
                                    >
                                      Pay Bill ({creditCalc.totalDueEmr.toLocaleString()} EMR)
                                    </button>
                                  )}
                                </>
                              );
                            })()}
                            {canEditLimits && (
                              <button
                                type="button"
                                onClick={() =>
                                  isEditingThisCard
                                    ? setEditingLimitsCardId('')
                                    : openCardLimitsEditor(card)
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                  isCredit && !isFrozen
                                    ? 'bg-white/10 text-white border border-white/20 hover:bg-white/20'
                                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                <SlidersHorizontal className="w-3 h-3" />
                                <span>{isEditingThisCard ? 'Close Limits' : 'Card Limits'}</span>
                              </button>
                            )}
                            {canEditLimits && (
                              <button
                                type="button"
                                onClick={() => void handleToggleFreezeCard(card)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                  isCredit && !isFrozen
                                    ? 'bg-white/10 text-slate-200 border border-white/20 hover:bg-white/20'
                                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                <Snowflake className="w-3 h-3" />
                                <span>{isFrozen ? 'Unfreeze' : 'Freeze'}</span>
                              </button>
                            )}
                            {isMastercard(card) && (
                              <button
                                type="button"
                                onClick={() => jumpToRewards('gamble', card.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                                  isCredit && !isFrozen
                                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40 hover:bg-amber-500/30'
                                    : 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100'
                                }`}
                              >
                                <Dices className="w-3 h-3" />
                                <span>Gamble Wheel</span>
                              </button>
                            )}
                            {isVisaOrMastercard(card) && (
                              <button
                                type="button"
                                onClick={() => jumpToRewards('tiers', card.id)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                                  isCredit && !isFrozen
                                    ? 'bg-white/10 text-emerald-200 border border-white/20 hover:bg-white/20'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                                }`}
                              >
                                <Star className="w-3 h-3" />
                                <span>Rewards</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Visa & Mastercard Rewards, Tiers & Gamble Wheel Hub */}
              <div ref={rewardsSectionRef}>
                <CardRewardsAndGamblePanel
                  activeBank={activeBank}
                  activeBankCards={activeBankCards}
                  canManageRewards={isBankTeller}
                  isGovTeller={isBankTeller}
                  actorMark={
                    operatorSession?.officialMark ||
                    activeBank.citizenDocId ||
                    'CARDHOLDER'
                  }
                  focusTab={rewardsFocusTab}
                  focusCardId={rewardsFocusCardId}
                  focusNonce={rewardsFocusNonce}
                />
              </div>

              {/* UPI Instant Payment (with RuPay Credit Card option!) + UPI Handle Manager */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <form
                  onSubmit={(e) => void handleSendUpiPayment(e)}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <Send className="w-4 h-4 text-emerald-700" />
                      <span>Instant UPI Pay</span>
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setUpiCurrency('EMR')}
                        className={`px-2 py-0.5 rounded-md font-medium cursor-pointer ${
                          upiCurrency === 'EMR'
                            ? 'bg-emerald-700 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        EMR
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUpiCurrency('MAT');
                          if (upiSource.startsWith('card:')) setUpiSource('bank');
                        }}
                        className={`px-2 py-0.5 rounded-md font-medium cursor-pointer ${
                          upiCurrency === 'MAT'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        MAT (ION)
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {upiCurrency === 'MAT' ? (
                      <>
                        Send <strong>MAT (ION)</strong> directly <strong>bank-to-bank only</strong> via any <span className="font-mono">name@provider</span> or MC username. Cards cannot send MAT.
                      </>
                    ) : (
                      <>
                        Pay using any <span className="font-mono">name@provider</span> or MC username. Active <strong>RuPay Credit Cards</strong> can pay on UPI now and settle later!
                      </>
                    )}
                  </p>

                  {/* Payment Source Selector: Bank Balance vs RuPay Credit Card (EMR only) */}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Pay From Source
                    </label>
                    <select
                      value={upiCurrency === 'MAT' ? 'bank' : upiSource}
                      onChange={(e) => setUpiSource(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="bank">
                        {upiCurrency === 'MAT'
                          ? `Bank Mat Vault — ${activeBank.docId} (${formatMat(activeBank.matVaultIon ?? 0)} · Bank-to-Bank Only)`
                          : `Bank Balance — ${activeBank.docId} (${(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR · Pay Limit ${upiPayLim.toLocaleString()} EMR)`}
                      </option>
                      {upiCurrency === 'EMR' &&
                        citizenRuPayCreditCards.map((cc) => {
                          const cLim = getCardLimits(cc);
                          const avail = Math.max(
                            0,
                            cLim.bankSpendingLimitEmr - (cc.creditUsedEmr ?? 0)
                          );
                          return (
                            <option key={cc.id} value={`card:${cc.id}`}>
                              RuPay Credit •••• {cc.cardLast4} — Pay Later ({avail.toLocaleString()} EMR avail · UPI Limit {cLim.upiPayLimitEmr.toLocaleString()})
                            </option>
                          );
                        })}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Recipient UPI ID or MC Username
                    </label>
                    <input
                      type="text"
                      required
                      value={upiTargetInput}
                      onChange={(e) => setUpiTargetInput(e.target.value)}
                      placeholder="e.g. maya@emrpay or MayaMiner"
                      autoComplete="off"
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  {resolvedUpiRecipient && (
                    <div
                      className={`text-[11px] rounded-lg px-3 py-2 border ${
                        resolvedUpiRecipient.found
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      {resolvedUpiRecipient.found ? (
                        <div>
                          {resolvedUpiRecipient.isBusiness && resolvedUpiRecipient.businessName ? (
                            <>
                              <strong>Verified Business:</strong>{' '}
                              <span className="font-semibold text-emerald-950">
                                {resolvedUpiRecipient.businessName}
                              </span>{' '}
                              · Owner: {resolvedUpiRecipient.holderName} →{' '}
                              <span className="font-mono">
                                {resolvedUpiRecipient.bank.docId}
                              </span>{' '}
                              (Business)
                            </>
                          ) : (
                            <>
                              <strong>Verified Recipient:</strong> {resolvedUpiRecipient.holderName} →{' '}
                              <span className="font-mono">
                                {resolvedUpiRecipient.bank.accountLabel || resolvedUpiRecipient.bank.docId}
                              </span>{' '}
                              ({resolvedUpiRecipient.bank.accountType || 'Savings'})
                            </>
                          )}
                        </div>
                      ) : (
                        <div>{resolvedUpiRecipient.reason}</div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">
                        {upiCurrency === 'MAT' ? 'Amount (ION)' : 'Amount (EMR)'}
                      </label>
                      {upiCurrency === 'MAT' ? (
                        <input
                          type="number"
                          min={0.1}
                          step={0.1}
                          required
                          value={upiAmountIon}
                          onChange={(e) => setUpiAmountIon(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      ) : (
                        <input
                          type="number"
                          min={0.0001}
                          step="any"
                          required
                          value={upiAmountEmr}
                          onChange={(e) => setUpiAmountEmr(Number(e.target.value))}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Note / Memo</label>
                      <input
                        type="text"
                        value={upiMemo}
                        onChange={(e) => setUpiMemo(e.target.value)}
                        placeholder="Shop order, rent..."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  {upiCurrency === 'MAT' && upiAmountIon > 0 && (
                    <p className="text-[11px] font-mono text-slate-600">
                      {formatDecimalIonBreakdown(upiAmountIon)} · ≈ {ionToEmr(roundIonTenths(upiAmountIon), emrPerIon).toLocaleString()} EMR limit equiv
                    </p>
                  )}
                  <CollapsibleBillItemsEditor
                    items={upiItems}
                    onChange={(next) => handleUpiItemsChange(next, upiCurrency)}
                    emrPerIon={emrPerIon}
                    toggleLabel="Add Billing Items (only if buying/selling)"
                    title="UPI Billing Items"
                  />
                  <button
                    type="submit"
                    disabled={
                      !resolvedUpiRecipient?.found ||
                      (upiCurrency === 'MAT' ? roundIonTenths(upiAmountIon) <= 0 : upiAmountEmr <= 0)
                    }
                    className={`w-full py-2 text-xs font-medium text-white rounded-lg disabled:opacity-40 cursor-pointer ${
                      upiCurrency === 'MAT'
                        ? 'bg-slate-800 hover:bg-slate-900'
                        : 'bg-emerald-700 hover:bg-emerald-800'
                    }`}
                  >
                    {upiCurrency === 'MAT'
                      ? `Send ${roundIonTenths(upiAmountIon) > 0 ? formatMat(roundIonTenths(upiAmountIon)) : ''} Bank-to-Bank via UPI`
                      : upiSource.startsWith('card:')
                        ? `Pay ${upiAmountEmr > 0 ? `${upiAmountEmr} EMR` : ''} via RuPay Credit UPI (Pay Later)`
                        : `Send ${upiAmountEmr > 0 ? `${upiAmountEmr} EMR` : ''} via UPI`}
                  </button>
                </form>

                {/* Manage Custom UPI IDs on Selected Account */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <AtSign className="w-4 h-4 text-blue-700" />
                    <span>My UPI IDs for {activeBank.docId}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Claim any custom handle + choose a bank/UPI provider from the list so anyone can pay directly into this{' '}
                    <strong>{activeBank.accountType || 'Savings'}</strong> account.
                  </p>

                  <form onSubmit={(e) => void handleAddUpiId(e)} className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        required
                        value={newUpiName}
                        onChange={(e) => setNewUpiName(e.target.value)}
                        placeholder="anyname"
                        autoComplete="off"
                        className="flex-1 min-w-0 px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                      <select
                        value={newUpiProvider}
                        onChange={(e) => setNewUpiProvider(e.target.value)}
                        className="px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg shrink-0"
                      >
                        {UPI_PROVIDERS.map((p) => (
                          <option key={p.handle} value={p.handle}>
                            {p.handle}
                          </option>
                        ))}
                      </select>
                    </div>
                    {newUpiName.trim() && (
                      <p className="text-[11px] font-mono text-slate-500">
                        Preview:{' '}
                        <strong className="text-blue-700">
                          {formatUpiId(newUpiName, newUpiProvider)}
                        </strong>
                      </p>
                    )}
                    <button
                      type="submit"
                      className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                    >
                      Claim Custom UPI ID
                    </button>
                  </form>

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    {(activeBank.upiIds || []).length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        No UPI IDs registered on this account yet.
                      </p>
                    ) : (
                      (activeBank.upiIds || []).map((u) => (
                        <div
                          key={u}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                        >
                          <span className="text-slate-900 truncate">{u}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(u);
                                notify(`Copied UPI ID ${u}`, 'info');
                              }}
                              className="text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Copy UPI ID"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveUpiId(u)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Remove UPI ID"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* In-Branch Currency Exchange (Home Branch Teller Mode Only — Tiered or Custom Rates) */}
              {isBankTeller && !isPureDepositChecker && isAccountAtActiveBranch && (() => {
                const parsedCustomRate = customEmrPerIon.trim() ? Number(customEmrPerIon) : NaN;
                const hasCustomRate = Number.isFinite(parsedCustomRate) && parsedCustomRate > 0;
                const effRate = hasCustomRate ? parsedCustomRate : emrPerIon;
                const tellerQuote = calculateCurrencyExchange({
                  dir: exchangeDir,
                  mode: exchangeMode,
                  amount: exchangeAmt,
                  emrPerIon: effRate,
                  customFeePct: useCustomExchangeFee ? exchangeMatFeePct : null,
                });
                const inputUnit =
                  exchangeDir === 'MAT_TO_EMR'
                    ? exchangeMode === 'receive'
                      ? 'EMR'
                      : 'ION'
                    : exchangeMode === 'receive'
                      ? 'ION'
                      : 'EMR';
                return (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <ArrowLeftRight className="w-4 h-4 text-blue-700" />
                        <span>In-Branch MAT ↔ EMR Exchange (Teller Custom Rates)</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        Registry: 1 ION = {emrPerIon} EMR
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={exchangeDir}
                        onChange={(e) => setExchangeDir(e.target.value as CurrencyExchangeDir)}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="MAT_TO_EMR">Mat Vault (ION) → Emerald (EMR)</option>
                        <option value="EMR_TO_MAT">Emerald (EMR) → Mat Vault (ION)</option>
                      </select>
                      <select
                        value={exchangeMode}
                        onChange={(e) => setExchangeMode(e.target.value as CurrencyExchangeMode)}
                        className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="spend">Spend exact {exchangeDir === 'MAT_TO_EMR' ? 'ION' : 'EMR'}</option>
                        <option value="receive">Receive exact {exchangeDir === 'MAT_TO_EMR' ? 'EMR' : 'ION'} (auto tax)</option>
                      </select>
                      <div className="relative">
                        <input
                          type="number"
                          min={0.1}
                          step={inputUnit === 'ION' ? 0.1 : 1}
                          value={exchangeAmt}
                          onChange={(e) => setExchangeAmt(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 pr-12 text-xs font-mono border border-slate-300 rounded-lg"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono text-slate-400">
                          {inputUnit}
                        </span>
                      </div>
                    </div>

                    {/* Teller Custom Fee % and Custom Exchange Rate Controls */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200">
                        <input
                          id="teller-custom-fee"
                          type="checkbox"
                          checked={useCustomExchangeFee}
                          onChange={(e) => setUseCustomExchangeFee(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <label htmlFor="teller-custom-fee" className="text-[11px] text-slate-700 cursor-pointer flex-1">
                          Custom Fee %
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step={0.1}
                          disabled={!useCustomExchangeFee}
                          value={useCustomExchangeFee ? exchangeMatFeePct : tellerQuote.feePct}
                          onChange={(e) =>
                            setExchangeMatFeePct(
                              Math.min(50, Math.max(0, Number(e.target.value) || 0))
                            )
                          }
                          className="w-16 px-1.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded text-center disabled:opacity-60"
                        />
                      </div>
                      <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200">
                        <label htmlFor="teller-custom-rate" className="text-[11px] text-slate-700">
                          Custom EMR/ION:
                        </label>
                        <input
                          id="teller-custom-rate"
                          type="number"
                          min={0.01}
                          step={0.1}
                          value={customEmrPerIon}
                          onChange={(e) => setCustomEmrPerIon(e.target.value)}
                          placeholder={`${emrPerIon} (default)`}
                          className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                      </div>
                    </div>

                    {/* Live Formula Breakdown */}
                    <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-blue-950">
                        <span>
                          {tellerQuote.tierLabel} · Fee: <strong>{tellerQuote.feePct}%</strong>
                          {hasCustomRate ? ` · Custom Rate: 1 ION = ${effRate} EMR` : ''}
                        </span>
                        <span className="font-mono">
                          {exchangeDir === 'MAT_TO_EMR'
                            ? `Debit ${formatMat(tellerQuote.sourceDebitIon)} → Credit ${tellerQuote.targetCreditEmr.toLocaleString()} EMR`
                            : `Debit ${tellerQuote.sourceDebitEmr.toLocaleString()} EMR → Credit ${formatMat(tellerQuote.targetCreditIon)}`}
                        </span>
                      </div>
                      <div className="font-mono text-blue-800">{tellerQuote.formulaText}</div>
                    </div>

                    <button
                      type="button"
                      disabled={exchangeAmt <= 0}
                      onClick={() => void handleExchange()}
                      className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer"
                    >
                      {exchangeDir === 'MAT_TO_EMR'
                        ? `Convert ${formatMat(tellerQuote.sourceDebitIon)} → ${tellerQuote.targetCreditEmr.toLocaleString()} EMR (${tellerQuote.feePct}% fee)`
                        : `Convert ${tellerQuote.sourceDebitEmr.toLocaleString()} EMR → ${formatMat(tellerQuote.targetCreditIon)} (${tellerQuote.feePct}% fee)`}
                    </button>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1 text-[10px] font-mono">
                      {EXCHANGE_FEE_TIERS.map((t) => (
                        <div
                          key={t.label}
                          className={`px-2 py-1 rounded border text-center ${
                            !tellerQuote.isCustomFee && tellerQuote.feePct === t.feePct
                              ? 'bg-blue-100 border-blue-300 text-blue-900 font-semibold'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          {t.label}: {t.feePct}%
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Right Column: Bank Ledger (DP-/WD-/UP-/CC-/BTR-) & Tax Bills */}
          <div className={`${canUseBank && activeBank ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-5`}>
            {canUseBank && activeBank && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Account Ledger &amp; Receipt IDs ({activeBank.docId})
                </h3>
                {(activeBank.transactions || []).length > 0 && (
                  <FindBar
                    value={bankTxFind}
                    onChange={setBankTxFind}
                    placeholder="Find by DP-/WD-/UP-/CC- ID, branch, UPI handle, memo, or date..."
                    matchCount={filteredBankTxs.length}
                    totalCount={(activeBank.transactions || []).length}
                    compact
                  />
                )}
                <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                  {filteredBankTxs.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      {(activeBank.transactions || []).length === 0
                        ? 'No transactions yet.'
                        : 'No transactions match your search.'}
                    </p>
                  ) : (
                    filteredBankTxs.map((tx) => {
                      const policy = evaluateTransactionDisputePolicy(tx, bankCards, merchants);
                      const isDisputingThis = disputingTxId === tx.id;
                      return (
                        <div
                          key={tx.id}
                          className="text-xs border-b border-slate-100 pb-2.5 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-slate-900">{tx.type}</span>
                                {tx.txId && (
                                  <span className="font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5">
                                    {tx.txId}
                                  </span>
                                )}
                                {tx.refunded && (
                                  <span className="font-mono text-[10px] font-semibold text-emerald-700">
                                    · REFUNDED
                                  </span>
                                )}
                                {tx.disputeStatus === 'Pending' && !tx.refunded && (
                                  <span className="font-mono text-[10px] font-semibold text-amber-700">
                                    · DISPUTE PENDING
                                  </span>
                                )}
                              </div>
                              <p className="text-slate-600 mt-0.5">{tx.note}</p>
                              {(tx.branchCode || tx.upiId || (tx.cardTaxEmr ?? 0) > 0) && (
                                <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                                  {tx.branchCode ? `Branch ${tx.branchCode}` : ''}
                                  {tx.branchCode && tx.tellerMark ? ` · Teller ${tx.tellerMark}` : ''}
                                  {tx.upiId ? `UPI ${tx.upiId}` : ''}
                                  {(tx.cardTaxEmr ?? 0) > 0
                                    ? ` · Card Tax ${tx.cardTaxEmr} EMR (${tx.cardTaxPaidBy || 'Customer'})`
                                    : ''}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                                <span className="text-[11px] font-mono text-slate-400">
                                  {tx.timestamp}
                                </span>
                                {(policy.isQuickPay || policy.isCreditCard) && (
                                  <span
                                    className={`text-[10px] font-medium ${
                                      policy.isQuickPay
                                        ? policy.merchantFlaggedFraud
                                          ? 'text-red-700'
                                          : 'text-amber-700'
                                        : policy.canOpenDispute
                                        ? 'text-blue-700'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    · {policy.policyLabel}
                                  </span>
                                )}
                                {!readOnly && policy.canOpenDispute && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDisputingTxId(isDisputingThis ? '' : tx.id);
                                      setDisputeReason('');
                                      setDisputeProof('');
                                    }}
                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700 hover:text-red-900 underline cursor-pointer"
                                  >
                                    <Flag className="w-3 h-3" />
                                    <span>
                                      {policy.isQuickPay ? 'Dispute (Fraud Proof)' : 'Report Fraud'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums shrink-0">
                              {tx.amountEmr !== undefined && (
                                <div className={tx.amountEmr >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                                  {tx.amountEmr >= 0 ? '+' : ''}
                                  {tx.amountEmr} EMR
                                </div>
                              )}
                              {tx.amountIon !== undefined && (
                                <div className={tx.amountIon >= 0 ? 'text-slate-900' : 'text-red-700'}>
                                  {tx.amountIon >= 0 ? '+' : ''}
                                  {tx.amountIon} ION
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {activeBank && (() => {
                              const matchedBill = bills.find(
                                (b) =>
                                  (tx.billDocId && b.docId === tx.billDocId) ||
                                  (tx.txId && b.txId === tx.txId)
                              );
                              if (!isBuySellTransaction({ tx, linkedBill: matchedBill })) {
                                return null;
                              }
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveBillModal(
                                      matchedBill ||
                                        buildSyntheticBillFromTx({
                                          tx,
                                          bank: activeBank,
                                          citizen: targetCitizen || undefined,
                                          emrPerIon,
                                        })
                                    );
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                                >
                                  <Receipt className="w-3 h-3 text-emerald-700" />
                                  <span>View Bill</span>
                                </button>
                              );
                            })()}
                            {!readOnly && activeBank && (
                              <TransactionRefundControl
                                tx={tx}
                                sourceBank={activeBank}
                                bankAccounts={bankAccounts}
                                bankCards={bankCards}
                                merchants={merchants}
                                upsertDoc={upsertDoc}
                                notify={notify}
                                actorRole={
                                  operatorSession
                                    ? 'operator'
                                    : activeBank.accountType === 'Business'
                                      ? 'business'
                                      : 'citizen'
                                }
                                isOperatorOverride={Boolean(operatorSession)}
                                actorMark={
                                  operatorSession?.officialMark ||
                                  (targetCitizenDocId ? `CZ-${targetCitizenDocId}` : 'SELF')
                                }
                              />
                            )}
                          </div>

                          {/* Inline Fraud Dispute / Refund Form */}
                          {isDisputingThis && (
                            <div className="bg-red-50/70 border border-red-200 rounded-lg p-3 space-y-2">
                              <p className="text-[11px] font-semibold text-red-950">
                                {policy.isQuickPay
                                  ? 'Quick Pay Fraud Exception Dispute'
                                  : `Credit Card Fraud Report & Refund (≥ ${CREDIT_FRAUD_REPORT_MIN_PCT}% Total Limit)`}
                              </p>
                              <p className="text-[10px] text-red-900">
                                {policy.isQuickPay
                                  ? policy.merchantFlaggedFraud
                                    ? 'This merchant is already flagged as fraudulent. Submit to request a Bank Manager refund.'
                                    : 'Quick Pay transactions are NON-REFUNDABLE by default. Provide proof of merchant fraud or non-user transaction for Bank Manager review.'
                                  : 'Credit card transactions ≥ 10% of your total credit limit are reportable as fraud and refundable upon Bank Manager review.'}
                              </p>
                              <input
                                type="text"
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                placeholder="Short reason (e.g. Unauthorized charge / Merchant scam)..."
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-red-300 rounded-md"
                              />
                              <textarea
                                rows={2}
                                value={disputeProof}
                                onChange={(e) => setDisputeProof(e.target.value)}
                                placeholder={
                                  policy.requiresFraudProof
                                    ? 'Required: Provide proof of fraud / non-user transaction (screenshots, chat log ID, witness, timestamp)...'
                                    : 'Optional: Supporting evidence or details for the Bank Manager...'
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-red-300 rounded-md"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setDisputingTxId('')}
                                  className="px-2.5 py-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSubmitFraudDispute(tx)}
                                  className="px-3 py-1 text-[11px] font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
                                >
                                  Submit Fraud Report
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* Tax Bills (Hidden for Bank-Only Branch Tellers) */}
            {(!isGovMode || hasTool('taxes')) && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-semibold text-slate-900">Tax Assessments (TX)</h3>
                </div>

                {canIssueTaxes && (
                  <form
                    onSubmit={(e) => void handleIssueTax(e)}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5"
                  >
                    <CitizenCodeInput
                      label="Taxpayer CZ ID or Username"
                      value={taxCitizenDocId}
                      onChange={(czId) => setTaxCitizenDocId(czId)}
                      requireAgentAuth={false}
                      placeholder="Type taxpayer CZ ID or exact username"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={taxCategory}
                        onChange={(e) => setTaxCategory(e.target.value as 'Land' | 'Civic' | 'Transit')}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="Land">Land Tax</option>
                        <option value="Civic">Civic Tax</option>
                        <option value="Transit">Transit Tax</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={taxAmountIon}
                        onChange={(e) => setTaxAmountIon(Number(e.target.value))}
                        className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={autoCalcLandTax}
                        disabled={!taxCitizenDocId}
                        className="px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        10% Plots
                      </button>
                      <button
                        type="submit"
                        disabled={!taxCitizenDocId}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        Issue TX
                      </button>
                    </div>
                  </form>
                )}

                <FindBar
                  value={taxFind}
                  onChange={setTaxFind}
                  placeholder="Find tax bills by TX ID, CZ ID, plot ID, category, or status..."
                  matchCount={filteredTaxes.length}
                  totalCount={visibleTaxes.length}
                  compact
                />

                <div className="space-y-3">
                  {filteredTaxes.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      {visibleTaxes.length === 0
                        ? 'No tax bills on record.'
                        : 'No tax bills match your search.'}
                    </p>
                  ) : (
                    filteredTaxes.map((t) => (
                      <div key={t.id} className="border border-slate-200 rounded-lg p-3.5">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-xs font-mono font-semibold text-slate-900">
                              {t.docId} · {t.category} Tax
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Citizen {t.citizenDocId}
                              {t.linkedPlotDocId ? ` · Plot ${t.linkedPlotDocId}` : ''} ·{' '}
                              <strong className={t.status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}>
                                {t.status}
                              </strong>
                            </p>
                          </div>
                          <DualCurrencyDisplay compact ion={t.amountIon ?? 0} emrPerIon={emrPerIon} />
                        </div>
                        {!readOnly && t.status !== 'Paid' && (
                          <div className="flex items-center gap-2 mt-3">
                            <button
                              type="button"
                              onClick={() => void handlePayTax(t, 'EMR')}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                            >
                              Pay via Bank EMR
                            </button>
                            <button
                              type="button"
                              onClick={() => void handlePayTax(t, 'MAT')}
                              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                            >
                              Pay via Mat Vault
                            </button>
                          </div>
                        )}
                        <ProvenanceStamp
                          madeByMark={t.madeByMark}
                          approvedByMark={t.approvedByMark}
                        />
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Bank PIN, UPI PIN, Card PIN & Device Auth Panel (Citizen Portal Mode) */}
      {!isGovMode && !hideSecuritySection && showSecurityPanel && holderCitizen && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-5">
          <BankSecurityPinsPanel
            citizen={holderCitizen}
            citizenBanks={citizenBanks}
            citizenCards={bankCards.filter((c) => c.citizenDocId === holderCitizen.docId)}
            compact
          />
        </div>
      )}

      {/* Masked PIN & Device Auth Verification Modal */}
      <PinPromptModal
        open={Boolean(pinPrompt)}
        title={pinPrompt?.title || 'Verify PIN'}
        subtitle={pinPrompt?.subtitle || ''}
        pinLabel={pinPrompt?.pinLabel}
        pinLengthHint={pinPrompt?.pinLengthHint}
        citizenDocId={holderCitizen?.docId}
        allowDeviceAuth={Boolean(holderCitizen?.deviceAuthEnabled)}
        onVerifyPin={async (entered) => {
          if (!pinPrompt) return { ok: false, error: 'Verification cancelled.' };
          if (!pinPrompt.expectedHash) return { ok: true };
          const ok = await verifySecret(entered, pinPrompt.expectedHash);
          return ok
            ? { ok: true }
            : { ok: false, error: `Incorrect ${pinPrompt.pinLabel}. Try again.` };
        }}
        onVerified={() => {
          const action = pinPrompt?.onConfirm;
          setPinPrompt(null);
          if (action) void action();
        }}
        onCancel={() => setPinPrompt(null)}
      />

      <BillReceiptModal
        bill={activeBillModal}
        onClose={() => setActiveBillModal(null)}
        onNotify={notify}
      />
    </div>
  );
}
