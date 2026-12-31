import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  Plus,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { hashSecret, verifySecret } from '../lib/security';
import {
  clearLocalDeviceAuthCredential,
  detectDefaultPasskeyLabel,
  hasAnyDeviceAuthCredential,
  isAutoDeviceAuthEnabled,
  isDeviceAuthSupported,
  isPasskeySupported,
  isValidNumericPin,
  registerDeviceAuth,
  setAutoDeviceAuthEnabled,
  verifyDeviceAuth,
} from '../lib/deviceAuth';
import { isQuickPayNetworkEligible } from '../lib/bankLimits';
import {
  CITIZEN_DEFAULT_PAY_METHOD_LABELS,
  CitizenDefaultPayMethod,
} from '../lib/flexiblePayment';
import { Citizen, FinanceRecord } from '../types/civic';
import { OtpAndPushSettingsCards } from './OtpAndPushSettingsCards';

interface BankSecurityPinsPanelProps {
  citizen: Citizen;
  citizenBanks: FinanceRecord[];
  citizenCards: FinanceRecord[];
  compact?: boolean;
}

export function BankSecurityPinsPanel({
  citizen,
  citizenBanks,
  citizenCards,
  compact = false,
}: BankSecurityPinsPanelProps) {
  const {
    upsertDoc,
    registerCitizenPasskeyForAccount,
    removeCitizenPasskey,
    notify,
  } = useCivic();

  // Device Auth state
  const [deviceSupported, setDeviceSupported] = useState<boolean | null>(null);
  const [localEnrolled, setLocalEnrolled] = useState(() =>
    hasAnyDeviceAuthCredential(citizen.docId, citizen.passkeys)
  );
  const [autoPromptDeviceAuth, setAutoPromptDeviceAuth] = useState(() =>
    isAutoDeviceAuthEnabled()
  );
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceError, setDeviceError] = useState('');

  // CZ Passkey state (accessible right inside Bank Security too)
  const [passkeyLabel, setPasskeyLabel] = useState(() => detectDefaultPasskeyLabel());
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState('');
  const [prefBusy, setPrefBusy] = useState(false);
  const passkeySupported = useMemo(() => isPasskeySupported(), []);
  const myPasskeys = citizen.passkeys || [];
  const quickPayEligibleCards = useMemo(
    () =>
      citizenCards.filter(
        (c) => c.status === 'Active' && isQuickPayNetworkEligible(c)
      ),
    [citizenCards]
  );

  const rupayCreditCards = useMemo(
    () =>
      citizenCards.filter(
        (c) =>
          c.cardType === 'Credit' &&
          c.cardNetwork === 'RuPay' &&
          c.status === 'Active' &&
          c.upiCreditEnabled !== false
      ),
    [citizenCards]
  );

  const handleSaveDefaultPreference = async (
    patch: {
      defaultBankAccountId?: string | null;
      defaultPayMethod?: CitizenDefaultPayMethod;
      defaultQuickPayCardId?: string | null;
      defaultSendSourceKey?: string | null;
      defaultPayNumSourceKey?: string | null;
      defaultBillsBankAccountId?: string | null;
      defaultBillsTaxCurrency?: 'EMR' | 'MAT';
    },
    successMsg: string
  ) => {
    setPrefBusy(true);
    try {
      await upsertDoc('citizens', citizen.id, patch, false);
      notify(successMsg, 'success');
    } catch (err) {
      notify(extractErr(err, 'Could not save default preference.'), 'error');
    } finally {
      setPrefBusy(false);
    }
  };

  useEffect(() => {
    setLocalEnrolled(hasAnyDeviceAuthCredential(citizen.docId, citizen.passkeys));
    void isDeviceAuthSupported().then((ok) => setDeviceSupported(ok));
  }, [citizen.docId, citizen.passkeys]);

  // Bank PIN form
  const [bankCurPin, setBankCurPin] = useState('');
  const [bankNewPin, setBankNewPin] = useState('');
  const [bankConfirmPin, setBankConfirmPin] = useState('');
  const [bankPinErr, setBankPinErr] = useState('');
  const [bankPinBusy, setBankPinBusy] = useState(false);

  // UPI PIN form (per bank account)
  const [selectedUpiBankId, setSelectedUpiBankId] = useState(citizenBanks[0]?.id || '');
  useEffect(() => {
    if (citizenBanks.length > 0 && !citizenBanks.some((b) => b.id === selectedUpiBankId)) {
      setSelectedUpiBankId(citizenBanks[0].id);
    }
  }, [citizenBanks, selectedUpiBankId]);
  const selectedUpiBank = useMemo(
    () => citizenBanks.find((b) => b.id === selectedUpiBankId) || citizenBanks[0],
    [citizenBanks, selectedUpiBankId]
  );

  const [upiCurPin, setUpiCurPin] = useState('');
  const [upiNewPin, setUpiNewPin] = useState('');
  const [upiConfirmPin, setUpiConfirmPin] = useState('');
  const [upiPinErr, setUpiPinErr] = useState('');
  const [upiPinBusy, setUpiPinBusy] = useState(false);

  // Card PIN form (per Debit / Credit card)
  const [selectedCardId, setSelectedCardId] = useState(citizenCards[0]?.id || '');
  useEffect(() => {
    if (citizenCards.length > 0 && !citizenCards.some((c) => c.id === selectedCardId)) {
      setSelectedCardId(citizenCards[0].id);
    }
  }, [citizenCards, selectedCardId]);
  const selectedCard = useMemo(
    () => citizenCards.find((c) => c.id === selectedCardId) || citizenCards[0],
    [citizenCards, selectedCardId]
  );

  const [cardCurPin, setCardCurPin] = useState('');
  const [cardNewPin, setCardNewPin] = useState('');
  const [cardConfirmPin, setCardConfirmPin] = useState('');
  const [cardPinErr, setCardPinErr] = useState('');
  const [cardPinBusy, setCardPinBusy] = useState(false);

  const hasBankPin = Boolean(citizen.bankPinSet && citizen.bankPinHash);
  const hasUpiPin = Boolean(selectedUpiBank?.upiPinSet && selectedUpiBank?.upiPinHash);
  const hasCardPin = Boolean(selectedCard?.cardPinSet && selectedCard?.cardPinHash);

  const extractErr = (err: unknown, fallback: string) => {
    const raw = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) return parsed.error;
    } catch {
      // plain string
    }
    return raw || fallback;
  };

  const handleToggleDeviceAuth = async () => {
    setDeviceError('');
    setDeviceBusy(true);
    try {
      if (citizen.deviceAuthEnabled && localEnrolled) {
        clearLocalDeviceAuthCredential(citizen.docId);
        setLocalEnrolled(false);
        await upsertDoc('citizens', citizen.id, { deviceAuthEnabled: false }, false);
        notify('Device Auth disabled for this device.', 'info');
        return;
      }

      const reg = await registerDeviceAuth(citizen.docId, citizen.username);
      if (!reg.ok) {
        setDeviceError(reg.error || 'Could not enable Device Auth on this device.');
        return;
      }
      setLocalEnrolled(true);
      await upsertDoc('citizens', citizen.id, { deviceAuthEnabled: true }, false);
      notify(
        'Device Auth enabled! You can now unlock Civic Bank & authorize UPI/Card actions using biometrics or device screen lock.',
        'success'
      );
    } catch (err) {
      setDeviceError(extractErr(err, 'Could not save Device Auth preference.'));
    } finally {
      setDeviceBusy(false);
    }
  };

  const handleTestDeviceAuth = async () => {
    setDeviceError('');
    setDeviceBusy(true);
    try {
      const res = await verifyDeviceAuth(citizen.docId, citizen.passkeys);
      if (!res.ok) {
        setDeviceError(res.error || 'Device Auth verification failed.');
        return;
      }
      notify('Device Auth verified successfully on this device.', 'success');
    } catch (err) {
      setDeviceError(extractErr(err, 'Device Auth verification failed.'));
    } finally {
      setDeviceBusy(false);
    }
  };

  const handleToggleAutoPrompt = () => {
    const next = !autoPromptDeviceAuth;
    setAutoDeviceAuthEnabled(next);
    setAutoPromptDeviceAuth(next);
    notify(
      next
        ? 'Auto Device Auth enabled — biometric prompt launches automatically whenever auth is asked.'
        : 'Auto Device Auth paused — you can still tap Device Auth manually on any prompt.',
      'info'
    );
  };

  const handleAddPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const res = await registerCitizenPasskeyForAccount(citizen.id, passkeyLabel);
      if (!res.ok) {
        setPasskeyError(res.error || 'Could not register CZ Passkey.');
        return;
      }
      setPasskeyLabel(detectDefaultPasskeyLabel());
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRemovePasskey = async (passkeyId: string) => {
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const res = await removeCitizenPasskey(citizen.id, passkeyId);
      if (!res.ok) {
        setPasskeyError(res.error || 'Could not remove Passkey.');
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleSaveBankPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBankPinErr('');
    if (!isValidNumericPin(bankNewPin, 4, 6)) {
      setBankPinErr('Bank PIN must be 4 to 6 numeric digits.');
      return;
    }
    if (bankNewPin !== bankConfirmPin) {
      setBankPinErr('Bank PIN and confirmation do not match.');
      return;
    }
    setBankPinBusy(true);
    try {
      if (hasBankPin) {
        const curOk = await verifySecret(bankCurPin.trim(), citizen.bankPinHash);
        if (!curOk) {
          setBankPinErr('Current Bank PIN is incorrect.');
          return;
        }
      }
      const hashed = await hashSecret(bankNewPin.trim());
      await upsertDoc(
        'citizens',
        citizen.id,
        { bankPinHash: hashed, bankPinSet: true },
        false
      );
      setBankCurPin('');
      setBankNewPin('');
      setBankConfirmPin('');
      notify('Bank PIN saved and encrypted. It unlocks your standalone Civic Bank app.', 'success');
    } catch (err) {
      setBankPinErr(extractErr(err, 'Could not save Bank PIN.'));
    } finally {
      setBankPinBusy(false);
    }
  };

  const handleSaveUpiPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUpiBank) return;
    setUpiPinErr('');
    if (!isValidNumericPin(upiNewPin, 4, 6)) {
      setUpiPinErr('UPI PIN must be 4 to 6 numeric digits.');
      return;
    }
    if (upiNewPin !== upiConfirmPin) {
      setUpiPinErr('UPI PIN and confirmation do not match.');
      return;
    }
    setUpiPinBusy(true);
    try {
      if (hasUpiPin) {
        const curOk = await verifySecret(upiCurPin.trim(), selectedUpiBank.upiPinHash);
        if (!curOk) {
          setUpiPinErr('Current UPI PIN is incorrect.');
          return;
        }
      }
      const hashed = await hashSecret(upiNewPin.trim());
      await upsertDoc(
        'finance',
        selectedUpiBank.id,
        { upiPinHash: hashed, upiPinSet: true },
        false
      );
      setUpiCurPin('');
      setUpiNewPin('');
      setUpiConfirmPin('');
      notify(`UPI PIN encrypted for ${selectedUpiBank.docId}. Required on every UPI payment.`, 'success');
    } catch (err) {
      setUpiPinErr(extractErr(err, 'Could not save UPI PIN.'));
    } finally {
      setUpiPinBusy(false);
    }
  };

  const handleSaveCardPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCard) return;
    setCardPinErr('');
    if (!isValidNumericPin(cardNewPin, 4, 4)) {
      setCardPinErr('Card PIN must be exactly 4 numeric digits.');
      return;
    }
    if (cardNewPin !== cardConfirmPin) {
      setCardPinErr('Card PIN and confirmation do not match.');
      return;
    }
    setCardPinBusy(true);
    try {
      if (hasCardPin) {
        const curOk = await verifySecret(cardCurPin.trim(), selectedCard.cardPinHash);
        if (!curOk) {
          setCardPinErr('Current 4-digit Card PIN is incorrect.');
          return;
        }
      }
      const hashed = await hashSecret(cardNewPin.trim());
      await upsertDoc(
        'finance',
        selectedCard.id,
        { cardPinHash: hashed, cardPinSet: true },
        false
      );
      setCardCurPin('');
      setCardNewPin('');
      setCardConfirmPin('');
      notify(
        `4-digit Card PIN encrypted for ${selectedCard.cardNetwork} ${selectedCard.cardType} •••• ${selectedCard.cardLast4}.`,
        'success'
      );
    } catch (err) {
      setCardPinErr(extractErr(err, 'Could not save Card PIN.'));
    } finally {
      setCardPinBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {!compact && (
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Bank PIN, UPI PIN, Card PIN &amp; Device Auth
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Every PIN is salted and one-way encrypted — never stored or shown in plaintext. Enable Device Auth to unlock your installed Civic Bank app or authorize payments using Face ID, Touch ID, Windows Hello, or Device Screen Lock.
          </p>
        </div>
      )}

      {/* One-Time Rotating PIN (30s) & Push Notification Alerts */}
      <OtpAndPushSettingsCards citizen={citizen} />

      {/* Default Bank, Pay Method & Quick Pay Card Preferences */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Default Bank, Pay Method &amp; Quick Pay Card
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Your Default Bank opens automatically in Civic Bank and is pre-selected for bank payments on pages without their own default (Send keeps its own default).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Default Bank Account
            </label>
            <select
              disabled={prefBusy || citizenBanks.length === 0}
              value={citizen.defaultBankAccountId || ''}
              onChange={(e) => {
                const val = e.target.value;
                const picked = citizenBanks.find((b) => b.id === val);
                void handleSaveDefaultPreference(
                  { defaultBankAccountId: val || null },
                  picked
                    ? `Default Bank set to ${picked.accountLabel || picked.docId}.`
                    : 'Default Bank cleared (will fall back to Username Pay / first account).'
                );
              }}
              className="w-full min-h-[40px] px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              <option value="">Auto (Username Pay / First)</option>
              {citizenBanks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.docId} · {b.accountLabel || b.accountType || 'Savings'} (
                  {(b.emeraldBalance ?? 0).toLocaleString()} EMR)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Default Pay Method
            </label>
            <select
              disabled={prefBusy}
              value={citizen.defaultPayMethod || 'own_bank'}
              onChange={(e) => {
                const val = e.target.value as CitizenDefaultPayMethod;
                void handleSaveDefaultPreference(
                  { defaultPayMethod: val },
                  `Default Pay Method set to ${CITIZEN_DEFAULT_PAY_METHOD_LABELS[val]}.`
                );
              }}
              className="w-full min-h-[40px] px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              {(Object.keys(CITIZEN_DEFAULT_PAY_METHOD_LABELS) as CitizenDefaultPayMethod[]).map(
                (k) => (
                  <option key={k} value={k}>
                    {CITIZEN_DEFAULT_PAY_METHOD_LABELS[k]}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Default Quick Pay Card
            </label>
            <select
              disabled={prefBusy || quickPayEligibleCards.length === 0}
              value={citizen.defaultQuickPayCardId || ''}
              onChange={(e) => {
                const val = e.target.value;
                const picked = quickPayEligibleCards.find((c) => c.id === val);
                void handleSaveDefaultPreference(
                  { defaultQuickPayCardId: val || null },
                  picked
                    ? `Default Quick Pay card set to ${picked.cardNetwork} •••• ${picked.cardLast4}.`
                    : 'Default Quick Pay card cleared.'
                );
              }}
              className="w-full min-h-[40px] px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
            >
              <option value="">
                {quickPayEligibleCards.length === 0
                  ? 'No active Visa / Mastercard'
                  : 'Auto (First Q Pay Enabled)'}
              </option>
              {quickPayEligibleCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.cardNetwork} {c.cardType} •••• {c.cardLast4}
                  {c.quickPayEnabled ? ' · Q Pay ON' : ' · Q Pay OFF'}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Per-Tab Defaults for Civic Bank Pay Menu (Send · Pay # · Bills) */}
        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <div>
            <p className="text-xs font-bold text-slate-900">
              Pay Menu Tab Defaults
            </p>
            <p className="text-[11px] text-slate-500">
              Pick the exact default payment source for each tab inside Pay &amp; Transfer (Quick Pay uses Default Quick Pay Card above).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Send Tab Default
              </label>
              <select
                disabled={prefBusy || (citizenBanks.length === 0 && rupayCreditCards.length === 0)}
                value={citizen.defaultSendSourceKey || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  void handleSaveDefaultPreference(
                    { defaultSendSourceKey: val || null },
                    val ? 'Send tab default payment updated.' : 'Send tab default cleared.'
                  );
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                <option value="">Auto (First Account)</option>
                {citizenBanks.map((b) => (
                  <option key={b.id} value={`bank:${b.id}`}>
                    Bank · {b.accountLabel || b.docId}
                  </option>
                ))}
                {rupayCreditCards.map((c) => (
                  <option key={c.id} value={`card:${c.id}`}>
                    RuPay UPI •••• {c.cardLast4}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Pay # Tab Default
              </label>
              <select
                disabled={prefBusy || (citizenBanks.length === 0 && rupayCreditCards.length === 0)}
                value={citizen.defaultPayNumSourceKey || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  void handleSaveDefaultPreference(
                    { defaultPayNumSourceKey: val || null },
                    val ? 'Pay # tab default payment updated.' : 'Pay # tab default cleared.'
                  );
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                <option value="">Auto (Default Bank)</option>
                {citizenBanks.map((b) => (
                  <option key={b.id} value={`bank:${b.id}`}>
                    Bank · {b.accountLabel || b.docId}
                  </option>
                ))}
                {rupayCreditCards.map((c) => (
                  <option key={c.id} value={`card:${c.id}`}>
                    RuPay UPI •••• {c.cardLast4}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Bills Tab Bank
              </label>
              <select
                disabled={prefBusy || citizenBanks.length === 0}
                value={citizen.defaultBillsBankAccountId || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  void handleSaveDefaultPreference(
                    { defaultBillsBankAccountId: val || null },
                    val ? 'Bills tab default bank updated.' : 'Bills tab default bank cleared.'
                  );
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                <option value="">Auto (Default Bank)</option>
                {citizenBanks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.docId} · {b.accountLabel || b.accountType || 'Savings'}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Bills Tax Currency
              </label>
              <select
                disabled={prefBusy}
                value={citizen.defaultBillsTaxCurrency || 'EMR'}
                onChange={(e) => {
                  const val = e.target.value as 'EMR' | 'MAT';
                  void handleSaveDefaultPreference(
                    { defaultBillsTaxCurrency: val },
                    `Bills default tax currency set to ${val === 'MAT' ? 'MAT Vault' : 'EMR (Bank Account)'}.`
                  );
                }}
                className="w-full min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                <option value="EMR">EMR (Bank Account)</option>
                <option value="MAT">MAT Vault</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {/* Device Auth Card (Biometrics / Passkey / Device Screen Lock) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <Fingerprint className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Use Device Auth (Biometrics / Screen Lock)
                </h3>
                {citizen.deviceAuthEnabled && localEnrolled ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Active on This Device</span>
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-slate-500 bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                    Not Enrolled Here
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Uses your phone or PC&apos;s built-in Face ID, Touch ID, Windows Hello, or Android Biometrics to unlock the standalone <strong>Civic Bank</strong> app and approve UPI &amp; Card payments without typing your PIN.
              </p>
              {deviceSupported === false && (
                <p className="text-[11px] text-amber-800 mt-1.5 flex items-center gap-1">
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Platform authenticator unavailable in this browser/frame. Install the Civic Bank app directly on your phone or PC to enroll Device Auth.
                  </span>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {citizen.deviceAuthEnabled && localEnrolled && (
              <button
                type="button"
                disabled={deviceBusy}
                onClick={() => void handleTestDeviceAuth()}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap"
              >
                Test Auth
              </button>
            )}
            <button
              type="button"
              disabled={deviceBusy}
              onClick={() => void handleToggleDeviceAuth()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
                citizen.deviceAuthEnabled && localEnrolled
                  ? 'text-red-700 bg-red-50 hover:bg-red-100 border border-red-200'
                  : 'text-white bg-emerald-700 hover:bg-emerald-800'
              }`}
            >
              <Fingerprint className="w-3.5 h-3.5" />
              <span>
                {deviceBusy
                  ? 'Waiting for Device...'
                  : citizen.deviceAuthEnabled && localEnrolled
                  ? 'Disable on This Device'
                  : 'Enable Device Auth'}
              </span>
            </button>
          </div>
        </div>

        {citizen.deviceAuthEnabled && localEnrolled && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <Zap className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Auto-Trigger Device Auth on Prompts
                </p>
                <p className="text-[11px] text-slate-500">
                  Automatically presses Device Auth whenever Bank App unlock, UPI PIN, Card PIN, or Quick Pay verification is requested.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleAutoPrompt}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap transition-colors ${
                autoPromptDeviceAuth
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                  : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
              }`}
            >
              {autoPromptDeviceAuth ? 'Auto-Trigger: ON' : 'Auto-Trigger: OFF'}
            </button>
          </div>
        )}

        {deviceError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {deviceError}
          </p>
        )}
      </div>

      {/* CZ Login Passkeys Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5 text-blue-700" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  CZ Login Passkeys (1-Tap Sign-In)
                </h3>
                <span className="font-mono text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">
                  {myPasskeys.length} / 10 Enrolled
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Sign in to your Citizen ID (CZ) and Civic Bank with a Passkey instead of typing your password. Passkeys also work seamlessly with Device Auth.
              </p>
            </div>
          </div>
        </div>

        {myPasskeys.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {myPasskeys.map((pk) => (
              <div
                key={pk.id}
                className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{pk.label}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Added {new Date(pk.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={passkeyBusy}
                  onClick={() => void handleRemovePasskey(pk.id)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 rounded cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {passkeySupported ? (
          <form onSubmit={(e) => void handleAddPasskey(e)} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={60}
              value={passkeyLabel}
              onChange={(e) => setPasskeyLabel(e.target.value)}
              placeholder="Passkey device label (e.g. Pixel 9, Windows Laptop)"
              className="flex-1 min-w-0 px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white"
            />
            <button
              type="submit"
              disabled={passkeyBusy || myPasskeys.length >= 10}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{passkeyBusy ? 'Waiting for Device...' : 'Add CZ Passkey'}</span>
            </button>
          </form>
        ) : (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Passkeys require a WebAuthn-capable browser or standalone installed app.
          </p>
        )}

        {passkeyError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {passkeyError}
          </p>
        )}
      </div>

      {/* 3-Column PIN Grid: Bank PIN, UPI PIN, Card PIN */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. BANK PIN */}
        <form
          onSubmit={(e) => void handleSaveBankPin(e)}
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Bank App PIN</h3>
              </div>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                  hasBankPin
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {hasBankPin ? 'Protected' : 'Not Set'}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              4–6 digit PIN that locks your standalone <strong>Civic Bank &amp; UPI</strong> app whenever opened.
            </p>

            {hasBankPin && (
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Current Bank PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={bankCurPin}
                  onChange={(e) => setBankCurPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="••••"
                  autoComplete="off"
                  className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  New PIN (4–6)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={bankNewPin}
                  onChange={(e) => setBankNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="••••"
                  autoComplete="new-password"
                  className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Confirm PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={bankConfirmPin}
                  onChange={(e) =>
                    setBankConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="••••"
                  autoComplete="new-password"
                  className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {bankPinErr && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {bankPinErr}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={bankPinBusy}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>
              {bankPinBusy ? 'Encrypting...' : hasBankPin ? 'Update Bank PIN' : 'Set Bank PIN'}
            </span>
          </button>
        </form>

        {/* 2. UPI PIN (Per Bank Account) */}
        <form
          onSubmit={(e) => void handleSaveUpiPin(e)}
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-blue-700 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">UPI Payment PIN</h3>
              </div>
              {selectedUpiBank && (
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                    hasUpiPin
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {hasUpiPin ? 'Protected' : 'Not Set'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              4–6 digit PIN required before sending any Instant UPI payment from the selected account.
            </p>

            {citizenBanks.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                Open a Civic Bank account at a branch first to configure a UPI PIN.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Bank Account
                  </label>
                  <select
                    value={selectedUpiBank?.id || ''}
                    onChange={(e) => {
                      setSelectedUpiBankId(e.target.value);
                      setUpiPinErr('');
                    }}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  >
                    {citizenBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.docId} · {b.accountLabel || b.accountType || 'Savings'}{' '}
                        {b.upiPinSet ? '(PIN Set)' : '(No PIN)'}
                      </option>
                    ))}
                  </select>
                </div>

                {hasUpiPin && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Current UPI PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={upiCurPin}
                      onChange={(e) => setUpiCurPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••"
                      autoComplete="off"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      New PIN (4–6)
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={upiNewPin}
                      onChange={(e) => setUpiNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="••••"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Confirm PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={upiConfirmPin}
                      onChange={(e) =>
                        setUpiConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="••••"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </>
            )}

            {upiPinErr && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {upiPinErr}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={upiPinBusy || !selectedUpiBank}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>
              {upiPinBusy ? 'Encrypting...' : hasUpiPin ? 'Update UPI PIN' : 'Set UPI PIN'}
            </span>
          </button>
        </form>

        {/* 3. CARD PIN (Per Debit / Credit Card) */}
        <form
          onSubmit={(e) => void handleSaveCardPin(e)}
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-slate-900 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Card PIN (4-Digit)</h3>
              </div>
              {selectedCard && (
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                    hasCardPin
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {hasCardPin ? 'Protected' : 'Not Set'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600">
              4-digit PIN required for Debit Card counter withdrawals, Credit Card Pay-Later spend, and RuPay Credit UPI.
            </p>

            {citizenCards.length === 0 ? (
              <p className="text-xs text-slate-400 py-3">
                No Debit or Credit cards issued yet. Visit your home branch to issue a RuPay, Visa, or Mastercard.
              </p>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Select Card
                  </label>
                  <select
                    value={selectedCard?.id || ''}
                    onChange={(e) => {
                      setSelectedCardId(e.target.value);
                      setCardPinErr('');
                    }}
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  >
                    {citizenCards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.cardNetwork} {c.cardType} •••• {c.cardLast4}{' '}
                        {c.cardPinSet ? '(PIN Set)' : '(No PIN)'}
                      </option>
                    ))}
                  </select>
                </div>

                {hasCardPin && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Current 4-Digit Card PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={cardCurPin}
                      onChange={(e) => setCardCurPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      autoComplete="off"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      New 4-Digit PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={cardNewPin}
                      onChange={(e) => setCardNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Confirm PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={cardConfirmPin}
                      onChange={(e) =>
                        setCardConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="••••"
                      autoComplete="new-password"
                      className="w-full px-3 py-2 text-xs font-mono tracking-widest border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </>
            )}

            {cardPinErr && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {cardPinErr}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={cardPinBusy || !selectedCard}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {cardPinBusy ? 'Encrypting...' : hasCardPin ? 'Update Card PIN' : 'Set Card PIN'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
