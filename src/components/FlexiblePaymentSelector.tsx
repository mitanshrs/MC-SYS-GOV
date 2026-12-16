import React, { useMemo } from 'react';
import { Landmark, Sparkles, Wallet } from 'lucide-react';
import { Citizen, FinanceRecord } from '../types/civic';
import {
  FlexibleChargeSelection,
  PaymentSourceMode,
  PRIORITY_PRESETS,
  PriorityTierChoice,
} from '../lib/flexiblePayment';
import { ionToEmr } from '../lib/currency';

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
  bankAccounts,
  allowCash = false,
  allowMatVault = false,
  requirePinInline = false,
  title = 'Payment Method',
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

  const activeBankId =
    myBanks.find((b) => b.id === selection.bankId)?.id || myBanks[0]?.id || '';

  const options: {
    mode: PaymentSourceMode;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    ...(allowCash ? [{ mode: 'cash' as const, label: 'Cash (Shop)', icon: Wallet }] : []),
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

      {/* Mode 2: Own Bank Account */}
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

      {/* Mode 3: MAT Vault */}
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
