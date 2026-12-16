import React, { useMemo } from 'react';
import { CreditCard, Landmark, Sparkles, UserCheck, Users, Wallet } from 'lucide-react';
import { Citizen, FinanceRecord } from '../types/civic';
import {
  FlexibleChargeSelection,
  PaymentSourceMode,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  resolveSponsorPayer,
} from '../lib/flexiblePayment';
import { getCardLimits } from '../lib/bankLimits';
import { ionToEmr } from '../lib/currency';

interface FlexiblePaymentSelectorProps {
  subjectCitizen: Citizen | null;
  amountEmr: number;
  amountIon?: number;
  emrPerIon?: number;
  selection: FlexibleChargeSelection;
  onChange: (next: FlexibleChargeSelection) => void;
  citizens: Citizen[];
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  allowCash?: boolean;
  allowMatVault?: boolean;
  requirePinInline?: boolean;
  title?: string;
  compact?: boolean;
}

export function FlexiblePaymentSelector({
  subjectCitizen,
  amountEmr,
  amountIon = 0,
  emrPerIon = 1,
  selection,
  onChange,
  citizens,
  bankAccounts,
  bankCards,
  allowCash = false,
  allowMatVault = false,
  requirePinInline = false,
  title = 'Who Is Paying & Payment Method',
  compact = false,
}: FlexiblePaymentSelectorProps) {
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

  const myCards = useMemo(
    () =>
      subjectCitizen
        ? bankCards.filter(
            (c) => c.citizenDocId === subjectCitizen.docId && c.status === 'Active'
          )
        : [],
    [bankCards, subjectCitizen]
  );

  const resolvedSponsor = useMemo(
    () =>
      selection.mode === 'other_payer'
        ? resolveSponsorPayer(
            selection.sponsorQuery || '',
            citizens,
            bankAccounts,
            bankCards
          )
        : { citizen: null, banks: [], cards: [] },
    [selection.mode, selection.sponsorQuery, citizens, bankAccounts, bankCards]
  );

  const activeBankId =
    myBanks.find((b) => b.id === selection.bankId)?.id || myBanks[0]?.id || '';
  const activeCard =
    myCards.find((c) => c.id === selection.cardId) || myCards[0] || null;

  const sponsorUseCard =
    selection.sponsorMethod === 'card' ||
    (!selection.sponsorMethod && Boolean(resolvedSponsor.matchedCard));
  const sponsorCard =
    resolvedSponsor.cards.find((c) => c.id === selection.cardId) ||
    resolvedSponsor.matchedCard ||
    resolvedSponsor.cards[0] ||
    null;
  const sponsorBank =
    resolvedSponsor.banks.find((b) => b.id === selection.bankId) ||
    resolvedSponsor.matchedBank ||
    resolvedSponsor.banks[0] ||
    null;

  const options: {
    mode: PaymentSourceMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    ...(allowCash ? [{ mode: 'cash' as const, label: 'Cash (Shop)', icon: Wallet }] : []),
    { mode: 'own_bank', label: 'CZ Bank', icon: Landmark },
    { mode: 'own_card', label: 'CZ Card', icon: CreditCard },
    { mode: 'other_payer', label: 'Someone Else', icon: Users },
    ...(allowMatVault ? [{ mode: 'mat_vault' as const, label: 'MAT Vault', icon: Wallet }] : []),
  ];

  // Determine whether inline verification input (PIN or EXP) is relevant
  const needsCardAuthHint =
    selection.mode === 'own_card' && activeCard
      ? Boolean(activeCard.cardPinSet || activeCard.cardExpiry)
      : false;
  const activeCardHasPin = Boolean(
    activeCard &&
      ((activeCard.cardPinSet && activeCard.cardPinHash) ||
        bankAccounts.find((b) => b.id === activeCard.bankAccountId)?.upiPinSet)
  );

  const sponsorSelectedTargetHasPin = sponsorUseCard
    ? Boolean(
        sponsorCard &&
          ((sponsorCard.cardPinSet && sponsorCard.cardPinHash) ||
            bankAccounts.find((b) => b.id === sponsorCard.bankAccountId)?.upiPinSet)
      )
    : Boolean(sponsorBank?.upiPinSet && sponsorBank?.upiPinHash);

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
          const active = selection.mode === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              onClick={() =>
                onChange({
                  ...selection,
                  mode: opt.mode,
                  enteredPin: '',
                  enteredExp: '',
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
      {selection.mode === 'cash' && (
        <p className="text-[11px] text-slate-600">
          Collected physically in cash at counter / Agent shop. Recorded under Agent settlement ledger (5% commission on approved docs).
        </p>
      )}

      {/* Mode 2: Own Bank Account */}
      {selection.mode === 'own_bank' && (
        <div className="space-y-2">
          {myBanks.length === 0 ? (
            <p className="text-xs text-red-700">
              {subjectCitizen
                ? `${subjectCitizen.username} has no active Civic Bank account. Choose "CZ Card" or "Someone Else".`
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
                  {b.docId} · {b.accountLabel || b.accountType || 'Savings'} —{' '}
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

      {/* Mode 3: Own Card (Debit or Credit - Visa / Mastercard / RuPay) */}
      {selection.mode === 'own_card' && (
        <div className="space-y-2">
          {myCards.length === 0 ? (
            <p className="text-xs text-red-700">
              {subjectCitizen
                ? `${subjectCitizen.username} has no active Debit or Credit card yet. Issue one in Civic Bank or let "Someone Else" pay.`
                : 'Select a Citizen CZ ID first.'}
            </p>
          ) : (
            <>
              <select
                value={activeCard?.id || ''}
                onChange={(e) => onChange({ ...selection, cardId: e.target.value })}
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              >
                {myCards.map((c) => {
                  const lim = getCardLimits(c);
                  const linkedBank = bankAccounts.find((b) => b.id === c.bankAccountId);
                  const avail =
                    c.cardType === 'Credit'
                      ? Math.max(0, lim.bankSpendingLimitEmr - (c.creditUsedEmr ?? 0))
                      : linkedBank?.emeraldBalance ?? 0;
                  return (
                    <option key={c.id} value={c.id}>
                      {c.cardNetwork} {c.cardType} •••• {c.cardLast4} —{' '}
                      {avail.toLocaleString()} EMR {c.cardType === 'Credit' ? 'credit avail' : 'bank bal'} (Tx max{' '}
                      {lim.transactionLimitEmr.toLocaleString()} EMR)
                    </option>
                  );
                })}
              </select>

              {needsCardAuthHint && activeCard && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeCardHasPin ? (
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
                      placeholder={`Card / UPI PIN for •••• ${activeCard.cardLast4}`}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  ) : (
                    <input
                      type="text"
                      maxLength={7}
                      value={selection.enteredExp || ''}
                      onChange={(e) => onChange({ ...selection, enteredExp: e.target.value })}
                      placeholder={`Expiry MM/YY for •••• ${activeCard.cardLast4}`}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                  <p className="text-[11px] text-slate-500 flex items-center">
                    {activeCard.cardType === 'Credit'
                      ? `${activeCard.cardNetwork} Credit · Pay Later`
                      : `${activeCard.cardNetwork} Debit · Instant Bank Debit`}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Mode 4: Someone Else Is Paying */}
      {selection.mode === 'other_payer' && (
        <div className="space-y-2.5 bg-white border border-blue-200 rounded-lg p-3">
          <p className="text-[11px] font-semibold text-blue-900 flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-blue-700" />
            <span>Another Citizen / Sponsor Pays For This Order</span>
          </p>
          <input
            type="text"
            value={selection.sponsorQuery || ''}
            onChange={(e) =>
              onChange({
                ...selection,
                sponsorQuery: e.target.value,
                bankId: undefined,
                cardId: undefined,
                enteredPin: '',
                enteredExp: '',
              })
            }
            placeholder="Enter payer CZ ID, MC username, UPI ID, or 16-digit Card Number..."
            className="w-full min-h-[40px] px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
          />

          {resolvedSponsor.citizen && (
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-800">
                  Payer Found: {resolvedSponsor.citizen.username} ({resolvedSponsor.citizen.docId})
                </span>
                <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-slate-50">
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...selection,
                        sponsorMethod: 'bank',
                        enteredPin: '',
                        enteredExp: '',
                      })
                    }
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      !sponsorUseCard ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    Their Bank ({resolvedSponsor.banks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...selection,
                        sponsorMethod: 'card',
                        enteredPin: '',
                        enteredExp: '',
                      })
                    }
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      sponsorUseCard ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    Their Card ({resolvedSponsor.cards.length})
                  </button>
                </div>
              </div>

              {!sponsorUseCard ? (
                resolvedSponsor.banks.length === 0 ? (
                  <p className="text-xs text-red-700">
                    {resolvedSponsor.citizen.username} has no active bank account.
                  </p>
                ) : (
                  <select
                    value={sponsorBank?.id || ''}
                    onChange={(e) => onChange({ ...selection, bankId: e.target.value })}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
                  >
                    {resolvedSponsor.banks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.docId} · {b.accountLabel || b.accountType} —{' '}
                        {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                      </option>
                    ))}
                  </select>
                )
              ) : resolvedSponsor.cards.length === 0 ? (
                <p className="text-xs text-red-700">
                  {resolvedSponsor.citizen.username} has no active Debit or Credit card.
                </p>
              ) : (
                <select
                  value={sponsorCard?.id || ''}
                  onChange={(e) => onChange({ ...selection, cardId: e.target.value })}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg"
                >
                  {resolvedSponsor.cards.map((c) => {
                    const lim = getCardLimits(c);
                    const bnk = bankAccounts.find((b) => b.id === c.bankAccountId);
                    const avail =
                      c.cardType === 'Credit'
                        ? Math.max(0, lim.bankSpendingLimitEmr - (c.creditUsedEmr ?? 0))
                        : bnk?.emeraldBalance ?? 0;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.cardNetwork} {c.cardType} •••• {c.cardLast4} —{' '}
                        {avail.toLocaleString()} EMR avail
                      </option>
                    );
                  })}
                </select>
              )}

              {/* Sponsor Authorization Input */}
              {sponsorSelectedTargetHasPin ? (
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={selection.enteredPin || ''}
                  onChange={(e) =>
                    onChange({ ...selection, enteredPin: e.target.value.replace(/\D/g, '') })
                  }
                  placeholder={`Enter ${resolvedSponsor.citizen.username}'s ${sponsorUseCard ? 'Card' : 'UPI'} PIN to authorize`}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                />
              ) : sponsorUseCard && sponsorCard?.cardExpiry ? (
                <input
                  type="text"
                  maxLength={7}
                  value={selection.enteredExp || ''}
                  onChange={(e) => onChange({ ...selection, enteredExp: e.target.value })}
                  placeholder={`Enter Card Expiry (MM/YY) for ${resolvedSponsor.citizen.username}'s •••• ${sponsorCard.cardLast4}`}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                />
              ) : (
                <p className="text-[11px] text-slate-500">
                  No PIN configured on {resolvedSponsor.citizen.username}&apos;s selected account — payment executes directly upon confirmation.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mode 5: MAT Vault */}
      {selection.mode === 'mat_vault' && (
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
                  {b.docId} MAT Vault — {(b.matVaultIon ?? 0).toLocaleString()} ION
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
