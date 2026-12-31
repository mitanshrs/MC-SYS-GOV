import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { Citizen } from '../types/civic';
import {
  deriveOtpCode,
  disableOtpPinMode,
  enableOtpPinMode,
  getCitizenOtpDigits,
  getOtpLockStatus,
  getOtpSecondsRemaining,
  getOtpWindowIndex,
  isCitizenOtpMode,
  OTP_ROTATE_SECONDS,
  rotateOtpPinSeedNow,
} from '../lib/otpPin';
import {
  dispatchPushAlert,
  emitCivicAlert,
  getBrowserPushPermission,
  isBrowserPushSupported,
  loadPushPrefs,
  PUSH_CATEGORY_META,
  PushAlertCategory,
  PushNotificationPrefs,
  requestBrowserPushPermission,
  savePushPrefs,
} from '../lib/pushAlerts';

export function OtpAndPushSettingsCards({ citizen }: { citizen: Citizen }) {
  const { upsertDoc, notify } = useCivic();

  // One-Time Rotating PIN state
  const otpEnabled = isCitizenOtpMode(citizen);
  const otpDigits = getCitizenOtpDigits(citizen);
  const [revealCode, setRevealCode] = useState(false);
  const [liveCode, setLiveCode] = useState('••••••');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [otpBusy, setOtpBusy] = useState(false);

  // Push Notification prefs state
  const [prefs, setPrefs] = useState<PushNotificationPrefs>(() => loadPushPrefs());
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(
    () => getBrowserPushPermission()
  );

  // Local 1s tick strictly for UI countdown display (NO Firestore writes!)
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const lockStatus = getOtpLockStatus(citizen, nowMs);
  const secondsToRotate = getOtpSecondsRemaining(nowMs);
  const activeWindowIndex = lockStatus.locked && lockStatus.lockedWindow !== null
    ? lockStatus.lockedWindow
    : getOtpWindowIndex(nowMs);

  // Derive displayed OTP code purely client-side from seed + windowIndex
  useEffect(() => {
    let cancelled = false;
    if (!otpEnabled || !citizen.otpPinSeed) {
      setLiveCode(otpDigits === 4 ? '••••' : '••••••');
      return;
    }
    void deriveOtpCode(citizen.otpPinSeed, activeWindowIndex, otpDigits).then((code) => {
      if (!cancelled) setLiveCode(code);
    });
    return () => {
      cancelled = true;
    };
  }, [otpEnabled, citizen.otpPinSeed, activeWindowIndex, otpDigits]);

  const updatePrefs = (next: PushNotificationPrefs) => {
    setPrefs(next);
    savePushPrefs(next);
  };

  const toggleCategory = (cat: PushAlertCategory) => {
    updatePrefs({
      ...prefs,
      categories: {
        ...prefs.categories,
        [cat]: !prefs.categories[cat],
      },
    });
  };

  const handleEnableBrowserPush = async () => {
    if (!isBrowserPushSupported()) {
      notify('Browser push notifications are not supported in this browser; in-app banners remain active.', 'info');
      return;
    }
    const perm = await requestBrowserPushPermission();
    setBrowserPerm(perm);
    if (perm === 'granted') {
      updatePrefs({ ...prefs, enabled: true, browserPush: true });
      dispatchPushAlert({
        dedupeKey: `perm-ok-${Date.now()}`,
        category: 'security_account',
        severity: 'info',
        title: 'Push Notifications Enabled',
        message: 'You will now receive real-time alerts for withdrawals, transfers, bills, and One-Time PIN codes.',
        skipPrefs: true,
      });
      notify('Browser push notifications enabled', 'success');
    } else if (perm === 'denied') {
      notify('Browser notification permission blocked. In-app push alert banners will still appear.', 'error');
    }
  };

  const handleSendTestPush = async () => {
    if (otpEnabled && citizen.otpPinSeed) {
      const testCode = await deriveOtpCode(
        citizen.otpPinSeed,
        activeWindowIndex,
        otpDigits
      );
      dispatchPushAlert({
        dedupeKey: `test-push-${Date.now()}`,
        category: 'otp_pin',
        severity: 'high',
        title: 'Test Push Alert · One-Time PIN',
        message: `Use code ${testCode} to authorize test alert verification. 500 EMR withdrawn demo check ready.`,
        code: testCode,
        skipPrefs: true,
      });
      notify('Test push notification sent!', 'success');
      return;
    }
    dispatchPushAlert({
      dedupeKey: `test-push-${Date.now()}`,
      category: 'withdrawal',
      severity: 'warning',
      title: 'Test Push Alert · 500 EMR Withdrawn',
      message: `500 EMR withdrawn with ${citizen.username} verification (test alert only — no balance changed).`,
      skipPrefs: true,
    });
    notify('Test push notification sent!', 'success');
  };

  const handleEnableOtp = async (digits: 4 | 6) => {
    setOtpBusy(true);
    try {
      await enableOtpPinMode({ citizen, digits, upsertDoc });
      notify(`One-Time ${digits}-digit PIN enabled (rotates every 30s)`, 'success');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleDisableOtp = async () => {
    setOtpBusy(true);
    try {
      await disableOtpPinMode({ citizen, upsertDoc });
      notify('Default PIN switched back to Fixed PIN mode', 'info');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSwitchDigits = async (digits: 4 | 6) => {
    if (!otpEnabled || digits === otpDigits) return;
    setOtpBusy(true);
    try {
      await rotateOtpPinSeedNow({
        citizen,
        upsertDoc,
        digits,
        reason: `One-Time PIN length updated to ${digits} digits and seed rotated.`,
      });
      notify(`One-Time PIN switched to ${digits} digits`, 'success');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleRotateNow = async () => {
    setOtpBusy(true);
    try {
      await rotateOtpPinSeedNow({
        citizen,
        upsertDoc,
        reason: 'One-Time PIN manually rotated by account holder.',
      });
      notify('One-Time PIN rotated immediately', 'success');
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSendCurrentCodeAlert = async () => {
    if (!otpEnabled || !citizen.otpPinSeed) return;
    setOtpBusy(true);
    try {
      const code = await deriveOtpCode(
        citizen.otpPinSeed,
        activeWindowIndex,
        otpDigits
      );
      await emitCivicAlert(upsertDoc, {
        citizenDocId: citizen.docId,
        alertType: 'OtpPin',
        severity: 'high',
        title: 'Current One-Time PIN',
        message: `Use code ${code} to authorize your active transaction. ${
          lockStatus.locked
            ? `Locked for ${lockStatus.secondsRemaining}s — changes after use.`
            : `Rotates in ${secondsToRotate}s unless locked by a transaction.`
        }`,
        madeByMark: citizen.docId,
        code,
      });
      notify('Current One-Time PIN sent via push notification', 'success');
    } finally {
      setOtpBusy(false);
    }
  };

  const formattedCode = revealCode
    ? liveCode
    : '•'.repeat(otpDigits);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* One-Time Rotating PIN (30s) Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                otpEnabled
                  ? 'bg-amber-600 text-white'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                One-Time Rotating PIN (30s)
              </h3>
              <p className="text-[11px] text-slate-500">
                Changes every 30s, locks 2 min per transaction, rotates after every use
              </p>
            </div>
          </div>
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded border shrink-0 ${
              otpEnabled
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-slate-50 text-slate-600 border-slate-200'
            }`}
          >
            {otpEnabled ? `Active · ${otpDigits}-digit` : 'Fixed PIN'}
          </span>
        </div>

        {/* Mode Switcher */}
        <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            disabled={otpBusy}
            onClick={() => void handleDisableOtp()}
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              !otpEnabled
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Lock className="w-3.5 h-3.5 inline mr-1.5" />
            Fixed PIN Default
          </button>
          <button
            type="button"
            disabled={otpBusy}
            onClick={() =>
              otpEnabled ? undefined : void handleEnableOtp(otpDigits)
            }
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
              otpEnabled
                ? 'bg-amber-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5 inline mr-1.5" />
            30s One-Time PIN
          </button>
        </div>

        {otpEnabled ? (
          <div className="space-y-3">
            {/* Live Code Display */}
            <div
              className={`rounded-xl border p-4 space-y-2.5 ${
                lockStatus.locked
                  ? 'bg-amber-50 border-amber-300'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  {lockStatus.locked
                    ? `Locked for "${lockStatus.lockedForAction}"`
                    : 'Current Rotating PIN'}
                </span>
                <button
                  type="button"
                  onClick={() => setRevealCode((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {revealCode ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      Reveal
                    </>
                  )}
                </button>
              </div>

              <div className="text-center font-mono text-2xl sm:text-3xl font-bold tracking-[0.18em] sm:tracking-[0.35em] text-slate-900 py-1 break-all">
                {formattedCode}
              </div>

              {/* Countdown Bar */}
              <div className="space-y-1">
                <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-1000 ${
                      lockStatus.locked ? 'bg-amber-600' : 'bg-emerald-600'
                    }`}
                    style={{
                      width: lockStatus.locked
                        ? `${Math.min(100, (lockStatus.secondsRemaining / 120) * 100)}%`
                        : `${Math.min(100, (secondsToRotate / OTP_ROTATE_SECONDS) * 100)}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-slate-600 text-center">
                  {lockStatus.locked
                    ? `Code locked for ${Math.floor(lockStatus.secondsRemaining / 60)}:${String(lockStatus.secondsRemaining % 60).padStart(2, '0')} — rotates immediately after transaction completes`
                    : `Rotates automatically in ${secondsToRotate}s`}
                </p>
              </div>
            </div>

            {/* Length selector + Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-600 font-medium">Length:</span>
                {([4, 6] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    disabled={otpBusy}
                    onClick={() => void handleSwitchDigits(d)}
                    className={`px-2.5 py-1 rounded-lg font-mono text-xs border cursor-pointer ${
                      otpDigits === d
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {d} digits
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={otpBusy}
                  onClick={() => void handleSendCurrentCodeAlert()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  Push Code
                </button>
                <button
                  type="button"
                  disabled={otpBusy}
                  onClick={() => void handleRotateNow()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Rotate Now
                </button>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                Whenever any payment, withdrawal, UPI send, card spend, or app unlock requires a PIN,
                your current code is pushed to you, locked for 2 minutes, and regenerated immediately after use.
              </span>
            </p>
          </div>
        ) : (
          <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-4 space-y-2.5">
            <p className="text-xs text-slate-600 leading-relaxed">
              Currently using your static Fixed Bank, UPI, and Card PINs. Switch to{' '}
              <span className="font-semibold text-slate-900">30s One-Time PIN</span> to
              generate a rotating code that is sent via push notification for every transaction,
              locks for 2 minutes, and changes immediately after every use.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={otpBusy}
                onClick={() => void handleEnableOtp(6)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 cursor-pointer"
              >
                Enable 6-Digit One-Time PIN
              </button>
              <button
                type="button"
                disabled={otpBusy}
                onClick={() => void handleEnableOtp(4)}
                className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
              >
                Enable 4-Digit
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Push Notification Alerts Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                prefs.enabled
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              {prefs.enabled ? (
                <Bell className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Push Notification Alerts
              </h3>
              <p className="text-[11px] text-slate-500">
                Real-time alerts for every banking, payment, OTP, bill &amp; civic action
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => updatePrefs({ ...prefs, enabled: !prefs.enabled })}
            className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
              prefs.enabled
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {prefs.enabled ? 'ON' : 'OFF'}
          </button>
        </div>

        {/* Browser Push & Chime Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {browserPerm === 'granted' ? (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Browser Push Granted
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void handleEnableBrowserPush()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              {browserPerm === 'denied'
                ? 'Browser Push Blocked (Retry)'
                : 'Enable Browser Push'}
            </button>
          )}

          <button
            type="button"
            onClick={() => updatePrefs({ ...prefs, soundChime: !prefs.soundChime })}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
              prefs.soundChime
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-300'
            }`}
          >
            {prefs.soundChime ? (
              <Volume2 className="w-3.5 h-3.5" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" />
            )}
            Chime {prefs.soundChime ? 'On' : 'Off'}
          </button>

          <button
            type="button"
            onClick={() => void handleSendTestPush()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Send className="w-3 h-3" />
            Send Test Push
          </button>
        </div>

        {/* Category Toggles */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Action Types Supported ({PUSH_CATEGORY_META.length})
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
            {PUSH_CATEGORY_META.map((cat) => {
              const checked = prefs.categories[cat.id] !== false;
              return (
                <label
                  key={cat.id}
                  className={`flex items-start gap-2 p-2 rounded-lg border text-left cursor-pointer transition-colors ${
                    checked && prefs.enabled
                      ? 'bg-slate-50 border-slate-200'
                      : 'bg-white border-slate-100 opacity-65'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!prefs.enabled}
                    onChange={() => toggleCategory(cat.id)}
                    className="mt-0.5 accent-emerald-700 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-slate-800 leading-tight">
                      {cat.label}
                    </p>
                    <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                      {cat.description}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
