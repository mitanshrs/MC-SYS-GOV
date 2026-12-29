import { Citizen } from '../types/civic';
import { hashSecret, verifySecret } from './security';
import { emitCivicAlert, UpsertDocFn } from './pushAlerts';

export const OTP_ROTATE_SECONDS = 30;
export const OTP_LOCK_SECONDS = 120;

const encoder = new TextEncoder();

export function generateOtpSeedHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function getOtpWindowIndex(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / (OTP_ROTATE_SECONDS * 1000));
}

export function getOtpSecondsRemaining(nowMs: number = Date.now()): number {
  const elapsed = Math.floor(nowMs / 1000) % OTP_ROTATE_SECONDS;
  return OTP_ROTATE_SECONDS - elapsed;
}

export function isCitizenOtpMode(citizen?: Citizen | null): boolean {
  return Boolean(citizen && citizen.pinMode === 'otp_30s');
}

export function getCitizenOtpDigits(citizen?: Citizen | null): 4 | 6 {
  return citizen?.otpPinDigits === 4 ? 4 : 6;
}

export async function deriveOtpCode(
  seedHex: string,
  windowIndex: number,
  digits: 4 | 6 = 6
): Promise<string> {
  const input = `mc-gov-otp-v1:${seedHex}:${windowIndex}:${digits}`;
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  const view = new DataView(digest);
  const offset = view.getUint8(digest.byteLength - 1) & 0x0f;
  const binCode =
    ((view.getUint8(offset) & 0x7f) << 24) |
    ((view.getUint8(offset + 1) & 0xff) << 16) |
    ((view.getUint8(offset + 2) & 0xff) << 8) |
    (view.getUint8(offset + 3) & 0xff);
  const mod = digits === 4 ? 10000 : 1000000;
  return String(binCode % mod).padStart(digits, '0');
}

export interface OtpLockStatus {
  locked: boolean;
  secondsRemaining: number;
  lockedUntilMs: number | null;
  lockedUntilIso: string | null;
  lockedWindow: number | null;
  lockedForAction: string;
}

export function getOtpLockStatus(
  citizen?: Citizen | null,
  nowMs: number = Date.now()
): OtpLockStatus {
  if (
    !citizen ||
    !citizen.otpPinLockedHash ||
    !citizen.otpPinLockedUntil ||
    typeof citizen.otpPinLockedWindow !== 'number'
  ) {
    return {
      locked: false,
      secondsRemaining: 0,
      lockedUntilMs: null,
      lockedUntilIso: null,
      lockedWindow: null,
      lockedForAction: '',
    };
  }
  const untilMs = Date.parse(citizen.otpPinLockedUntil);
  if (!Number.isFinite(untilMs) || nowMs >= untilMs) {
    return {
      locked: false,
      secondsRemaining: 0,
      lockedUntilMs: null,
      lockedUntilIso: null,
      lockedWindow: null,
      lockedForAction: '',
    };
  }
  return {
    locked: true,
    secondsRemaining: Math.max(0, Math.ceil((untilMs - nowMs) / 1000)),
    lockedUntilMs: untilMs,
    lockedUntilIso: citizen.otpPinLockedUntil,
    lockedWindow: citizen.otpPinLockedWindow,
    lockedForAction: citizen.otpPinLockedForAction || 'Transaction',
  };
}

export async function ensureOtpSeed(
  citizen: Citizen,
  upsertDoc: UpsertDocFn
): Promise<string> {
  if (citizen.otpPinSeed && citizen.otpPinSeed.length >= 16) {
    return citizen.otpPinSeed;
  }
  const seed = generateOtpSeedHex();
  await upsertDoc('citizens', citizen.id, { otpPinSeed: seed }, false);
  return seed;
}

export async function enableOtpPinMode(params: {
  citizen: Citizen;
  digits: 4 | 6;
  upsertDoc: UpsertDocFn;
}): Promise<string> {
  const { citizen, digits, upsertDoc } = params;
  const seed = generateOtpSeedHex();
  await upsertDoc(
    'citizens',
    citizen.id,
    {
      pinMode: 'otp_30s',
      otpPinDigits: digits,
      otpPinSeed: seed,
      otpPinLockedHash: null,
      otpPinLockedWindow: null,
      otpPinLockedUntil: null,
      otpPinLockedForAction: null,
    },
    false
  );
  await emitCivicAlert(upsertDoc, {
    citizenDocId: citizen.docId,
    alertType: 'Security',
    severity: 'info',
    title: 'One-Time Rotating PIN Enabled',
    message: `Default PIN switched to ${digits}-digit One-Time PIN (rotates every 30s, locks for 2 min per transaction, changes after every use).`,
    madeByMark: citizen.docId,
  });
  return seed;
}

export async function disableOtpPinMode(params: {
  citizen: Citizen;
  upsertDoc: UpsertDocFn;
}): Promise<void> {
  const { citizen, upsertDoc } = params;
  await upsertDoc(
    'citizens',
    citizen.id,
    {
      pinMode: 'fixed',
      otpPinLockedHash: null,
      otpPinLockedWindow: null,
      otpPinLockedUntil: null,
      otpPinLockedForAction: null,
    },
    false
  );
  await emitCivicAlert(upsertDoc, {
    citizenDocId: citizen.docId,
    alertType: 'Security',
    severity: 'info',
    title: 'Fixed PIN Mode Restored',
    message: 'Default PIN mode switched back to your Fixed Bank/UPI/Card PINs.',
    madeByMark: citizen.docId,
  });
}

