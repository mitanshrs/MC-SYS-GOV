/**
 * Device Auth (WebAuthn Platform Authenticator — Touch ID, Face ID, Windows Hello,
 * Android Biometrics / Device Screen Lock) & numeric PIN validation utilities.
 */

const STORAGE_PREFIX = 'civic_webauthn_cred_v1_';

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64: string): Uint8Array<ArrayBuffer> {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function randomChallenge(): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(32));
  crypto.getRandomValues(buf);
  return buf;
}

export function isValidNumericPin(pin: string, minLen = 4, maxLen = 6): boolean {
  const clean = pin.trim();
  if (clean.length < minLen || clean.length > maxLen) return false;
  return /^\d+$/.test(clean);
}

export function hasLocalDeviceAuthCredential(citizenDocId: string): boolean {
  try {
    return Boolean(localStorage.getItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`));
  } catch {
    return false;
  }
}

export function clearLocalDeviceAuthCredential(citizenDocId: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`);
  } catch {
    // ignore storage restrictions
  }
}

export async function isDeviceAuthSupported(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) {
    return false;
  }
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return false;
  } catch {
    return false;
  }
}

export async function registerDeviceAuth(
  citizenDocId: string,
  username: string
): Promise<{ ok: boolean; error?: string }> {
  const supported = await isDeviceAuthSupported();
  if (!supported) {
    return {
      ok: false,
      error:
        'Biometric / Device Screen Lock authentication is not available in this browser or preview frame. Install the standalone Civic Bank app on your phone or PC to enroll Device Auth.',
    };
  }

  try {
    const userIdBytes = new TextEncoder().encode(citizenDocId.toUpperCase());
    const userIdBuf = new Uint8Array(new ArrayBuffer(userIdBytes.length));
    userIdBuf.set(userIdBytes);

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: {
          name: 'Civic Bank & UPI',
        },
        user: {
          id: userIdBuf,
          name: `${username} (${citizenDocId})`,
          displayName: username,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!cred || !cred.rawId) {
      return { ok: false, error: 'Device Auth enrollment was cancelled.' };
    }

    const encodedId = toBase64Url(new Uint8Array(cred.rawId));
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`, encodedId);
    } catch {
      return { ok: false, error: 'Unable to store Device Auth credential on this browser.' };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Device Auth enrollment failed.';
    if (msg.toLowerCase().includes('notallowederror') || msg.toLowerCase().includes('cancel')) {
      return {
        ok: false,
        error:
          'Device Auth was cancelled or blocked by this frame. Open or install the standalone Civic Bank app directly to use Face ID, Touch ID, Windows Hello, or Device PIN.',
      };
    }
    return { ok: false, error: msg };
  }
}

export async function verifyDeviceAuth(
  citizenDocId: string
): Promise<{ ok: boolean; error?: string }> {
  let storedId: string | null = null;
  try {
    storedId = localStorage.getItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`);
  } catch {
    storedId = null;
  }

  if (!storedId) {
    return {
      ok: false,
      error: 'Device Auth is not enrolled on this device yet. Unlock with your PIN and enable Device Auth in Security.',
    };
  }

  const supported = await isDeviceAuthSupported();
  if (!supported) {
    return {
      ok: false,
      error: 'Device Auth is unavailable in this browser. Please enter your numeric PIN instead.',
    };
  }

  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        allowCredentials: [
          {
            id: fromBase64Url(storedId),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    if (!assertion) {
      return { ok: false, error: 'Device authentication was cancelled.' };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Device authentication failed.';
    if (msg.toLowerCase().includes('notallowed') || msg.toLowerCase().includes('cancel')) {
      return { ok: false, error: 'Device authentication was cancelled. You can use your PIN instead.' };
    }
    return { ok: false, error: msg };
  }
}
