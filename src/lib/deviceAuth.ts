/**
 * Device Auth (WebAuthn Platform Authenticator — Touch ID, Face ID, Windows Hello,
 * Android Biometrics / Device Screen Lock), Auto-Prompt preferences,
 * CZ Login Passkeys (discoverable + credential-targeted WebAuthn with WebCrypto verification),
 * and numeric PIN validation utilities.
 */

import { Citizen, CitizenPasskey, StaffRecord } from '../types/civic';

const STORAGE_PREFIX = 'civic_webauthn_cred_v1_';
const AUTO_DEVICE_AUTH_KEY = 'civic_auto_device_auth_v1';

const VALID_TRANSPORTS = new Set<AuthenticatorTransport>([
  'ble',
  'hybrid',
  'internal',
  'nfc',
  'usb',
]);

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

function normalizeTransports(transports?: string[]): AuthenticatorTransport[] | undefined {
  if (!transports || transports.length === 0) return undefined;
  const filtered = transports.filter((t): t is AuthenticatorTransport =>
    VALID_TRANSPORTS.has(t as AuthenticatorTransport)
  );
  return filtered.length > 0 ? filtered : undefined;
}

/**
 * Convert an ASN.1 DER-encoded ECDSA signature into raw IEEE P1363 (r || s)
 * format required by WebCrypto SubtleCrypto.verify().
 */
function derToP1363(der: Uint8Array, componentLen = 32): Uint8Array<ArrayBuffer> | null {
  if (der.length < 8 || der[0] !== 0x30) return null;
  let offset = 1;
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 2 || offset + lenBytes > der.length) return null;
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) {
      seqLen = (seqLen << 8) | der[offset++];
    }
  }
  if (offset + seqLen > der.length) return null;

  const readInt = (): Uint8Array | null => {
    if (offset >= der.length || der[offset++] !== 0x02) return null;
    if (offset >= der.length) return null;
    let len = der[offset++];
    if (len & 0x80) {
      const lenBytes = len & 0x7f;
      if (lenBytes === 0 || lenBytes > 2 || offset + lenBytes > der.length) return null;
      len = 0;
      for (let i = 0; i < lenBytes; i++) {
        len = (len << 8) | der[offset++];
      }
    }
    if (offset + len > der.length) return null;
    let slice = der.subarray(offset, offset + len);
    offset += len;
    while (slice.length > componentLen && slice[0] === 0x00) {
      slice = slice.subarray(1);
    }
    if (slice.length > componentLen) return null;
    const padded = new Uint8Array(componentLen);
    padded.set(slice, componentLen - slice.length);
    return padded;
  };

  const r = readInt();
  const s = readInt();
  if (!r || !s) return null;

  const out = new Uint8Array(new ArrayBuffer(componentLen * 2));
  out.set(r, 0);
  out.set(s, componentLen);
  return out;
}

