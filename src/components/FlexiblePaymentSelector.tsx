import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Hash,
  Landmark,
  Lock,
  Nfc,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { Citizen, FinanceRecord } from '../types/civic';
import {
  FlexibleChargeSelection,
  PaymentSourceMode,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  resolveCitizenDefaultBank,
  resolveCitizenDefaultPayMethod,
} from '../lib/flexiblePayment';
import {
  generateAvailablePaymentNumber,
  generateDocId,
  ionToEmr,
} from '../lib/currency';
import { getCardLimits, isQuickPayNetworkEligible } from '../lib/bankLimits';
import {
  CARD_PAYMENT_TAX_PCT,
  CARD_PIN_REQUIRED_THRESHOLD_PCT,
  calculateCardPaymentTax,
  getCardVerificationRequirement,
} from '../lib/bankEconomics';
import { DynamicUpiQrCard, formatPaymentNumberDisplay } from './DynamicUpiQrCard';

interface FlexiblePaymentSelectorProps {
  subjectCitizen: Citizen | null;
  amountEmr: number;
  amountIon?: number;
  emrPerIon?: number;
  selection: FlexibleChargeSelection;
  onChange: (next: FlexibleChargeSelection) => void;
  bankAccounts: FinanceRecord[];
  allowCash?: boolean;
  allowMatVault?: boolean;
  allowAgentPos?: boolean;
  requirePinInline?: boolean;
  orderLabel?: string;
  title?: string;
  compact?: boolean;
}

function normalizeDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function FlexiblePaymentSelector({
  subjectCitizen,
  amountEmr,
  amountIon = 0,
  emrPerIon = 1,
  selection,
  onChange,
  bankAccounts,
  allowCash = false,
  allowMatVault = false,
  allowAgentPos = false,
  requirePinInline = false,
  orderLabel,
  title = 'Payment Method',
  compact = false,
}: FlexiblePaymentSelectorProps) {
  const {
    citizens,
    bankCards,
    quickPayCodes,
    paymentRequests,
    shops,
    operatorSession,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const [pnTargetInput, setPnTargetInput] = useState('');
  const [pnBusy, setPnBusy] = useState(false);

  const myBanks = useMemo(
    () =>
      subjectCitizen
        ? bankAccounts.filter(
            (b) =>
              b.citizenDocId === subjectCitizen.docId &&
              (b.status || 'Active') === 'Active'
          )
        : [],
    [bankAccounts, subjectCitizen]
  );

  const defaultBankObj = useMemo(
    () => resolveCitizenDefaultBank(myBanks, subjectCitizen),
    [myBanks, subjectCitizen]
  );

  const activeBankId =
    myBanks.find((b) => b.id === selection.bankId)?.id || defaultBankObj?.id || '';

  // Auto-apply citizen's preferred payment method once per citizen/pref change
  // while preserving explicit page defaults (such as Agent checkout defaulting to Cash).
  const appliedPrefKeyRef = useRef<string>('');
  useEffect(() => {
    const czKey = `${subjectCitizen?.docId || ''}|${subjectCitizen?.defaultPayMethod || ''}`;
    if (!subjectCitizen?.defaultPayMethod || appliedPrefKeyRef.current === czKey) {
      return;
    }
    appliedPrefKeyRef.current = czKey;
    if (allowCash && selection.mode === 'cash') {
      return;
    }
    const nextMode = resolveCitizenDefaultPayMethod(subjectCitizen, {
      allowCash,
      allowMatVault,
      allowAgentPos,
      fallback: selection.mode,
    });
    if (nextMode !== selection.mode) {
      onChange({
        ...selection,
        mode: nextMode,
        enteredPin: '',
        cardPin: '',
      });
    }
  }, [
    subjectCitizen,
    allowCash,
    allowMatVault,
    allowAgentPos,
    selection,
    onChange,
  ]);

  const activeShop = useMemo(() => {
    if (!operatorSession?.shopId) return undefined;
    return shops.find((s) => s.id === operatorSession.shopId);
  }, [operatorSession?.shopId, shops]);

  const agentUpiHandle = useMemo(() => {
    if (!activeShop) return 'treasury@gov.checkout';
    const slug = (activeShop.code || activeShop.docId)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    return `gov@${slug || 'agent'}.treasury`;
  }, [activeShop]);

  // Live Quick Pay Lookup
  const matchedQuickPay = useMemo(() => {
    const clean = normalizeDigits(selection.quickPayCode);
    if (clean.length < 6) return null;
    const qp = quickPayCodes.find((q) => q.quickPayCode === clean);
    if (!qp) return null;
    const customer = citizens.find((c) => c.docId === qp.citizenDocId) || null;
    const card = qp.cardId ? bankCards.find((c) => c.id === qp.cardId) || null : null;
    const bank =
      bankAccounts.find((b) => b.id === qp.bankAccountId) ||
      (card ? bankAccounts.find((b) => b.id === card.bankAccountId) : null) ||
      null;
    const cardLimits = card ? getCardLimits(card) : null;
    const cardEligible = Boolean(
      card && card.status === 'Active' && isQuickPayNetworkEligible(card)
    );
    const qPayEnabled = Boolean(cardEligible && cardLimits?.quickPayEnabled);
    const effectiveQPayCapEmr = cardLimits
      ? qp.maxAmountEmr && qp.maxAmountEmr > 0
        ? Math.min(qp.maxAmountEmr, cardLimits.quickPayLimitEmr)
        : cardLimits.quickPayLimitEmr
      : 0;
    return {
      record: qp,
      customer,
      card,
      bank,
      cardLimits,
      cardEligible,
      qPayEnabled,
      effectiveQPayCapEmr,
    };
  }, [selection.quickPayCode, quickPayCodes, citizens, bankCards, bankAccounts]);

  const qpTaxPreview = useMemo(
    () =>
      calculateCardPaymentTax(
        amountEmr,
        matchedQuickPay?.card?.cardNetwork,
        Boolean(selection.chargeCardPaymentTax)
      ),
    [amountEmr, matchedQuickPay?.card?.cardNetwork, selection.chargeCardPaymentTax]
  );

  // Live Card Lookup
  const matchedCard = useMemo(() => {
    const digits = normalizeDigits(selection.cardNumber);
    if (digits.length < 12) return null;
    const card = bankCards.find((c) => normalizeDigits(c.cardNumber) === digits);
    if (!card) return null;
    const customer = citizens.find((c) => c.docId === card.citizenDocId) || null;
    const linkedBank =
      bankAccounts.find((b) => b.id === card.bankAccountId) ||
      bankAccounts.find((b) => b.docId === card.bankDocId) ||
      null;
    const cardLimits = getCardLimits(card);
    const remainingLimitEmr =
      card.cardType === 'Credit'
        ? Math.max(0, cardLimits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0))
        : Math.min(Math.max(0, linkedBank?.emeraldBalance ?? 0), cardLimits.transactionLimitEmr);
    const expMatches =
      (selection.cardExp || '').trim().length >= 4 &&
      (card.cardExpiry || '').trim().toLowerCase() ===
        (selection.cardExp || '').trim().toLowerCase();
    return {
      card,
      customer,
      linkedBank,
      cardLimits,
      remainingLimitEmr,
      expMatches,
    };
  }, [selection.cardNumber, selection.cardExp, bankCards, citizens, bankAccounts]);

  const cardTaxPreview = useMemo(
    () =>
      calculateCardPaymentTax(
        amountEmr,
        matchedCard?.card.cardNetwork,
        Boolean(selection.chargeCardPaymentTax)
      ),
    [amountEmr, matchedCard?.card.cardNetwork, selection.chargeCardPaymentTax]
  );

  const cardAuthCheck = useMemo(() => {
    if (!matchedCard) return null;
    return getCardVerificationRequirement(matchedCard.card, cardTaxPreview.customerTotalEmr);
  }, [matchedCard, cardTaxPreview.customerTotalEmr]);

  // Live Payment Number Lookup
  const matchedPaymentRequest = useMemo(() => {
    const raw = (selection.paymentRequestDocId || '').trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    const digits = normalizeDigits(raw);
    return (
      paymentRequests.find(
        (r) =>
          r.id === raw ||
          r.docId.toLowerCase() === lower ||
          (digits.length >= 6 && normalizeDigits(r.paymentNumber) === digits)
      ) || null
    );
  }, [selection.paymentRequestDocId, paymentRequests]);

  // Resolve target customer UPI for Payment Number push alert
  const resolvedPnTarget = useMemo(() => {
    const raw = pnTargetInput.trim().toLowerCase();
    if (!raw) {
      if (subjectCitizen) {
        const defaultBank =
          myBanks.find((b) => b.isDefaultUsernameReceive) || myBanks[0] || null;
        if (defaultBank) {
          return {
            citizen: subjectCitizen,
            bank: defaultBank,
            upiId: defaultBank.upiIds?.[0] || `${subjectCitizen.username.toLowerCase()}@civicpay`,
          };
        }
      }
      return null;
    }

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
      const czBank =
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
        bank: czBank,
        upiId: czBank?.upiIds?.[0] || `${cz.username.toLowerCase()}@civicpay`,
      };
    }

    return null;
  }, [pnTargetInput, subjectCitizen, myBanks, bankAccounts, citizens]);

  const handleGenerateCheckoutPn = async () => {
    if (pnBusy) return;
    const amt = Number(Number(amountEmr).toFixed(2));
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Order amount must be greater than 0 EMR to generate a Payment Number.', 'error');
      return;
    }

    const paymentNumber = generateAvailablePaymentNumber(
      paymentRequests.map((p) => p.paymentNumber || '')
    );
    const docId = `PN-${paymentNumber}`;
    const recordId = `pn_${paymentNumber}_${Date.now()}`;
    const actorMark = operatorSession?.officialMark || activeShop?.officialMark || 'GOV-POS';
    const noteClean = orderLabel
      ? `${orderLabel}${subjectCitizen ? ` · ${subjectCitizen.username}` : ''}`
      : `Gov Checkout (${subjectCitizen?.username || 'Citizen'})`;
    const payeeName = activeShop
      ? `Government Treasury (${activeShop.name})`
      : 'Government Treasury (Counter)';

    const targetUpiId = resolvedPnTarget?.upiId || pnTargetInput.trim() || undefined;
    const targetCzDocId = resolvedPnTarget?.citizen?.docId;

    setPnBusy(true);
    try {
      await upsertDoc(
        'finance',
        recordId,
        {
          kind: 'payment_request',
          docId: docId.slice(0, 40),
          paymentNumber,
          citizenDocId: (
            activeShop?.ownerCitizenDocId ||
            subjectCitizen?.docId ||
            operatorSession?.linkedCitizenDocId ||
            'GOV-DESK'
          ).slice(0, 40),
          bankDocId: 'GOV-TREASURY',
          branchCode: 'GOV-CHECKOUT',
          ...(activeShop
            ? {
                merchantId: activeShop.id.slice(0, 128),
                merchantDocId: activeShop.docId.slice(0, 40),
                merchantName: `${activeShop.name} (Gov Agent)`.slice(0, 100),
              }
            : {
                merchantDocId: 'GOV-DESK',
                merchantName: 'Government Checkout',
              }),
          payeeName: payeeName.slice(0, 100),
          payeeUpiId: agentUpiHandle.slice(0, 80),
          amountEmr: amt,
          paymentNote: noteClean.slice(0, 200),
          ...(targetUpiId ? { requestedFromUpiId: targetUpiId.slice(0, 80) } : {}),
          ...(targetCzDocId ? { requestedFromCitizenDocId: targetCzDocId.slice(0, 40) } : {}),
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
              title: `Checkout Payment Request ${formatPaymentNumberDisplay(paymentNumber)} (${amt.toLocaleString()} EMR)`.slice(0, 120),
              message: `${payeeName} requested ${amt.toLocaleString()} EMR for "${noteClean}". Pay with Payment # ${paymentNumber} in Civic Bank Pay.`.slice(0, 320),
              amountEmr: amt,
              read: false,
              status: 'Active',
              madeByMark: actorMark.slice(0, 80),
            },
            true
          );
        } catch {
          // Non-fatal alert error
        }
      }

      onChange({
        ...selection,
        mode: 'payment_number',
        paymentRequestDocId: paymentNumber,
      });
      notify(
        `Generated Gov Payment # ${formatPaymentNumberDisplay(paymentNumber)} (${amt.toLocaleString()} EMR). Ask customer to pay before submitting.`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Could not create Checkout Payment Number.',
        'error'
      );
    } finally {
      setPnBusy(false);
    }
  };

  const handleCancelCheckoutPn = async (req: FinanceRecord) => {
    if (pnBusy || req.status !== 'Pending') return;
    setPnBusy(true);
    try {
      await removeDoc('finance', req.id);
      onChange({ ...selection, paymentRequestDocId: '' });
      notify(`Cancelled and freed Payment # ${formatPaymentNumberDisplay(req.paymentNumber || req.docId)}.`, 'info');
    } finally {
      setPnBusy(false);
    }
  };

  const options: {
    mode: PaymentSourceMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    ...(allowCash ? [{ mode: 'cash' as const, label: 'Cash (Shop)', icon: Wallet }] : []),
    ...(allowAgentPos
      ? [
          { mode: 'quick_pay' as const, label: 'Quick Pay', icon: Nfc },
          { mode: 'charge_card' as const, label: 'Charge Card', icon: CreditCard },
          { mode: 'payment_number' as const, label: 'Pay #', icon: Hash },
        ]
      : []),
    { mode: 'own_bank', label: 'Bank Account', icon: Landmark },
    ...(allowMatVault ? [{ mode: 'mat_vault' as const, label: 'MAT Vault', icon: Wallet }] : []),
  ];

  const effectiveMode: PaymentSourceMode = options.some((o) => o.mode === selection.mode)
    ? selection.mode
    : options[0].mode;

  return (
    <div
      className={`bg-slate-50 border border-slate-200 rounded-xl ${
        compact ? 'p-3.5' : 'p-4'
      } space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-900">{title}</span>
        {amountEmr > 0 && (
          <span className="text-xs font-mono font-bold text-slate-700 tabular-nums">
            {amountEmr.toLocaleString()} EMR
            {amountIon > 0 && emrPerIon > 0 ? ` (${amountIon} ION)` : ''}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {options.map((opt) => {
          const Icon = opt.icon;
          const active = effectiveMode === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              onClick={() =>
                onChange({
                  ...selection,
                  mode: opt.mode,
                  enteredPin: '',
                  cardPin: '',
                })
              }
              className={`min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      {/* Mode 1: Cash */}
      {effectiveMode === 'cash' && (
        <p className="text-[11px] text-slate-600">
          Collected physically in cash at counter / Agent shop. Recorded under Agent settlement ledger (5% commission on approved docs).
        </p>
      )}

      {/* Mode 2: Quick Pay (POS Tap Code -> Gov Treasury) */}
      {effectiveMode === 'quick_pay' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Nfc className="w-4 h-4 text-emerald-700" />
              <span>Quick Pay Tap Code (Visa / Mastercard → Government Treasury)</span>
            </p>
            <span className="text-[11px] text-slate-500 font-medium">
              Non-refundable · 5% Agent Commission
            </span>
          </div>

          <input
            type="text"
            inputMode="numeric"
            maxLength={8}
            value={selection.quickPayCode || ''}
            onChange={(e) =>
              onChange({
                ...selection,
                quickPayCode: e.target.value.replace(/\D/g, ''),
              })
            }
            placeholder="Enter customer 6–8 digit Quick Pay code..."
            className="w-full min-h-[40px] px-3 py-2 text-sm font-mono tracking-wider bg-white border border-slate-300 rounded-lg"
          />

          {normalizeDigits(selection.quickPayCode).length >= 6 && (
            <div
              className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                matchedQuickPay &&
                matchedQuickPay.record.status === 'Active' &&
                matchedQuickPay.qPayEnabled
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              {!matchedQuickPay ? (
                <p>No Quick Pay code matched. Verify digits with customer.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {matchedQuickPay.customer?.username || matchedQuickPay.record.citizenDocId} ·{' '}
                      {matchedQuickPay.record.codeType}
                    </span>
                    <span className="font-mono text-[11px]">
                      Status: <strong>{matchedQuickPay.record.status}</strong>
                    </span>
                  </div>
                  {matchedQuickPay.card ? (
                    <p className="font-mono text-[11px]">
                      {matchedQuickPay.card.cardNetwork} {matchedQuickPay.card.cardType} ••••{' '}
                      {matchedQuickPay.card.cardLast4} ·{' '}
                      {!matchedQuickPay.cardEligible
                        ? 'Not Visa/Mastercard'
                        : !matchedQuickPay.qPayEnabled
                          ? 'Q Pay DISABLED on card'
                          : `Q Pay Cap: ${matchedQuickPay.effectiveQPayCapEmr.toLocaleString()} EMR`}
                    </p>
                  ) : (
                    <p className="text-red-700">Linked card record not found.</p>
                  )}
                  {matchedQuickPay.card && !qpTaxPreview.isFreeNetwork && amountEmr > 0 && (
                    <p className="text-[11px] font-mono">
                      Network Fee ({qpTaxPreview.taxRatePct}% {matchedQuickPay.card.cardNetwork}):{' '}
                      {qpTaxPreview.cardTaxEmr} EMR ({qpTaxPreview.paidBy}) · Customer pays{' '}
                      <strong>{qpTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong>
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(selection.chargeCardPaymentTax)}
              onChange={(e) =>
                onChange({ ...selection, chargeCardPaymentTax: e.target.checked })
              }
              className="rounded border-slate-300"
            />
            <span>
              Charge Visa ({CARD_PAYMENT_TAX_PCT.Visa}%) / Mastercard ({CARD_PAYMENT_TAX_PCT.Mastercard}%) card processing fee to customer (RuPay is 0% free)
            </span>
          </label>
        </div>
      )}

      {/* Mode 3: Charge Card POS (Card Number + EXP + Card PIN -> Gov Treasury) */}
      {effectiveMode === 'charge_card' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-blue-700" />
              <span>Charge Debit / Credit Card POS → Government Treasury</span>
            </p>
            <span className="text-[11px] text-slate-500 font-medium">
              Tiered EXP &amp; ≥{CARD_PIN_REQUIRED_THRESHOLD_PCT}% PIN check
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                16-Digit Card Number
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={selection.cardNumber || ''}
                onChange={(e) =>
                  onChange({ ...selection, cardNumber: e.target.value })
                }
                placeholder="4532 •••• •••• ••••"
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Expiry (MM/YY)
              </label>
              <input
                type="text"
                maxLength={7}
                value={selection.cardExp || ''}
                onChange={(e) =>
                  onChange({ ...selection, cardExp: e.target.value })
                }
                placeholder="MM/YY"
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {matchedCard && (
            <div className="p-3 rounded-lg border bg-slate-50 border-slate-200 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  {matchedCard.customer?.username || matchedCard.card.citizenDocId} ·{' '}
                  {matchedCard.card.cardNetwork} {matchedCard.card.cardType} ••••{' '}
                  {matchedCard.card.cardLast4}
                </span>
                <span className="font-mono text-[11px] text-slate-700">
                  Avail: <strong>{matchedCard.remainingLimitEmr.toLocaleString()} EMR</strong> · Tx Max{' '}
                  {matchedCard.cardLimits.transactionLimitEmr.toLocaleString()}
                </span>
              </div>

              {cardAuthCheck && amountEmr > 0 && (
                <p className="text-[11px] font-mono text-slate-700">
                  Verification Tier ({cardAuthCheck.pctOfLimit}% of limit):{' '}
                  <strong>
                    {cardAuthCheck.requiresPin
                      ? `Card # + EXP + Card PIN (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}%)`
                      : cardAuthCheck.requiresExp
                        ? `Card # + EXP (≥ ${cardAuthCheck.expThresholdPct}%)`
                        : `Card Number Only (< ${cardAuthCheck.expThresholdPct}%)`}
                  </strong>
                  {cardAuthCheck.requiresExp && (
                    <span
                      className={`ml-2 font-semibold ${
                        matchedCard.expMatches ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {matchedCard.expMatches ? '· EXP Matched' : '· Enter EXP'}
                    </span>
                  )}
                </p>
              )}

              {!cardTaxPreview.isFreeNetwork && amountEmr > 0 ? (
                <p className="text-[11px] font-mono text-slate-600">
                  Processing Fee ({cardTaxPreview.taxRatePct}% {matchedCard.card.cardNetwork}):{' '}
                  {cardTaxPreview.cardTaxEmr} EMR ({cardTaxPreview.paidBy}) · Customer pays{' '}
                  <strong>{cardTaxPreview.customerTotalEmr.toLocaleString()} EMR</strong>
                </p>
              ) : (
                matchedCard.card.cardNetwork === 'RuPay' && (
                  <p className="text-[11px] font-medium text-emerald-700">
                    RuPay Domestic Network — 0% Card Processing Fee
                  </p>
                )
              )}
            </div>
          )}

          {requirePinInline && matchedCard && cardAuthCheck?.requiresPin && (
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={selection.cardPin || ''}
                onChange={(e) =>
                  onChange({
                    ...selection,
                    cardPin: e.target.value.replace(/\D/g, ''),
                  })
                }
                placeholder={`Customer 4–6 digit Card PIN required (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% limit)`}
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-amber-50 border border-amber-300 rounded-lg"
              />
            </div>
          )}

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(selection.chargeCardPaymentTax)}
              onChange={(e) =>
                onChange({ ...selection, chargeCardPaymentTax: e.target.checked })
              }
              className="rounded border-slate-300"
            />
            <span>
              Pass Visa ({CARD_PAYMENT_TAX_PCT.Visa}%) / Mastercard ({CARD_PAYMENT_TAX_PCT.Mastercard}%) card fee onto customer
            </span>
          </label>
        </div>
      )}

      {/* Mode 4: Payment Number (-> Gov Treasury) */}
      {effectiveMode === 'payment_number' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
              <Hash className="w-4 h-4 text-emerald-700" />
              <span>Checkout Payment Number (→ Government Treasury)</span>
            </p>
            <span className="text-[11px] font-mono text-emerald-700">
              {agentUpiHandle}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Send Request to Payer UPI / CZ / Username (Optional)
              </label>
              <input
                type="text"
                value={pnTargetInput}
                onChange={(e) => setPnTargetInput(e.target.value)}
                placeholder={
                  subjectCitizen
                    ? `Defaults to ${subjectCitizen.username}'s bank UPI`
                    : 'e.g. alex@civicpay or CZ-MC02-1001'
                }
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Or Enter Existing Payment # (8 digits / PN-...)
              </label>
              <input
                type="text"
                value={selection.paymentRequestDocId || ''}
                onChange={(e) =>
                  onChange({ ...selection, paymentRequestDocId: e.target.value })
                }
                placeholder="e.g. 48291034"
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pnBusy || amountEmr <= 0}
              onClick={() => void handleGenerateCheckoutPn()}
              className="min-h-[38px] px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              <Hash className="w-3.5 h-3.5" />
              <span>
                {pnBusy
                  ? 'Creating...'
                  : `Generate Payment # (${amountEmr.toLocaleString()} EMR)`}
              </span>
            </button>
            {matchedPaymentRequest?.status === 'Paid' && (
              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                <CheckCircle2 className="w-4 h-4" />
                <span>Paid! Ready to submit order.</span>
              </span>
            )}
          </div>

          {matchedPaymentRequest && (
            <DynamicUpiQrCard
              compact
              request={matchedPaymentRequest}
              onCopy={(val, lbl) => {
                navigator.clipboard?.writeText(val);
                notify(`${lbl} copied: ${val}`, 'success');
              }}
              onCancel={
                matchedPaymentRequest.status === 'Pending'
                  ? () => void handleCancelCheckoutPn(matchedPaymentRequest)
                  : undefined
              }
            />
          )}
        </div>
      )}

      {/* Mode 5: Own Bank Account */}
      {effectiveMode === 'own_bank' && (
        <div className="space-y-2">
          {myBanks.length === 0 ? (
            <p className="text-xs text-red-700">
              {subjectCitizen
                ? `${subjectCitizen.username} has no active Civic Bank account yet.`
                : 'Select a Citizen CZ ID first.'}
            </p>
          ) : (
            <select
              value={activeBankId}
              onChange={(e) => onChange({ ...selection, bankId: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {myBanks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.docId} · {b.accountLabel || b.accountType || 'Savings'}
                  {subjectCitizen?.defaultBankAccountId === b.id ? ' (Default)' : ''} —{' '}
                  {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                </option>
              ))}
            </select>
          )}
          {requirePinInline &&
            (() => {
              const selectedBankObj = myBanks.find((b) => b.id === activeBankId) || myBanks[0];
              if (!selectedBankObj?.upiPinSet) return null;
              return (
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={selection.enteredPin || ''}
                  onChange={(e) =>
                    onChange({
                      ...selection,
                      enteredPin: e.target.value.replace(/\D/g, ''),
                    })
                  }
                  placeholder={`UPI PIN for ${selectedBankObj.docId} to authorize`}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              );
            })()}
        </div>
      )}

      {/* Mode 6: MAT Vault */}
      {effectiveMode === 'mat_vault' && (
        <div className="space-y-2">
          {myBanks.length === 0 ? (
            <p className="text-xs text-slate-600">
              Settled in physical MAT materials at counter.
            </p>
          ) : (
            <select
              value={activeBankId}
              onChange={(e) => onChange({ ...selection, bankId: e.target.value })}
              className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {myBanks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.docId} MAT Vault
                  {subjectCitizen?.defaultBankAccountId === b.id ? ' (Default)' : ''} —{' '}
                  {(b.matVaultIon ?? 0).toLocaleString()} ION
                </option>
              ))}
            </select>
          )}
          {requirePinInline &&
            (() => {
              const selectedBankObj = myBanks.find((b) => b.id === activeBankId) || myBanks[0];
              if (!selectedBankObj?.upiPinSet) return null;
              return (
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={selection.enteredPin || ''}
                  onChange={(e) =>
                    onChange({
                      ...selection,
                      enteredPin: e.target.value.replace(/\D/g, ''),
                    })
                  }
                  placeholder={`UPI PIN for ${selectedBankObj.docId} MAT Vault`}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              );
            })()}
        </div>
      )}
    </div>
  );
}

interface PriorityTierPickerProps {
  tier: PriorityTierChoice;
  customIon: string;
  emrPerIon: number;
  onChangeTier: (tier: PriorityTierChoice) => void;
  onChangeCustomIon: (val: string) => void;
}

export function PriorityTierPicker({
  tier,
  customIon,
  emrPerIon,
  onChangeTier,
  onChangeCustomIon,
}: PriorityTierPickerProps) {
  const effectiveFeeIon =
    tier === 'Custom'
      ? Math.max(10, Math.round(Number(customIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === tier)?.feeIon ?? 0;

  return (
    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-amber-700" />
          <span>Priority Approval Queue Placement (Optional)</span>
        </span>
        <span className="text-xs font-mono font-bold text-amber-900 tabular-nums">
          {effectiveFeeIon > 0
            ? `+${effectiveFeeIon} ION (${ionToEmr(effectiveFeeIon, emrPerIon).toLocaleString()} EMR) Extra`
            : 'Standard (+0 ION)'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {PRIORITY_PRESETS.map((p) => {
          const active = tier === p.tier;
          return (
            <button
              key={p.tier}
              type="button"
              onClick={() => onChangeTier(p.tier)}
              className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                active
                  ? 'bg-amber-700 border-amber-700 text-white'
                  : 'bg-white border-amber-200/80 text-slate-800 hover:bg-amber-100/50'
              }`}
            >
              <p className="text-xs font-bold">{p.label}</p>
              <p
                className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                  active ? 'text-amber-100' : 'text-amber-800'
                }`}
              >
                {p.tier === 'Custom'
                  ? '10+ ION bid'
                  : p.feeIon === 0
                    ? '+0 ION'
                    : `+${p.feeIon} ION (${ionToEmr(p.feeIon, emrPerIon)} EMR)`}
              </p>
            </button>
          );
        })}
      </div>

      {tier === 'Custom' && (
        <div className="flex items-center gap-2 pt-1">
          <input
            type="number"
            min={10}
            step={5}
            value={customIon}
            onChange={(e) => onChangeCustomIon(e.target.value)}
            placeholder="100"
            className="w-36 min-h-[38px] px-3 py-1.5 text-xs font-mono font-bold bg-white border border-amber-300 rounded-lg"
          />
          <span className="text-xs text-amber-900">
            ION extra ({ionToEmr(effectiveFeeIon, emrPerIon).toLocaleString()} EMR) — higher fee always ranks higher on Gov Queue!
          </span>
        </div>
      )}

      <p className="text-[11px] text-amber-900/80">
        Paid priority docs stay pinned at the top of the Government Approval Queue above standard submissions (ranked highest extra fee first).
      </p>
    </div>
  );
}
