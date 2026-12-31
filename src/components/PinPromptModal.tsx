import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Clock,
  Fingerprint,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  hasAnyDeviceAuthCredential,
  isAutoDeviceAuthEnabled,
  verifyDeviceAuth,
} from '../lib/deviceAuth';
import {
  getCitizenOtpDigits,
  getOtpLockStatus,
  isCitizenOtpMode,
  issueOrReuseOtpChallenge,
  verifyAndConsumeOtpPin,
} from '../lib/otpPin';

interface PinPromptModalProps {
  open: boolean;
  title: string;
  subtitle: string;
  pinLabel?: string;
  pinLengthHint?: string;
  citizenDocId?: string;
  allowDeviceAuth?: boolean;
  authActionLabel?: string;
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
  authActionLabel,
  onVerifyPin,
  onVerified,
  onCancel,
}: PinPromptModalProps) {
  const { citizens, upsertDoc } = useCivic();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [autoHint, setAutoHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpSentNotice, setOtpSentNotice] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const targetCitizen = useMemo(() => {
    if (!citizenDocId) return undefined;
    return citizens.find(
      (c) => c.docId.toUpperCase() === citizenDocId.trim().toUpperCase()
    );
  }, [citizens, citizenDocId]);

  const citizenPasskeys = targetCitizen?.passkeys;
  const isOtpMode = isCitizenOtpMode(targetCitizen);
  const otpDigits = getCitizenOtpDigits(targetCitizen);
  const otpLock = useMemo(
    () => getOtpLockStatus(targetCitizen, nowMs),
    [targetCitizen, nowMs]
  );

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
  const otpIssuedRef = useRef(false);

  const sendOtpChallenge = useCallback(
    async (forceNotify: boolean) => {
      if (!targetCitizen || !isOtpMode) return;
      setOtpSending(true);
      setError('');
      try {
        const label = (authActionLabel || title || 'transaction').slice(0, 80);
        const res = await issueOrReuseOtpChallenge({
          citizen: targetCitizen,
          actionLabel: label,
          upsertDoc,
          forceNotify,
        });
        if (!openRef.current) return;
        setOtpSentNotice(
          res.reused
            ? `Locked ${res.digits}-digit One-Time PIN active — re-sent via push notification.`
            : `${res.digits}-digit One-Time PIN sent via push notification & locked for 2 minutes.`
        );
      } catch {
        if (openRef.current) {
          setError('Could not send One-Time PIN alert. Check connection and tap Resend.');
        }
      } finally {
        if (openRef.current) setOtpSending(false);
      }
    },
    [targetCitizen, isOtpMode, authActionLabel, title, upsertDoc]
  );

  // Live 1s countdown when modal is open in OTP mode
  useEffect(() => {
    if (!open || !isOtpMode) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, isOtpMode]);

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
      otpIssuedRef.current = false;
      setOtpSentNotice('');
      return;
    }
    setPin('');
    setError('');
    setAutoHint('');
    setBusy(false);
    setNowMs(Date.now());

    if (isOtpMode && targetCitizen && !otpIssuedRef.current) {
      otpIssuedRef.current = true;
      void sendOtpChallenge(false);
    }

    if (canUseDeviceAuth && isAutoDeviceAuthEnabled() && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void runBiometric(true);
    }
  }, [open, canUseDeviceAuth, runBiometric, isOtpMode, targetCitizen, sendOtpChallenge]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAutoHint('');
    const cleanPin = pin.trim();
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setError(
        isOtpMode
          ? `Enter a valid ${otpDigits}-digit One-Time PIN.`
          : 'Enter a valid 4 to 6 digit numeric PIN.'
      );
      return;
    }
    setBusy(true);
    try {
      if (isOtpMode && targetCitizen) {
        const res = await verifyAndConsumeOtpPin({
          citizen: targetCitizen,
          enteredPin: cleanPin,
          upsertDoc,
        });
        if (!res.ok) {
          setError(res.error || 'Incorrect One-Time PIN.');
          return;
        }
        onVerified('pin');
        return;
      }

      const res = await onVerifyPin(cleanPin);
      if (!res.ok) {
        setError(res.error || 'Incorrect PIN.');
        return;
      }
      onVerified('pin');
    } finally {
      setBusy(false);
    }
  };

  const lockMin = Math.floor(otpLock.secondsRemaining / 60);
  const lockSec = String(otpLock.secondsRemaining % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
      <div className="w-full max-w-sm max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isOtpMode
                  ? 'bg-amber-50 border-amber-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              {isOtpMode ? (
                <KeyRound className="w-4 h-4 text-amber-700" />
              ) : (
                <Lock className="w-4 h-4 text-emerald-700" />
              )}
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

        {/* One-Time Rotating PIN Status Banner */}
        {isOtpMode && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-900">
                <Bell className="w-3.5 h-3.5" />
                One-Time PIN Sent via Push
              </span>
              {otpLock.locked ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-amber-800">
                  <Clock className="w-3 h-3" />
                  {lockMin}:{lockSec}
                </span>
              ) : (
                <span className="text-[10px] font-semibold text-red-700">
                  Expired
                </span>
              )}
            </div>
            <p className="text-[11px] text-amber-900/90 leading-snug">
              {otpSending
                ? 'Generating and pushing your locked One-Time PIN...'
                : otpSentNotice ||
                  `Check your Push Notification banner or Alerts inbox for your ${otpDigits}-digit code.`}
            </p>
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[10px] text-amber-800">
                Rotates immediately after use
              </span>
              <button
                type="button"
                disabled={otpSending}
                onClick={() => void sendOtpChallenge(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-white text-amber-900 border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${otpSending ? 'animate-spin' : ''}`} />
                {otpLock.locked ? 'Resend Code' : 'Send New Code'}
              </button>
            </div>
          </div>
        )}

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
              <span>{isOtpMode ? 'or enter One-Time PIN' : 'or enter PIN'}</span>
              <div className="flex-1 h-px bg-slate-200" />
            </div>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {isOtpMode ? 'Enter One-Time Rotating PIN' : pinLabel}{' '}
              <span className="font-normal text-slate-400">
                ({isOtpMode ? `${otpDigits} digits` : pinLengthHint})
              </span>
            </label>
            <input
              type={isOtpMode ? 'text' : 'password'}
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={isOtpMode ? otpDigits : 6}
              autoFocus={!canUseDeviceAuth}
              required
              value={pin}
              onChange={(e) =>
                setPin(
                  e.target.value
                    .replace(/\D/g, '')
                    .slice(0, isOtpMode ? otpDigits : 6)
                )
              }
              placeholder={'•'.repeat(isOtpMode ? otpDigits : 4)}
              autoComplete="one-time-code"
              className="w-full px-3.5 py-2.5 text-center text-lg font-mono tracking-[0.25em] sm:tracking-[0.5em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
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
              disabled={busy || pin.length < (isOtpMode ? otpDigits : 4)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {busy ? 'Checking...' : isOtpMode ? 'Verify & Rotate' : 'Confirm PIN'}
              </span>
            </button>
          </div>
        </form>

        <p className="text-[11px] text-slate-400 flex items-center gap-1.5 pt-1 border-t border-slate-100">
          <KeyRound className="w-3 h-3 shrink-0" />
          <span>
            {isOtpMode
              ? 'Locked codes are salted & hashed — rotated immediately after each transaction.'
              : 'PINs are salted & one-way encrypted — never shown in plaintext.'}
          </span>
        </p>
      </div>
    </div>
  );
}
