import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  EyeOff,
  Nfc,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { Citizen, FinanceRecord } from '../types/civic';
import { generateDocId, generateQuickPayCode } from '../lib/currency';
import { getCardLimits, isQuickPayNetworkEligible } from '../lib/bankLimits';
import { verifySecret } from '../lib/security';
import { isCitizenOtpMode } from '../lib/otpPin';
import { PinPromptModal } from './PinPromptModal';

interface PendingPinRequest {
  title: string;
  subtitle: string;
  pinLabel: string;
  expectedHash?: string;
  onApproved: () => Promise<void>;
}

function formatCodeGroups(code: string): string {
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (code.length === 7) return `${code.slice(0, 3)} ${code.slice(3)}`;
  return code;
}

export function QuickPayCustomerPanel({ citizen }: { citizen: Citizen }) {
  const { bankAccounts, bankCards, quickPayCodes, upsertDoc, notify } = useCivic();

  const myBanks = useMemo(
    () => bankAccounts.filter((b) => b.citizenDocId === citizen.docId),
    [bankAccounts, citizen.docId]
  );

  // Quick Pay is strictly available on active Visa and Mastercard cards only.
  const myEligibleCards = useMemo(
    () =>
      bankCards.filter(
        (c) =>
          c.citizenDocId === citizen.docId &&
          c.status === 'Active' &&
          isQuickPayNetworkEligible(c)
      ),
    [bankCards, citizen.docId]
  );

  const enabledQPayCards = useMemo(
    () => myEligibleCards.filter((c) => c.quickPayEnabled === true),
    [myEligibleCards]
  );

  const myCodes = useMemo(
    () => quickPayCodes.filter((q) => q.citizenDocId === citizen.docId),
    [quickPayCodes, citizen.docId]
  );

  const activeOneTimeCodes = useMemo(
    () =>
      myCodes
        .filter((q) => q.codeType === 'OneTime' && q.status === 'Active')
        .sort((a, b) => (b.docId || '').localeCompare(a.docId || '')),
    [myCodes]
  );

  const fixedCodeRecord = useMemo(
    () =>
      myCodes.find(
        (q) =>
          q.codeType === 'Fixed' &&
          (q.status === 'Active' || q.status === 'Paused')
      ) || null,
    [myCodes]
  );

  // Inline Q Pay Limit drafts per Visa/Mastercard card
  const [cardQPayLimitDrafts, setCardQPayLimitDrafts] = useState<Record<string, string>>({});

  // Resolve default Quick Pay card (citizen preference -> enabled first card)
  const preferredQPayCardId = useMemo(() => {
    if (
      citizen.defaultQuickPayCardId &&
      enabledQPayCards.some((c) => c.id === citizen.defaultQuickPayCardId)
    ) {
      return citizen.defaultQuickPayCardId;
    }
    return enabledQPayCards[0]?.id || '';
  }, [citizen.defaultQuickPayCardId, enabledQPayCards]);

  // One-time code form (Visa/Mastercard with Q Pay Enabled only)
  const [otCardId, setOtCardId] = useState<string>(preferredQPayCardId);
  const [otDigits, setOtDigits] = useState<6 | 7 | 8>(6);
  const [otMaxAmount, setOtMaxAmount] = useState('');

  // Fixed code form (Visa/Mastercard with Q Pay Enabled only)
  const [fixedCardId, setFixedCardId] = useState<string>(
    fixedCodeRecord?.cardId || preferredQPayCardId
  );
  useEffect(() => {
    if (preferredQPayCardId && !enabledQPayCards.some((c) => c.id === otCardId)) {
      setOtCardId(preferredQPayCardId);
    }
  }, [preferredQPayCardId, enabledQPayCards, otCardId]);
  useEffect(() => {
    if (preferredQPayCardId && !enabledQPayCards.some((c) => c.id === fixedCardId)) {
      setFixedCardId(preferredQPayCardId);
    }
  }, [preferredQPayCardId, enabledQPayCards, fixedCardId]);
  useEffect(() => {
    if (
      citizen.defaultQuickPayCardId &&
      enabledQPayCards.some((c) => c.id === citizen.defaultQuickPayCardId)
    ) {
      setOtCardId(citizen.defaultQuickPayCardId);
    }
  }, [citizen.defaultQuickPayCardId, enabledQPayCards]);
  const [fixedDigits, setFixedDigits] = useState<6 | 7 | 8>(
    fixedCodeRecord?.quickPayCode?.length === 8
      ? 8
      : fixedCodeRecord?.quickPayCode?.length === 7
        ? 7
        : 6
  );
  const [fixedMaxAmount, setFixedMaxAmount] = useState(
    fixedCodeRecord?.maxAmountEmr ? String(fixedCodeRecord.maxAmountEmr) : ''
  );
  const [revealFixed, setRevealFixed] = useState(true);

  const [busy, setBusy] = useState(false);
  const [pinRequest, setPinRequest] = useState<PendingPinRequest | null>(null);

  const handleSetDefaultQuickPayCard = async (card: FinanceRecord) => {
    if (busy) return;
    if (!isQuickPayNetworkEligible(card)) {
      notify('Only active Visa or Mastercard cards can be set as Default Quick Pay card.', 'error');
      return;
    }
    setBusy(true);
    try {
      await upsertDoc(
        'citizens',
        citizen.id,
        { defaultQuickPayCardId: card.id },
        false
      );
      setOtCardId(card.id);
      setFixedCardId(card.id);
      notify(
        `Default Quick Pay card set to ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}.`,
        'success'
      );
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('{'))) {
        notify(
          err instanceof Error ? err.message : 'Could not save default Quick Pay card.',
          'error'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const effectiveOtCard = useMemo(
    () => enabledQPayCards.find((c) => c.id === otCardId) || enabledQPayCards[0] || null,
    [enabledQPayCards, otCardId]
  );

  const effectiveFixedCard = useMemo(
    () => enabledQPayCards.find((c) => c.id === fixedCardId) || enabledQPayCards[0] || null,
    [enabledQPayCards, fixedCardId]
  );

  const fixedLinkedCard = useMemo(() => {
    if (!fixedCodeRecord?.cardId) return null;
    return bankCards.find((c) => c.id === fixedCodeRecord.cardId) || null;
  }, [fixedCodeRecord, bankCards]);

  const fixedLinkedCardReady = Boolean(
    fixedLinkedCard &&
      fixedLinkedCard.status === 'Active' &&
      isQuickPayNetworkEligible(fixedLinkedCard) &&
      fixedLinkedCard.quickPayEnabled === true
  );

  const getCardAuthDetails = (card: FinanceRecord) => {
    const linkedBank =
      myBanks.find((b) => b.id === card.bankAccountId) ||
      myBanks.find((b) => b.docId === card.bankDocId) ||
      myBanks[0] ||
      null;
    const expectedHash =
      card.cardPinSet && card.cardPinHash
        ? card.cardPinHash
        : linkedBank?.upiPinSet && linkedBank.upiPinHash
          ? linkedBank.upiPinHash
          : undefined;
    const pinLabel = card.cardPinSet && card.cardPinHash ? 'Card PIN' : 'UPI PIN';
    return { card, bank: linkedBank, expectedHash, pinLabel };
  };

  const generateUniqueCode = (digits: 6 | 7 | 8): string => {
    const activeSet = new Set(
      quickPayCodes
        .filter((q) => q.status === 'Active' || q.status === 'Paused')
        .map((q) => q.quickPayCode || '')
        .filter(Boolean)
    );
    const tiers: Array<6 | 7 | 8 | 9 | 10> = ([6, 7, 8, 9, 10] as const).filter(
      (d) => d >= digits
    );
    for (const tier of tiers) {
      const attempts = tier === digits ? 25 : 40;
      for (let i = 0; i < attempts; i += 1) {
        const candidate = generateQuickPayCode(tier);
        if (!activeSet.has(candidate)) return candidate;
      }
    }
    // Deterministic fallback strictly under quickPayCode maxLength (16 chars)
    const tsPart = String(Date.now()).slice(-10);
    for (let i = 0; i < 100; i += 1) {
      const candidate = `${tsPart}${String(i).padStart(2, '0')}`;
      if (!activeSet.has(candidate)) return candidate;
    }
    return `${String(Date.now()).slice(-12)}${Math.floor(10 + Math.random() * 90)}`;
  };

  const runWithAuth = (
    expectedHash: string | undefined,
    title: string,
    subtitle: string,
    pinLabel: string,
    action: () => Promise<void>
  ) => {
    if (expectedHash || isCitizenOtpMode(citizen)) {
      setPinRequest({ title, subtitle, pinLabel, expectedHash, onApproved: action });
    } else {
      void action();
    }
  };

  const handleCopy = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    notify(`${label} copied: ${val}`, 'success');
  };

  // Toggle Q Pay Enable/Disable & Save Q Pay Limit (max 50% of Transaction Limit) on a Visa/Mastercard
  const handleUpdateCardQuickPay = (
    card: FinanceRecord,
    nextEnabled: boolean,
    requestedLimit?: number
  ) => {
    if (busy) return;
    if (!isQuickPayNetworkEligible(card)) {
      notify('Quick Pay (Q Pay) is only available on Visa and Mastercard cards.', 'error');
      return;
    }
    const limits = getCardLimits(card);
    const rawVal =
      requestedLimit !== undefined
        ? requestedLimit
        : Number(cardQPayLimitDrafts[card.id] ?? limits.quickPayLimitEmr);
    const clampedLimit = Math.min(
      limits.maxQuickPayLimitEmr,
      Math.max(1, Number.isFinite(rawVal) && rawVal > 0 ? rawVal : limits.maxQuickPayLimitEmr)
    );

    const auth = getCardAuthDetails(card);
    const execute = async () => {
      setBusy(true);
      try {
        await upsertDoc('finance', card.id, {
          quickPayEnabled: nextEnabled,
          quickPayLimitEmr: clampedLimit,
        });
        setCardQPayLimitDrafts((prev) => ({
          ...prev,
          [card.id]: String(clampedLimit),
        }));
        notify(
          nextEnabled
            ? `Enabled Quick Pay on ${card.cardNetwork} •••• ${card.cardLast4} (Limit: ${clampedLimit.toLocaleString()} EMR)`
            : `Disabled Quick Pay on ${card.cardNetwork} •••• ${card.cardLast4}`,
          nextEnabled ? 'success' : 'info'
        );
      } catch (err) {
        if (!(err instanceof Error && err.message.startsWith('{'))) {
          notify(
            err instanceof Error ? err.message : 'Could not update Quick Pay setting.',
            'error'
          );
        }
      } finally {
        setBusy(false);
      }
    };

    runWithAuth(
      auth.expectedHash,
      nextEnabled ? 'Enable Quick Pay (Q Pay)' : 'Disable Quick Pay (Q Pay)',
      nextEnabled
        ? `Enable Quick Pay on ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4} with a limit of ${clampedLimit.toLocaleString()} EMR (max 50% of ${limits.transactionLimitEmr.toLocaleString()} EMR transaction limit).`
        : `Disable Quick Pay on ${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}. Existing codes on this card will be declined until re-enabled.`,
      auth.pinLabel,
      execute
    );
  };

  // Generate Single-Use One-Time Quick Pay Code (Visa / Mastercard Enabled Only)
  const handleGenerateOneTime = () => {
    if (busy) return;
    if (!effectiveOtCard) {
      notify('Enable Quick Pay on a Visa or Mastercard first.', 'error');
      return;
    }
    const limits = getCardLimits(effectiveOtCard);
    if (!limits.quickPayEnabled) {
      notify('Quick Pay is disabled on this card. Enable it above first.', 'error');
      return;
    }

    const parsedMax = otMaxAmount.trim() ? Number(otMaxAmount) : limits.quickPayLimitEmr;
    if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
      notify('Enter a valid tap cap greater than 0 EMR.', 'error');
      return;
    }
    if (parsedMax > limits.quickPayLimitEmr) {
      notify(
        `Cap (${parsedMax.toLocaleString()} EMR) exceeds this card's Q Pay Limit of ${limits.quickPayLimitEmr.toLocaleString()} EMR (max 50% of Transaction Limit).`,
        'error'
      );
      return;
    }

    const src = getCardAuthDetails(effectiveOtCard);
    const execute = async () => {
      setBusy(true);
      try {
        const code = generateUniqueCode(otDigits);
        const docId = generateDocId('QP', 'OT');
        await upsertDoc(
          'finance',
          `qp_${docId.toLowerCase()}`,
          {
            kind: 'quick_pay',
            docId: docId.slice(0, 40),
            citizenDocId: citizen.docId.slice(0, 40),
            bankAccountId: (src.bank?.id || '').slice(0, 128),
            bankDocId: (src.bank?.docId || '').slice(0, 40),
            cardId: effectiveOtCard.id.slice(0, 128),
            cardLast4: (effectiveOtCard.cardLast4 || '').slice(0, 8),
            cardNetwork: (effectiveOtCard.cardNetwork || '').slice(0, 24),
            quickPayCode: code,
            codeType: 'OneTime',
            maxAmountEmr: parsedMax,
            usesCount: 0,
            status: 'Active',
            madeByMark: `CZ:${citizen.username}`.slice(0, 80),
          },
          true
        );
        notify(`One-Time Quick Pay code ready: ${code}`, 'success');
      } catch (err) {
        if (!(err instanceof Error && err.message.startsWith('{'))) {
          notify(
            err instanceof Error ? err.message : 'Could not generate Quick Pay code.',
            'error'
          );
        }
      } finally {
        setBusy(false);
      }
    };

    runWithAuth(
      src.expectedHash,
      'Generate One-Time Quick Pay Code',
      `Create a single-use ${otDigits}-digit tap code on ${effectiveOtCard.cardNetwork} •••• ${effectiveOtCard.cardLast4} (cap ${parsedMax.toLocaleString()} EMR).`,
      src.pinLabel,
      execute
    );
  };

  const handleRevokeCode = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await upsertDoc('finance', id, { status: 'Revoked' });
      notify('Quick Pay code cancelled.', 'info');
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('{'))) {
        notify(err instanceof Error ? err.message : 'Could not cancel code.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  // Create or Regenerate Fixed 6-8 Digit Quick Pay Code
  const handleCreateOrRegenerateFixed = (isRegenerate: boolean) => {
    if (busy) return;
    if (!effectiveFixedCard) {
      notify('Enable Quick Pay on a Visa or Mastercard card first.', 'error');
      return;
    }
    const limits = getCardLimits(effectiveFixedCard);
    if (!limits.quickPayEnabled) {
      notify('Quick Pay is disabled on this card. Enable it above first.', 'error');
      return;
    }

    const parsedMax = fixedMaxAmount.trim()
      ? Number(fixedMaxAmount)
      : limits.quickPayLimitEmr;
    if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
      notify('Enter a valid per-tap max EMR limit greater than 0.', 'error');
      return;
    }
    if (parsedMax > limits.quickPayLimitEmr) {
      notify(
        `Per-tap cap (${parsedMax.toLocaleString()} EMR) exceeds this card's Q Pay Limit (${limits.quickPayLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    const src = getCardAuthDetails(effectiveFixedCard);
    const execute = async () => {
      setBusy(true);
      try {
        const nextCode = generateUniqueCode(fixedDigits);
        if (fixedCodeRecord) {
          await upsertDoc('finance', fixedCodeRecord.id, {
            bankAccountId: (src.bank?.id || '').slice(0, 128),
            bankDocId: (src.bank?.docId || '').slice(0, 40),
            cardId: effectiveFixedCard.id.slice(0, 128),
            cardLast4: (effectiveFixedCard.cardLast4 || '').slice(0, 8),
            cardNetwork: (effectiveFixedCard.cardNetwork || '').slice(0, 24),
            quickPayCode: nextCode,
            maxAmountEmr: parsedMax,
            status: 'Active',
          });
          notify(
            isRegenerate
              ? `Fixed Quick Pay code regenerated: ${nextCode} (old code invalidated)`
              : `Fixed Quick Pay code updated: ${nextCode}`,
            'success'
          );
        } else {
          const docId = generateDocId('QP', 'FX');
          await upsertDoc(
            'finance',
            `qp_${docId.toLowerCase()}`,
            {
              kind: 'quick_pay',
              docId: docId.slice(0, 40),
              citizenDocId: citizen.docId.slice(0, 40),
              bankAccountId: (src.bank?.id || '').slice(0, 128),
              bankDocId: (src.bank?.docId || '').slice(0, 40),
              cardId: effectiveFixedCard.id.slice(0, 128),
              cardLast4: (effectiveFixedCard.cardLast4 || '').slice(0, 8),
              cardNetwork: (effectiveFixedCard.cardNetwork || '').slice(0, 24),
              quickPayCode: nextCode,
              codeType: 'Fixed',
              maxAmountEmr: parsedMax,
              usesCount: 0,
              status: 'Active',
              madeByMark: `CZ:${citizen.username}`.slice(0, 80),
            },
            true
          );
          notify(`Fixed ${fixedDigits}-digit Quick Pay code activated: ${nextCode}`, 'success');
        }
        setRevealFixed(true);
      } catch (err) {
        if (!(err instanceof Error && err.message.startsWith('{'))) {
          notify(
            err instanceof Error ? err.message : 'Could not update Fixed Quick Pay code.',
            'error'
          );
        }
      } finally {
        setBusy(false);
      }
    };

    runWithAuth(
      src.expectedHash,
      isRegenerate ? 'Regenerate Fixed Quick Pay Code' : 'Activate Fixed Quick Pay Code',
      isRegenerate
        ? `Replace your current fixed tap code with a fresh ${fixedDigits}-digit code on ${effectiveFixedCard.cardNetwork} •••• ${effectiveFixedCard.cardLast4}.`
        : `Activate a reusable ${fixedDigits}-digit tap code on ${effectiveFixedCard.cardNetwork} •••• ${effectiveFixedCard.cardLast4} capped at ${parsedMax.toLocaleString()} EMR per tap.`,
      src.pinLabel,
      execute
    );
  };

  const handleToggleFixedPause = async () => {
    if (!fixedCodeRecord || busy) return;
    const nextStatus = fixedCodeRecord.status === 'Active' ? 'Paused' : 'Active';
    setBusy(true);
    try {
      await upsertDoc('finance', fixedCodeRecord.id, { status: nextStatus });
      notify(
        nextStatus === 'Paused'
          ? 'Fixed Quick Pay code paused — merchants cannot charge it until resumed.'
          : 'Fixed Quick Pay code resumed.',
        'info'
      );
    } catch (err) {
      if (!(err instanceof Error && err.message.startsWith('{'))) {
        notify(err instanceof Error ? err.message : 'Could not update status.', 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveFixedSettings = () => {
    if (!fixedCodeRecord || !effectiveFixedCard || busy) return;
    const limits = getCardLimits(effectiveFixedCard);
    const parsedMax = fixedMaxAmount.trim()
      ? Number(fixedMaxAmount)
      : limits.quickPayLimitEmr;
    if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
      notify('Enter a valid per-tap limit.', 'error');
      return;
    }
    if (parsedMax > limits.quickPayLimitEmr) {
      notify(
        `Per-tap cap (${parsedMax.toLocaleString()} EMR) exceeds this card's Q Pay Limit (${limits.quickPayLimitEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }

    const src = getCardAuthDetails(effectiveFixedCard);
    const execute = async () => {
      setBusy(true);
      try {
        await upsertDoc('finance', fixedCodeRecord.id, {
          bankAccountId: (src.bank?.id || '').slice(0, 128),
          bankDocId: (src.bank?.docId || '').slice(0, 40),
          cardId: effectiveFixedCard.id.slice(0, 128),
          cardLast4: (effectiveFixedCard.cardLast4 || '').slice(0, 8),
          cardNetwork: (effectiveFixedCard.cardNetwork || '').slice(0, 24),
          maxAmountEmr: parsedMax,
        });
        notify('Fixed Quick Pay card and per-tap limit updated.', 'success');
      } catch (err) {
        if (!(err instanceof Error && err.message.startsWith('{'))) {
          notify(err instanceof Error ? err.message : 'Update failed.', 'error');
        }
      } finally {
        setBusy(false);
      }
    };

    runWithAuth(
      src.expectedHash,
      'Update Quick Pay Settings',
      `Set per-tap limit to ${parsedMax.toLocaleString()} EMR on ${effectiveFixedCard.cardNetwork} •••• ${effectiveFixedCard.cardLast4}.`,
      src.pinLabel,
      execute
    );
  };

  const otCardLimits = effectiveOtCard ? getCardLimits(effectiveOtCard) : null;
  const fixedCardLimits = effectiveFixedCard ? getCardLimits(effectiveFixedCard) : null;

  return (
    <div className="space-y-5">
      {/* 1. One-Time Quick Pay Code (Generate PIN / Code at VERY TOP — no scrolling needed) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Nfc className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Generate Quick Pay Code (Single-Use Tap PIN)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Generate a single-use tap code from your default enabled Visa or Mastercard — expires after one charge
              </p>
            </div>
          </div>
        </div>

        {enabledQPayCards.length === 0 ? (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-3">
            Enable Quick Pay on at least one Visa or Mastercard in Card Controls below to generate Quick Pay codes.
          </p>
        ) : (
          <>
            <button
              type="button"
              disabled={busy || !effectiveOtCard}
              onClick={handleGenerateOneTime}
              className="w-full min-h-[46px] px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>{busy ? 'Generating...' : `Generate ${otDigits}-Digit One-Time Code`}</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Visa / Mastercard Card
                </label>
                <select
                  value={effectiveOtCard?.id || ''}
                  onChange={(e) => setOtCardId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {enabledQPayCards.map((c) => {
                    const cLim = getCardLimits(c);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.cardNetwork} {c.cardType} •••• {c.cardLast4}
                        {citizen.defaultQuickPayCardId === c.id ? ' (Default)' : ''} (Q Pay ≤{' '}
                        {cLim.quickPayLimitEmr.toLocaleString()} EMR)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Code Digits
                </label>
                <select
                  value={otDigits}
                  onChange={(e) => setOtDigits(Number(e.target.value) as 6 | 7 | 8)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value={6}>6 Digits</option>
                  <option value={7}>7 Digits</option>
                  <option value={8}>8 Digits</option>
                </select>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Max Cap (EMR)
                </label>
                <input
                  type="number"
                  min="1"
                  max={otCardLimits?.quickPayLimitEmr || undefined}
                  step="any"
                  value={otMaxAmount}
                  onChange={(e) => setOtMaxAmount(e.target.value)}
                  placeholder={
                    otCardLimits ? String(otCardLimits.quickPayLimitEmr) : 'Q Pay limit'
                  }
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-xl"
                />
                {otCardLimits && (
                  <p className="text-[10px] font-mono text-slate-500">
                    Max: {otCardLimits.quickPayLimitEmr.toLocaleString()} EMR
                  </p>
                )}
              </div>
            </div>
          </>
        )}

        {/* Active One-Time Codes */}
        {activeOneTimeCodes.length > 0 && (
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">
              Active One-Time Codes ({activeOneTimeCodes.length})
            </p>
            {activeOneTimeCodes.map((q) => {
              const linkedCard = q.cardId
                ? bankCards.find((c) => c.id === q.cardId) || null
                : null;
              const codeStillValid = Boolean(
                linkedCard &&
                  linkedCard.status === 'Active' &&
                  isQuickPayNetworkEligible(linkedCard) &&
                  linkedCard.quickPayEnabled === true
              );
              return (
                <div
                  key={q.id}
                  className={`border rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                    codeStillValid
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-amber-50/70 border-amber-200'
                  }`}
                >
                  <div className="space-y-0.5">
                    <p className="text-xl sm:text-2xl font-bold font-mono tracking-[0.12em] sm:tracking-[0.18em] text-slate-950 tabular-nums break-all">
                      {formatCodeGroups(q.quickPayCode || '')}
                    </p>
                    <p className="text-[11px] font-mono text-slate-700">
                      {q.cardId
                        ? `${q.cardNetwork} •••• ${q.cardLast4}`
                        : q.bankDocId}{' '}
                      · Max {(q.maxAmountEmr ?? 0).toLocaleString()} EMR · Single-use
                      {!codeStillValid ? ' · Inactive (Card Q Pay disabled or non-Visa/MC)' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(q.quickPayCode || '', 'Quick Pay Code')}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-200 hover:bg-emerald-100/60 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRevokeCode(q.id)}
                      className="min-h-[40px] p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                      aria-label="Cancel one-time code"
                      title="Cancel one-time code"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Fixed 6-8 Digit Quick Pay Code (Reusable & Regeneratable) */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Fixed Quick Pay Code (Reusable 6–8 Digits)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Works like contactless tap-to-pay on your enabled Visa or Mastercard — regenerate anytime in app
            </p>
          </div>
          {fixedCodeRecord && (
            <span
              className={`text-xs font-mono font-semibold ${
                fixedCodeRecord.status === 'Active' && fixedLinkedCardReady
                  ? 'text-emerald-700'
                  : 'text-amber-700'
              }`}
            >
              {fixedCodeRecord.status === 'Active' && !fixedLinkedCardReady
                ? 'Card Q Pay OFF'
                : fixedCodeRecord.status}
            </span>
          )}
        </div>

        {fixedCodeRecord && (
          <div className="bg-slate-900 text-white rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-slate-300">
                FIXED TAP CODE · {fixedCodeRecord.docId}
              </span>
              <span className="text-[11px] font-mono text-emerald-300 tabular-nums">
                Used {fixedCodeRecord.usesCount ?? 0}x
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xl sm:text-3xl font-bold font-mono tracking-[0.12em] sm:tracking-[0.22em] tabular-nums break-all">
                {revealFixed
                  ? formatCodeGroups(fixedCodeRecord.quickPayCode || '')
                  : '•'.repeat((fixedCodeRecord.quickPayCode || '').length)}
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRevealFixed((v) => !v)}
                  className="min-h-[40px] px-3 py-1.5 text-xs font-medium bg-white/10 hover:bg-white/20 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  {revealFixed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{revealFixed ? 'Hide' : 'Show'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(fixedCodeRecord.quickPayCode || '', 'Fixed Quick Pay Code')
                  }
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-mono">
              <span>
                Card:{' '}
                {fixedCodeRecord.cardId
                  ? `${fixedCodeRecord.cardNetwork} •••• ${fixedCodeRecord.cardLast4}`
                  : 'Not linked to Visa/Mastercard'}
              </span>
              <span>
                Max per tap: {(fixedCodeRecord.maxAmountEmr ?? 0).toLocaleString()} EMR
              </span>
            </div>
            {!fixedLinkedCardReady && (
              <p className="text-[11px] text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Paused at POS until linked to an active Visa or Mastercard with Q Pay enabled.
                </span>
              </p>
            )}
            {fixedCodeRecord.lastMerchantName && (
              <p className="text-[11px] text-slate-400">
                Last tapped at: {fixedCodeRecord.lastMerchantName}
              </p>
            )}
          </div>
        )}

        {/* Configure / Regenerate Controls */}
        {enabledQPayCards.length === 0 ? (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-3">
            Enable Quick Pay on a Visa or Mastercard card below to activate or update a Fixed Quick Pay code.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Linked Visa / Mastercard
                </label>
                <select
                  value={effectiveFixedCard?.id || ''}
                  onChange={(e) => setFixedCardId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                >
                  {enabledQPayCards.map((c) => {
                    const cLim = getCardLimits(c);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.cardNetwork} {c.cardType} •••• {c.cardLast4}
                        {citizen.defaultQuickPayCardId === c.id ? ' (Default)' : ''} (Q Pay ≤{' '}
                        {cLim.quickPayLimitEmr.toLocaleString()} EMR)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Digits (6–8)
                </label>
                <select
                  value={fixedDigits}
                  onChange={(e) => setFixedDigits(Number(e.target.value) as 6 | 7 | 8)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value={6}>6 Digits</option>
                  <option value={7}>7 Digits</option>
                  <option value={8}>8 Digits</option>
                </select>
              </div>

              <div className="sm:col-span-3 space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Per-Tap Cap (EMR)
                </label>
                <input
                  type="number"
                  min="1"
                  max={fixedCardLimits?.quickPayLimitEmr || undefined}
                  step="any"
                  value={fixedMaxAmount}
                  onChange={(e) => setFixedMaxAmount(e.target.value)}
                  placeholder={
                    fixedCardLimits ? String(fixedCardLimits.quickPayLimitEmr) : 'Q Pay limit'
                  }
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-xl"
                />
                {fixedCardLimits && (
                  <p className="text-[10px] font-mono text-slate-500">
                    Max: {fixedCardLimits.quickPayLimitEmr.toLocaleString()} EMR
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!fixedCodeRecord ? (
                <button
                  type="button"
                  disabled={busy || !effectiveFixedCard}
                  onClick={() => handleCreateOrRegenerateFixed(false)}
                  className="flex-1 min-h-[46px] px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Activate Fixed {fixedDigits}-Digit Code</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleCreateOrRegenerateFixed(true)}
                    className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Regenerate ({fixedDigits}-Digit)</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveFixedSettings}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer whitespace-nowrap"
                  >
                    Save Card / Cap
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleFixedPause()}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {fixedCodeRecord.status === 'Active' ? (
                      <>
                        <PauseCircle className="w-3.5 h-3.5 text-amber-600" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <PlayCircle className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Resume</span>
                      </>
                    )}
                  </button>
                </>
              )}
            </div>
          </>
        )}

        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>
            Regenerating immediately invalidates your old fixed code across all merchant POS terminals.
          </span>
        </p>
      </div>

      {/* 3. Visa & Mastercard Q Pay Controls & Default Card Selector */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Quick Pay (Q Pay) Card Controls — Visa &amp; Mastercard Only
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Q Pay is available exclusively on Visa and Mastercard Debit/Credit cards, disabled by default, and capped at 50% of each card&apos;s Transaction Limit. Star a card to make it your default Quick Pay card.
            </p>
          </div>
        </div>

        {myEligibleCards.length === 0 ? (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-slate-900">
              No Active Visa or Mastercard Found
            </p>
            <p>
              Visit your home bank branch to issue a <strong>Visa</strong> or{' '}
              <strong>Mastercard</strong> Debit or Credit card. RuPay cards support UPI Pay Later instead of Quick Pay.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {myEligibleCards.map((card) => {
              const lim = getCardLimits(card);
              const isDefaultCard = citizen.defaultQuickPayCardId === card.id;
              const draftVal =
                cardQPayLimitDrafts[card.id] !== undefined
                  ? cardQPayLimitDrafts[card.id]
                  : String(lim.quickPayLimitEmr);
              return (
                <div
                  key={card.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-bold text-slate-900">
                        {card.cardNetwork} {card.cardType} •••• {card.cardLast4}
                      </p>
                      <span
                        className={`text-[11px] font-mono font-semibold ${
                          lim.quickPayEnabled ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {lim.quickPayEnabled ? 'Q Pay Enabled' : 'Disabled (Default)'}
                      </span>
                      {isDefaultCard && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                          <Star className="w-2.5 h-2.5 fill-emerald-600 text-emerald-600" />
                          <span>Default Q Pay</span>
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                      Tx Limit: {lim.transactionLimitEmr.toLocaleString()} EMR · Max Q Pay (50%):{' '}
                      <strong>{lim.maxQuickPayLimitEmr.toLocaleString()} EMR</strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {!isDefaultCard && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSetDefaultQuickPayCard(card)}
                        className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Star className="w-3 h-3" />
                        <span>Set Default</span>
                      </button>
                    )}

                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={lim.maxQuickPayLimitEmr}
                        value={draftVal}
                        onChange={(e) =>
                          setCardQPayLimitDrafts((prev) => ({
                            ...prev,
                            [card.id]: e.target.value,
                          }))
                        }
                        aria-label="Q Pay limit in EMR"
                        className="w-24 min-h-[38px] px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                      />
                      <span className="text-[11px] font-mono text-slate-500">EMR</span>
                    </div>

                    {lim.quickPayEnabled ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleUpdateCardQuickPay(card, true)}
                          className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Save Limit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleUpdateCardQuickPay(card, false)}
                          className="min-h-[38px] px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Disable
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleUpdateCardQuickPay(card, true)}
                        className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Enable Q Pay
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <PinPromptModal
        open={Boolean(pinRequest)}
        title={pinRequest?.title || 'Authorize Quick Pay'}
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
    </div>
  );
}