export async function rotateOtpPinSeedNow(params: {
  citizen: Citizen;
  upsertDoc: UpsertDocFn;
  digits?: 4 | 6;
  reason?: string;
}): Promise<string> {
  const { citizen, upsertDoc, digits, reason } = params;
  const newSeed = generateOtpSeedHex();
  const patch: Record<string, unknown> = {
    otpPinSeed: newSeed,
    otpPinLockedHash: null,
    otpPinLockedWindow: null,
    otpPinLockedUntil: null,
    otpPinLockedForAction: null,
  };
  if (digits === 4 || digits === 6) {
    patch.otpPinDigits = digits;
  }
  await upsertDoc('citizens', citizen.id, patch, false);
  if (reason) {
    await emitCivicAlert(upsertDoc, {
      citizenDocId: citizen.docId,
      alertType: 'Security',
      severity: 'info',
      title: 'One-Time PIN Rotated',
      message: reason,
      madeByMark: citizen.docId,
    });
  }
  return newSeed;
}

export async function issueOrReuseOtpChallenge(params: {
  citizen: Citizen;
  actionLabel: string;
  upsertDoc: UpsertDocFn;
  forceNotify?: boolean;
}): Promise<{
  code: string;
  lockedUntilIso: string;
  digits: 4 | 6;
  reused: boolean;
}> {
  const { citizen, actionLabel, upsertDoc, forceNotify } = params;
  const digits = getCitizenOtpDigits(citizen);
  const seed = await ensureOtpSeed(citizen, upsertDoc);
  const lock = getOtpLockStatus(citizen);
  const cleanAction = actionLabel.trim().slice(0, 100) || 'this transaction';

  if (lock.locked && lock.lockedWindow !== null && lock.lockedUntilIso) {
    const code = await deriveOtpCode(seed, lock.lockedWindow, digits);
    if (forceNotify) {
      await emitCivicAlert(upsertDoc, {
        citizenDocId: citizen.docId,
        alertType: 'OtpPin',
        severity: 'high',
        title: `One-Time PIN · ${cleanAction}`,
        message: `Use code ${code} to authorize ${cleanAction}. Locked for ${lock.secondsRemaining}s — changes after use.`,
        madeByMark: citizen.docId,
        code,
      });
    }
    return {
      code,
      lockedUntilIso: lock.lockedUntilIso,
      digits,
      reused: true,
    };
  }

  const windowIndex = getOtpWindowIndex();
  const code = await deriveOtpCode(seed, windowIndex, digits);
  const lockedHash = await hashSecret(code);
  const lockedUntilIso = new Date(Date.now() + OTP_LOCK_SECONDS * 1000).toISOString();

  await upsertDoc(
    'citizens',
    citizen.id,
    {
      otpPinSeed: seed,
      otpPinDigits: digits,
      otpPinLockedHash: lockedHash,
      otpPinLockedWindow: windowIndex,
      otpPinLockedUntil: lockedUntilIso,
      otpPinLockedForAction: cleanAction,
    },
    false
  );

  await emitCivicAlert(upsertDoc, {
    citizenDocId: citizen.docId,
    alertType: 'OtpPin',
    severity: 'high',
    title: `One-Time PIN · ${cleanAction}`,
    message: `Use code ${code} to authorize ${cleanAction}. Locked for 2 minutes — rotates after use.`,
    madeByMark: citizen.docId,
    code,
  });

  return {
    code,
    lockedUntilIso,
    digits,
    reused: false,
  };
}

export async function verifyAndConsumeOtpPin(params: {
  citizen: Citizen;
  enteredPin: string;
  upsertDoc: UpsertDocFn;
}): Promise<{ ok: boolean; error?: string }> {
  const { citizen, enteredPin, upsertDoc } = params;
  const clean = enteredPin.trim();
  const digits = getCitizenOtpDigits(citizen);
  if (!/^\d{4,6}$/.test(clean)) {
    return { ok: false, error: `Enter your ${digits}-digit One-Time PIN.` };
  }

  const lock = getOtpLockStatus(citizen);
  if (!lock.locked || !citizen.otpPinLockedHash) {
    return {
      ok: false,
      error: 'One-Time PIN lock expired (2 min limit). Tap "Send New Code" to receive a fresh PIN.',
    };
  }

  const matched = await verifySecret(clean, citizen.otpPinLockedHash);
  if (!matched) {
    return {
      ok: false,
      error: 'Incorrect One-Time PIN. Check your latest push notification alert.',
    };
  }

  // Immediately rotate seed and clear lock so the PIN changes after every single transaction use!
  const newSeed = generateOtpSeedHex();
  await upsertDoc(
    'citizens',
    citizen.id,
    {
      otpPinSeed: newSeed,
      otpPinLockedHash: null,
      otpPinLockedWindow: null,
      otpPinLockedUntil: null,
      otpPinLockedForAction: null,
    },
    false
  );

  return { ok: true };
}
