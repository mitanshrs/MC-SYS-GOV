import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  hasAnyDeviceAuthCredential,
  isAutoDeviceAuthEnabled,
  verifyDeviceAuth,
} from '../lib/deviceAuth';

interface PinPromptModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  pinLabel?: string;
  pinLengthHint?: string;
  citizenDocId?: string;
  allowDeviceAuth?: boolean;
  onVerifyPin: (pin: string) => Promise<{ ok: boolean; error?: string }>;
  onVerified: (method: 'pin' | 'device_auth') => void;
  onCancel: () => void;
}

export function PinPromptModal({
  open,
  title,
  subtitle,
  pinLabel = 'Enter Numeric PIN',
  pinLengthHint = '4–6 digits',
  citizenDocId,
  allowDeviceAuth = false,
  onVerifyPin,
  onVerified,
  onCancel,
}: PinPromptModalProps) {
  const { citizens } = useCivic();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [autoHint, setAutoHint] = useState('');
  const [busy, setBusy] = useState(false);

  const citizenPasskeys = useMemo(() => {
    if (!citizenDocId) return undefined;
    const target = citizens.find(
      (c) => c.docId.toUpperCase() === citizenDocId.trim().toUpperCase()
    );
    return target?.passkeys;
  }, [citizens, citizenDocId]);

  const canUseDeviceAuth = Boolean(
    allowDeviceAuth &&
      citizenDocId &&
      hasAnyDeviceAuthCredential(citizenDocId, citizenPasskeys)
  );

  const openRef = useRef(open);
  openRef.current = open;
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;
  const autoTriggeredRef = useRef(false);

  const runBiometric = useCallback(
    async (isAutoTrigger: boolean) => {
      if (!citizenDocId) return;
      setError('');
      setAutoHint('');
      setBusy(true);
      try {
        const res = await verifyDeviceAuth(citizenDocId, citizenPasskeys);
        if (!openRef.current) return;
        if (!res.ok) {
          if (isAutoTrigger && res.cancelled) {
            setAutoHint(
              'Device Auth prompt was dismissed. Tap "Authorize with Device Auth" to retry or enter your PIN below.'
            );
          } else {
            setError(res.error || 'Device authentication failed.');
          }
          return;
        }
        onVerifiedRef.current('device_auth');
      } finally {
        if (openRef.current) {
          setBusy(false);
        }
      }
    },
    [citizenDocId, citizenPasskeys]
  );

  useEffect(() => {
    if (!open) {
      autoTriggeredRef.current = false;
      return;
    }
    setPin('');
    setError('');
    setAutoHint('');
    setBusy(false);

    if (canUseDeviceAuth && isAutoDeviceAuthEnabled() && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void runBiometric(true);
    }
  }, [open, canUseDeviceAuth, runBiometric]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAutoHint('');
    if (!/^\d{4,6}$/.test(pin.trim())) {
      setError('Enter a valid 4 to 6 digit numeric PIN.');
      return;
    }
    setBusy(true);
    try {
      const res = await onVerifyPin(pin.trim());
      if (!res.ok) {
        setError(res.error || 'Incorrect PIN.');
        return;
      }
      onVerified('pin');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-emerald-700" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">{title}</h3>
              <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-700 cursor-pointer p-1"
            aria-label="Close verification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {canUseDeviceAuth && (
          <div className="space-y-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBiometric(false)}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-xl hover:bg-emerald-800 disabled:opacity-60 cursor-pointer transition-colors"
            >
              <Fingerprint className="w-4 h-4" />
              <span>{busy ? 'Authenticating Device...' : 'Authorize with Device Auth'}</span>
            </button>
            {autoHint && (
              <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                {autoHint}
              </p>
            )}
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-400">
              <div className="flex-1 h-px bg-slate-200" />
              <span>or enter PIN</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {pinLabel}{' '}
              <span className="font-normal text-slate-400">({pinLengthHint})</span>
            </label>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoFocus={!canUseDeviceAuth}
              required
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••"
              autoComplete="off"
              className="w-full px-3.5 py-2.5 text-center text-lg font-mono tracking-[0.5em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
            />
          </div>

          {error && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || pin.length < 4}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{busy ? 'Checking...' : 'Confirm PIN'}</span>
            </button>
          </div>
        </form>

        <p className="text-[11px] text-slate-400 flex items-center gap-1.5 pt-1 border-t border-slate-100">
          <KeyRound className="w-3 h-3 shrink-0" />
          <span>PINs are salted &amp; one-way encrypted — never shown in plaintext.</span>
        </p>
      </div>
    </div>
  );
}