async function verifyWebAuthnAssertion(
  assertion: PublicKeyCredential,
  expectedChallengeB64: string,
  passkey?: CitizenPasskey
): Promise<{ ok: boolean; error?: string }> {
  const response = assertion.response as AuthenticatorAssertionResponse | null;
  if (!response || !response.clientDataJSON || !response.authenticatorData || !response.signature) {
    return { ok: false, error: 'Authenticator returned an incomplete assertion.' };
  }

  // 1. Validate clientDataJSON (type, challenge, origin)
  try {
    const clientDataText = new TextDecoder().decode(response.clientDataJSON);
    const clientData = JSON.parse(clientDataText) as {
      type?: string;
      challenge?: string;
      origin?: string;
    };
    if (clientData.type !== 'webauthn.get') {
      return { ok: false, error: 'Invalid WebAuthn assertion type.' };
    }
    if (clientData.challenge !== expectedChallengeB64) {
      return { ok: false, error: 'Passkey challenge mismatch. Please retry.' };
    }
    if (
      typeof window !== 'undefined' &&
      clientData.origin &&
      clientData.origin !== window.location.origin
    ) {
      return { ok: false, error: 'Passkey origin mismatch.' };
    }
  } catch {
    return { ok: false, error: 'Could not validate authenticator client data.' };
  }

  // 2. Validate authenticatorData length & User Present flag
  const authData = new Uint8Array(response.authenticatorData);
  if (authData.length < 37) {
    return { ok: false, error: 'Invalid authenticator data length.' };
  }
  const flags = authData[32];
  if ((flags & 0x01) === 0) {
    return { ok: false, error: 'User presence was not confirmed by the authenticator.' };
  }

  // 3. Cryptographic signature verification whenever SPKI public key is stored
  if (passkey?.publicKeySpki && typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const clientDataHash = new Uint8Array(
        await crypto.subtle.digest('SHA-256', response.clientDataJSON)
      );
      const signedData = new Uint8Array(new ArrayBuffer(authData.length + clientDataHash.length));
      signedData.set(authData, 0);
      signedData.set(clientDataHash, authData.length);

      const spkiBytes = fromBase64Url(passkey.publicKeySpki);
      const rawSig = new Uint8Array(response.signature);
      const alg = passkey.algorithm ?? -7;

      if (alg === -257) {
        const key = await crypto.subtle.importKey(
          'spki',
          spkiBytes,
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
          false,
          ['verify']
        );
        const valid = await crypto.subtle.verify(
          { name: 'RSASSA-PKCS1-v1_5' },
          key,
          rawSig,
          signedData
        );
        if (!valid) {
          return { ok: false, error: 'Passkey cryptographic signature verification failed.' };
        }
      } else if (alg === -7) {
        const p1363Sig = derToP1363(rawSig, 32);
        if (!p1363Sig) {
          return { ok: false, error: 'Malformed ECDSA signature from authenticator.' };
        }
        const key = await crypto.subtle.importKey(
          'spki',
          spkiBytes,
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify']
        );
        const valid = await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          p1363Sig,
          signedData
        );
        if (!valid) {
          return { ok: false, error: 'Passkey cryptographic signature verification failed.' };
        }
      }
    } catch {
      return { ok: false, error: 'Could not verify passkey cryptographic signature.' };
    }
  }

  return { ok: true };
}

export function isValidNumericPin(pin: string, minLen = 4, maxLen = 6): boolean {
  const clean = pin.trim();
  if (clean.length < minLen || clean.length > maxLen) return false;
  return /^\d+$/.test(clean);
}

/**
 * Auto-prompt preference for Device Auth (defaults to true so auth modals and
 * the Civic Bank lock screen automatically trigger Device Auth on open).
 */
export function isAutoDeviceAuthEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_DEVICE_AUTH_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoDeviceAuthEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTO_DEVICE_AUTH_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage restrictions
  }
}

export function hasLocalDeviceAuthCredential(citizenDocId: string): boolean {
  try {
    return Boolean(localStorage.getItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`));
  } catch {
    return false;
  }
}

export function hasAnyDeviceAuthCredential(
  citizenDocId: string,
  passkeys?: CitizenPasskey[]
): boolean {
  return hasLocalDeviceAuthCredential(citizenDocId) || Boolean(passkeys && passkeys.length > 0);
}

export function clearLocalDeviceAuthCredential(citizenDocId: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`);
  } catch {
    // ignore storage restrictions
  }
}

export function isPasskeySupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials)
  );
}

export async function isConditionalPasskeySupported(): Promise<boolean> {
  if (!isPasskeySupported()) return false;
  try {
    const pkc = window.PublicKeyCredential as unknown as {
      isConditionalMediationAvailable?: () => Promise<boolean>;
    };
    if (typeof pkc.isConditionalMediationAvailable === 'function') {
      return await pkc.isConditionalMediationAvailable();
    }
    return false;
  } catch {
    return false;
  }
}

export async function isDeviceAuthSupported(): Promise<boolean> {
  if (!isPasskeySupported()) {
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

export function detectDefaultPasskeyLabel(): string {
  if (typeof navigator === 'undefined') return 'Civic Passkey';
  const ua = navigator.userAgent || '';
  let os = 'Device';
  if (/iPhone/i.test(ua)) os = 'iPhone';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
  else if (/Windows/i.test(ua)) os = 'Windows PC';
  else if (/CrOS/i.test(ua)) os = 'Chromebook';
  else if (/Linux/i.test(ua)) os = 'Linux PC';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  return `${os} · ${browser}`;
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
    if (msg.toLowerCase().includes('notallowed') || msg.toLowerCase().includes('cancel')) {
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
  citizenDocId: string,
  passkeys?: CitizenPasskey[]
): Promise<{ ok: boolean; error?: string; cancelled?: boolean }> {
  let storedId: string | null = null;
  try {
    storedId = localStorage.getItem(`${STORAGE_PREFIX}${citizenDocId.toUpperCase()}`);
  } catch {
    storedId = null;
  }

  const allowCredentials: PublicKeyCredentialDescriptor[] = [];
  const seen = new Set<string>();

  if (storedId) {
    seen.add(storedId);
    allowCredentials.push({
      id: fromBase64Url(storedId),
      type: 'public-key',
    });
  }

  for (const pk of passkeys || []) {
    if (pk.id && !seen.has(pk.id)) {
      seen.add(pk.id);
      const transports = normalizeTransports(pk.transports);
      allowCredentials.push({
        id: fromBase64Url(pk.id),
        type: 'public-key',
        ...(transports ? { transports } : {}),
      });
    }
  }

  if (allowCredentials.length === 0) {
    return {
      ok: false,
      error:
        'Device Auth is not enrolled on this device yet. Unlock with your PIN and enable Device Auth in Security.',
    };
  }

  if (!isPasskeySupported()) {
    return {
      ok: false,
      error: 'Device Auth is unavailable in this browser. Please enter your numeric PIN instead.',
    };
  }

  const challenge = randomChallenge();
  const expectedChallengeB64 = toBase64Url(challenge);

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials,
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion || !assertion.rawId) {
      return { ok: false, cancelled: true, error: 'Device authentication was cancelled.' };
    }

    const assertionId = toBase64Url(new Uint8Array(assertion.rawId));
    const matchedPasskey = (passkeys || []).find((pk) => pk.id === assertionId);
    const verified = await verifyWebAuthnAssertion(assertion, expectedChallengeB64, matchedPasskey);
    if (!verified.ok) {
      return { ok: false, error: verified.error || 'Device authentication could not be verified.' };
    }
    return { ok: true };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Device authentication failed.';
    const lower = `${name} ${msg}`.toLowerCase();
    if (
      lower.includes('notallowed') ||
      lower.includes('abort') ||
      lower.includes('cancel')
    ) {
      return {
        ok: false,
        cancelled: true,
        error: 'Device authentication was cancelled. Tap Device Auth to retry or enter your PIN.',
      };
    }
    return { ok: false, error: msg };
  }
}

/**
 * Register a WebAuthn Passkey for 1-tap CZ Portal & Civic Bank sign-in.
 * Creates a discoverable (resident) passkey when supported so citizens can sign
 * in without even typing their CZ ID.
 */
export async function registerCitizenPasskey(
  citizenDocId: string,
  username: string,
  customLabel?: string,
  existingPasskeys: CitizenPasskey[] = []
): Promise<{ ok: boolean; passkey?: CitizenPasskey; error?: string }> {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      error:
        'Passkeys (WebAuthn) are not supported in this browser or frame. Open or install the standalone CZ Portal or Civic Bank app to register a Passkey.',
    };
  }

  const cleanDocId = citizenDocId.trim().toUpperCase();
  const userIdBytes = new TextEncoder().encode(cleanDocId);
  const userIdBuf = new Uint8Array(new ArrayBuffer(userIdBytes.length));
  userIdBuf.set(userIdBytes);

  const excludeCredentials: PublicKeyCredentialDescriptor[] = existingPasskeys
    .filter((pk) => Boolean(pk.id))
    .map((pk) => {
      const transports = normalizeTransports(pk.transports);
      return {
        id: fromBase64Url(pk.id),
        type: 'public-key' as const,
        ...(transports ? { transports } : {}),
      };
    });

  const createWithResidentMode = async (
    residentKey: ResidentKeyRequirement
  ): Promise<PublicKeyCredential | null> => {
    return (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: {
          name: 'Federal Civic Registry (CZ)',
        },
        user: {
          id: userIdBuf,
          name: `${username} (${cleanDocId})`,
          displayName: `${username} · ${cleanDocId}`,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        excludeCredentials,
        authenticatorSelection: {
          residentKey,
          requireResidentKey: residentKey === 'required',
          userVerification: 'required',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;
  };

  let cred: PublicKeyCredential | null = null;
  try {
    try {
      cred = await createWithResidentMode('required');
    } catch (firstErr) {
      const name = firstErr instanceof DOMException ? firstErr.name : '';
      if (name === 'NotSupportedError' || name === 'ConstraintError') {
        cred = await createWithResidentMode('preferred');
      } else {
        throw firstErr;
      }
    }
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Passkey registration failed.';
    if (name === 'InvalidStateError') {
      return {
        ok: false,
        error: 'A Passkey from this authenticator is already registered for your CZ account.',
      };
    }
    if (
      name === 'NotAllowedError' ||
      msg.toLowerCase().includes('notallowed') ||
      msg.toLowerCase().includes('cancel')
    ) {
      return {
        ok: false,
        error:
          'Passkey creation was cancelled or blocked by this preview frame. Open or install the standalone CZ Portal / Civic Bank app directly to save a Passkey.',
      };
    }
    return { ok: false, error: msg };
  }

  if (!cred || !cred.rawId) {
    return { ok: false, error: 'Passkey creation was cancelled.' };
  }

  const encodedId = toBase64Url(new Uint8Array(cred.rawId));
  const attResp = cred.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
    getTransports?: () => string[];
  };

  let publicKeySpki: string | undefined;
  try {
    const spki = typeof attResp.getPublicKey === 'function' ? attResp.getPublicKey() : null;
    if (spki && spki.byteLength > 0) {
      publicKeySpki = toBase64Url(new Uint8Array(spki));
    }
  } catch {
    publicKeySpki = undefined;
  }

  let algorithm: number | undefined;
  try {
    if (typeof attResp.getPublicKeyAlgorithm === 'function') {
      algorithm = attResp.getPublicKeyAlgorithm();
    }
  } catch {
    algorithm = undefined;
  }

  let transports: string[] | undefined;
  try {
    if (typeof attResp.getTransports === 'function') {
      const rawTransports = attResp.getTransports();
      if (Array.isArray(rawTransports) && rawTransports.length > 0) {
        transports = rawTransports.slice(0, 6);
      }
    }
  } catch {
    transports = undefined;
  }

  const finalLabel = (customLabel || detectDefaultPasskeyLabel()).trim().slice(0, 60) || 'Civic Passkey';
  const passkey: CitizenPasskey = {
    id: encodedId,
    label: finalLabel,
    ...(publicKeySpki ? { publicKeySpki } : {}),
    ...(typeof algorithm === 'number' ? { algorithm } : {}),
    ...(transports ? { transports } : {}),
    createdAt: new Date().toISOString(),
  };

  return { ok: true, passkey };
}

/**
 * Authenticate a Citizen (CZ) using a registered WebAuthn Passkey.
 * - When `targetCitizen` is provided, scopes `allowCredentials` to that citizen's passkeys.
 * - When `targetCitizen` is omitted, uses discoverable Passkey login (or Conditional UI).
 * - Validates clientDataJSON challenge/origin, UP flag, and cryptographic signature.
 */
export async function authenticateCitizenPasskey(
  citizens: Citizen[],
  options?: {
    targetCitizen?: Citizen;
    conditional?: boolean;
    signal?: AbortSignal;
  }
): Promise<{
  ok: boolean;
  citizen?: Citizen;
  passkey?: CitizenPasskey;
  error?: string;
  cancelled?: boolean;
}> {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      error:
        'Passkeys are not supported in this browser. Sign in with your CZ ID and Private Password instead.',
    };
  }

  const target = options?.targetCitizen;
  let allowCredentials: PublicKeyCredentialDescriptor[] | undefined;

  if (target) {
    const pks = target.passkeys || [];
    if (pks.length === 0) {
      return {
        ok: false,
        error: `No Passkey is registered for ${target.username} (${target.docId}) yet. Sign in with your password first and add a Passkey in My Citizen ID.`,
      };
    }
    allowCredentials = pks.map((pk) => {
      const transports = normalizeTransports(pk.transports);
      return {
        id: fromBase64Url(pk.id),
        type: 'public-key' as const,
        ...(transports ? { transports } : {}),
      };
    });
  }

  const challenge = randomChallenge();
  const expectedChallengeB64 = toBase64Url(challenge);

  try {
    const getOptions: CredentialRequestOptions = {
      publicKey: {
        challenge,
        ...(allowCredentials ? { allowCredentials } : {}),
        userVerification: 'required',
        timeout: 60000,
      },
      ...(options?.conditional ? { mediation: 'conditional' as CredentialMediationRequirement } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    };

    const assertion = (await navigator.credentials.get(getOptions)) as PublicKeyCredential | null;
    if (!assertion || !assertion.rawId) {
      return { ok: false, cancelled: true, error: 'Passkey sign-in was cancelled.' };
    }

    const assertionId = toBase64Url(new Uint8Array(assertion.rawId));
    const resp = assertion.response as AuthenticatorAssertionResponse;
    let userHandleDocId = '';
    if (resp.userHandle && resp.userHandle.byteLength > 0) {
      try {
        userHandleDocId = new TextDecoder().decode(resp.userHandle).trim().toUpperCase();
      } catch {
        userHandleDocId = '';
      }
    }

    // Match registered passkey strictly against Firestore citizens list (revoked passkeys are rejected)
    let matchedCitizen: Citizen | undefined;
    let matchedPasskey: CitizenPasskey | undefined;

    const searchPool = target ? [target] : citizens;
    for (const c of searchPool) {
      const found = (c.passkeys || []).find((pk) => pk.id === assertionId);
      if (found) {
        if (userHandleDocId && userHandleDocId !== c.docId.toUpperCase()) {
          continue;
        }
        matchedCitizen = c;
        matchedPasskey = found;
        break;
      }
    }

    if (!matchedCitizen || !matchedPasskey) {
      return {
        ok: false,
        error:
          'This Passkey is not linked to an active Citizen ID (CZ) in this registry (it may have been removed).',
      };
    }

    if (matchedCitizen.approvalStatus === 'Declined') {
      return {
        ok: false,
        error: 'This Citizen ID application was declined by the government.',
      };
    }

    const verified = await verifyWebAuthnAssertion(assertion, expectedChallengeB64, matchedPasskey);
    if (!verified.ok) {
      return { ok: false, error: verified.error || 'Passkey verification failed.' };
    }

    return { ok: true, citizen: matchedCitizen, passkey: matchedPasskey };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Passkey authentication failed.';
    const lower = `${name} ${msg}`.toLowerCase();
    if (
      lower.includes('notallowed') ||
      lower.includes('abort') ||
      lower.includes('cancel')
    ) {
      return {
        ok: false,
        cancelled: true,
        error:
          'Passkey prompt was cancelled or no matching Passkey was found on this device.',
      };
    }
    return { ok: false, error: msg };
  }
}

/**
 * Register a WebAuthn Passkey dedicated to a Gov Worker account.
 * Uses the `WORKER:<DOC_ID>` userHandle prefix so worker passkeys stay
 * cleanly separated from Citizen (CZ) passkeys on the same device.
 */
export async function registerWorkerPasskey(
  workerDocId: string,
  displayName: string,
  customLabel?: string,
  existingPasskeys: CitizenPasskey[] = []
): Promise<{ ok: boolean; passkey?: CitizenPasskey; error?: string }> {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      error:
        'Passkeys (WebAuthn) are not supported in this browser or frame. Open or install the standalone Gov Worker app to register a Passkey.',
    };
  }

  const cleanDocId = workerDocId.trim().toUpperCase();
  const userIdBytes = new TextEncoder().encode(`WORKER:${cleanDocId}`);
  const userIdBuf = new Uint8Array(new ArrayBuffer(userIdBytes.length));
  userIdBuf.set(userIdBytes);

  const excludeCredentials: PublicKeyCredentialDescriptor[] = existingPasskeys
    .filter((pk) => Boolean(pk.id))
    .map((pk) => {
      const transports = normalizeTransports(pk.transports);
      return {
        id: fromBase64Url(pk.id),
        type: 'public-key' as const,
        ...(transports ? { transports } : {}),
      };
    });

  const createWithResidentMode = async (
    residentKey: ResidentKeyRequirement
  ): Promise<PublicKeyCredential | null> => {
    return (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: {
          name: 'Gov Worker Terminal',
        },
        user: {
          id: userIdBuf,
          name: `WORK:${displayName} (${cleanDocId})`,
          displayName: `${displayName} · Gov Worker (${cleanDocId})`,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        excludeCredentials,
        authenticatorSelection: {
          residentKey,
          requireResidentKey: residentKey === 'required',
          userVerification: 'required',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;
  };

  let cred: PublicKeyCredential | null = null;
  try {
    try {
      cred = await createWithResidentMode('required');
    } catch (firstErr) {
      const name = firstErr instanceof DOMException ? firstErr.name : '';
      if (name === 'NotSupportedError' || name === 'ConstraintError') {
        cred = await createWithResidentMode('preferred');
      } else {
        throw firstErr;
      }
    }
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Gov Worker Passkey registration failed.';
    if (name === 'InvalidStateError') {
      return {
        ok: false,
        error: 'A Passkey from this authenticator is already registered for this Gov Worker account.',
      };
    }
    if (
      name === 'NotAllowedError' ||
      msg.toLowerCase().includes('notallowed') ||
      msg.toLowerCase().includes('cancel')
    ) {
      return {
        ok: false,
        error:
          'Passkey creation was cancelled or blocked by this preview frame. Open or install the standalone Gov Worker app directly to save a Passkey.',
      };
    }
    return { ok: false, error: msg };
  }

  if (!cred || !cred.rawId) {
    return { ok: false, error: 'Passkey creation was cancelled.' };
  }

  const encodedId = toBase64Url(new Uint8Array(cred.rawId));
  const attResp = cred.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
    getTransports?: () => string[];
  };

  let publicKeySpki: string | undefined;
  try {
    const spki = typeof attResp.getPublicKey === 'function' ? attResp.getPublicKey() : null;
    if (spki && spki.byteLength > 0) {
      publicKeySpki = toBase64Url(new Uint8Array(spki));
    }
  } catch {
    publicKeySpki = undefined;
  }

  let algorithm: number | undefined;
  try {
    if (typeof attResp.getPublicKeyAlgorithm === 'function') {
      algorithm = attResp.getPublicKeyAlgorithm();
    }
  } catch {
    algorithm = undefined;
  }

  let transports: string[] | undefined;
  try {
    if (typeof attResp.getTransports === 'function') {
      const rawTransports = attResp.getTransports();
      if (Array.isArray(rawTransports) && rawTransports.length > 0) {
        transports = rawTransports.slice(0, 6);
      }
    }
  } catch {
    transports = undefined;
  }

  const finalLabel =
    (customLabel || `${detectDefaultPasskeyLabel()} (Work)`).trim().slice(0, 60) ||
    'Gov Worker Passkey';
  const passkey: CitizenPasskey = {
    id: encodedId,
    label: finalLabel,
    ...(publicKeySpki ? { publicKeySpki } : {}),
    ...(typeof algorithm === 'number' ? { algorithm } : {}),
    ...(transports ? { transports } : {}),
    createdAt: new Date().toISOString(),
  };

  return { ok: true, passkey };
}

/**
 * Authenticate a Gov Worker using a registered Gov Worker WebAuthn Passkey.
 * Matches strictly against active `kind === 'worker'` StaffRecords and validates
 * `WORKER:<DOC_ID>` userHandle, challenge, origin, UP flag, and signature.
 */
export async function authenticateWorkerPasskey(
  workers: StaffRecord[],
  options?: {
    targetWorker?: StaffRecord;
  }
): Promise<{
  ok: boolean;
  worker?: StaffRecord;
  passkey?: CitizenPasskey;
  error?: string;
  cancelled?: boolean;
}> {
  if (!isPasskeySupported()) {
    return {
      ok: false,
      error: 'Passkeys are not supported in this browser. Sign in with your PIN or linked CZ instead.',
    };
  }

  const activeWorkers = workers.filter((w) => w.kind === 'worker' && w.active);
  const target = options?.targetWorker;
  let allowCredentials: PublicKeyCredentialDescriptor[] | undefined;

  if (target) {
    const pks = target.passkeys || [];
    if (pks.length === 0) {
      return {
        ok: false,
        error: `No Gov Worker Passkey is registered for ${target.officialMark} yet. Sign in first and add a Worker Passkey.`,
      };
    }
    allowCredentials = pks.map((pk) => {
      const transports = normalizeTransports(pk.transports);
      return {
        id: fromBase64Url(pk.id),
        type: 'public-key' as const,
        ...(transports ? { transports } : {}),
      };
    });
  }

  const challenge = randomChallenge();
  const expectedChallengeB64 = toBase64Url(challenge);

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        ...(allowCredentials ? { allowCredentials } : {}),
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion || !assertion.rawId) {
      return { ok: false, cancelled: true, error: 'Worker Passkey sign-in was cancelled.' };
    }

    const assertionId = toBase64Url(new Uint8Array(assertion.rawId));
    const resp = assertion.response as AuthenticatorAssertionResponse;
    let userHandle = '';
    if (resp.userHandle && resp.userHandle.byteLength > 0) {
      try {
        userHandle = new TextDecoder().decode(resp.userHandle).trim().toUpperCase();
      } catch {
        userHandle = '';
      }
    }

    let matchedWorker: StaffRecord | undefined;
    let matchedPasskey: CitizenPasskey | undefined;

    const searchPool = target ? [target] : activeWorkers;
    for (const w of searchPool) {
      const found = (w.passkeys || []).find((pk) => pk.id === assertionId);
      if (found) {
        const expectedHandle = `WORKER:${w.docId.toUpperCase()}`;
        if (userHandle && userHandle !== expectedHandle && userHandle !== w.docId.toUpperCase()) {
          continue;
        }
        matchedWorker = w;
        matchedPasskey = found;
        break;
      }
    }

    if (!matchedWorker || !matchedPasskey) {
      return {
        ok: false,
        error:
          'This Passkey is not registered to an active Gov Worker account. Use "Sign in with CZ Passkey" if this is a Citizen passkey.',
      };
    }

    if (!matchedWorker.active) {
      return { ok: false, error: 'This Gov Worker account is currently inactive.' };
    }

    const verified = await verifyWebAuthnAssertion(assertion, expectedChallengeB64, matchedPasskey);
    if (!verified.ok) {
      return { ok: false, error: verified.error || 'Worker Passkey verification failed.' };
    }

    return { ok: true, worker: matchedWorker, passkey: matchedPasskey };
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    const msg = err instanceof Error ? err.message : 'Worker Passkey authentication failed.';
    const lower = `${name} ${msg}`.toLowerCase();
    if (
      lower.includes('notallowed') ||
      lower.includes('abort') ||
      lower.includes('cancel')
    ) {
      return {
        ok: false,
        cancelled: true,
        error: 'Passkey prompt was cancelled or no matching Gov Worker Passkey was found on this device.',
      };
    }
    return { ok: false, error: msg };
  }
}
