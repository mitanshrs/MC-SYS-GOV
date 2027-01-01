import type {
  ChatEncryptionLabel,
  ChatEncryptionMode,
  ChatEncryptionTier,
  CitizenDeviceKeyEntry,
  CivicMessage,
  CivicMessagePhoto,
  CivicMessageShare,
  CivicMessageTx,
} from '../types/civic';
import type { ExportedDevicePhoto } from './devicePhotoStore';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const DEVICE_KEY_STORAGE_PREFIX = 'civic_device_chat_key_';
export const DEVICE_ID_STORAGE_KEY = 'civic_chat_local_device_id_v1';
export const LOCAL_ARCHIVE_STORAGE_PREFIX = 'civic_chat_archive_';
export const CHAT_KEY_MODE_STORAGE_PREFIX = 'civic_chat_enc_mode_';
export const MAX_REGISTERED_DEVICES = 10;

export interface StoredChatKeyPair {
  citizenDocId: string;
  deviceId?: string;
  deviceLabel?: string;
  publicKeyJwk: string;
  privateKeyJwk: string;
  createdAtIso: string;
  fingerprint: string;
}

export interface DecryptedMessagePayload {
  text?: string;
  sharedItem?: CivicMessageShare;
  txInfo?: CivicMessageTx;
  photoInfo?: CivicMessagePhoto;
}

export interface RecipientKeyInfo {
  czDocId: string;
  czPublicKeyJwk?: string;
  devicePublicKeyJwk?: string;
  deviceKeys?: CitizenDeviceKeyEntry[];
  preferredMode?: ChatEncryptionMode;
}

export interface EncryptedEnvelopeResult {
  encrypted: true;
  encryptionMode: ChatEncryptionTier;
  encryptionLabel: ChatEncryptionLabel;
  ciphertext: string;
  iv: string;
  wrappedKeys: Record<string, string>;
  wrappedParticipantCount: number;
  skippedCitizenDocIds: string[];
  upgradeToPlusPending?: boolean;
}

export type DecryptResult =
  | { ok: true; payload: DecryptedMessagePayload }
  | {
      ok: false;
      reason: 'missing_device_key' | 'missing_cz_key' | 'no_wrapped_key' | 'decrypt_failed';
    };

export interface DeviceTransferBundleV2 {
  format: 'civic-device-transfer-v1' | 'civic-device-transfer-v2';
  exportedAtIso: string;
  citizenDocId: string;
  deviceKeyOnly: true;
  deviceId?: string;
  deviceLabel?: string;
  passphraseProtected: boolean;
  publicKeyJwk: string;
  fingerprint: string;
  /** Plain JWK string when passphraseProtected is false */
  privateKeyJwk?: string;
  /** PBKDF2 + AES-GCM encrypted privateKeyJwk when passphraseProtected is true */
  encryptedPrivateKey?: {
    salt: string;
    iv: string;
    ciphertext: string;
    iterations: number;
  };
  /** Optional encrypted message archive exported with the key */
  messages?: CivicMessage[];
  /** Optional local on-device direct P2P photos (exported strictly inside this local file) */
  photos?: ExportedDevicePhoto[];
}

export type DeviceTransferBundleV1 = DeviceTransferBundleV2;

export function getOrCreateLocalDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^dev_[a-zA-Z0-9_-]{6,32}$/.test(existing)) return existing;
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    const id = `dev_${Date.now().toString(36)}_${rand}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
    return id;
  } catch {
    return `dev_temp_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  }
}

export function getDefaultDeviceLabel(deviceId: string): string {
  const short = deviceId.slice(-4).toUpperCase();
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) return `iPhone (${short})`;
    if (/iPad/i.test(ua)) return `iPad (${short})`;
    if (/Android/i.test(ua)) return `Android (${short})`;
    if (/Mac/i.test(ua)) return `Mac (${short})`;
    if (/Windows/i.test(ua)) return `Windows (${short})`;
    if (/Linux/i.test(ua)) return `Linux (${short})`;
  }
  return `Device (${short})`;
}

export function getEffectiveDeviceKeys(info: {
  deviceKeys?: CitizenDeviceKeyEntry[];
  devicePublicKeyJwk?: string;
  fingerprint?: string;
}): CitizenDeviceKeyEntry[] {
  const list: CitizenDeviceKeyEntry[] = [];
  const seenPubs = new Set<string>();
  for (const entry of info.deviceKeys || []) {
    if (
      entry &&
      entry.deviceId &&
      entry.publicKeyJwk &&
      isValidRsaJwkString(entry.publicKeyJwk, false) &&
      !seenPubs.has(entry.publicKeyJwk)
    ) {
      seenPubs.add(entry.publicKeyJwk);
      list.push(entry);
    }
  }
  if (
    info.devicePublicKeyJwk &&
    isValidRsaJwkString(info.devicePublicKeyJwk, false) &&
    !seenPubs.has(info.devicePublicKeyJwk)
  ) {
    list.push({
      deviceId: 'legacy',
      label: 'Primary Device',
      publicKeyJwk: info.devicePublicKeyJwk,
      fingerprint: info.fingerprint || 'LEGACY-KEY',
      updatedAt: '',
    });
  }
  return list.slice(0, MAX_REGISTERED_DEVICES);
}

export function mergeCitizenDeviceKeyEntry(
  existing: CitizenDeviceKeyEntry[] | undefined,
  entry: CitizenDeviceKeyEntry
): CitizenDeviceKeyEntry[] {
  const filtered = (existing || []).filter(
    (item) =>
      item &&
      item.deviceId &&
      item.deviceId !== entry.deviceId &&
      item.publicKeyJwk !== entry.publicKeyJwk
  );
  return [entry, ...filtered].slice(0, MAX_REGISTERED_DEVICES);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function computeKeyFingerprint(publicKeyJwk: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(publicKeyJwk));
    const hex = Array.from(new Uint8Array(digest))
      .slice(0, 6)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  } catch {
    return 'KEY-VERIFIED';
  }
}

export function isValidRsaJwkString(raw: string, requirePrivate: boolean): boolean {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return false;
    if (parsed.kty !== 'RSA') return false;
    if (typeof parsed.n !== 'string' || typeof parsed.e !== 'string') return false;
    if (requirePrivate && typeof parsed.d !== 'string') return false;
    return true;
  } catch {
    return false;
  }
}

export async function generateChatRsaKeyPair(citizenDocId: string): Promise<StoredChatKeyPair> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['encrypt', 'decrypt']
  );

  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicKeyJwk = JSON.stringify(pubJwk);
  const privateKeyJwk = JSON.stringify(privJwk);
  const fingerprint = await computeKeyFingerprint(publicKeyJwk);

  return {
    citizenDocId: citizenDocId.trim().toUpperCase(),
    publicKeyJwk,
    privateKeyJwk,
    createdAtIso: new Date().toISOString(),
    fingerprint,
  };
}

export async function importRsaPublicKey(publicKeyJwk: string): Promise<CryptoKey> {
  const jwk = JSON.parse(publicKeyJwk) as JsonWebKey;
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );
}

export async function importRsaPrivateKey(privateKeyJwk: string): Promise<CryptoKey> {
  const jwk = JSON.parse(privateKeyJwk) as JsonWebKey;
  return crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt']
  );
}

export function loadDeviceKeyPair(citizenDocId: string): StoredChatKeyPair | null {
  const key = `${DEVICE_KEY_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredChatKeyPair;
    if (
      !parsed ||
      !parsed.publicKeyJwk ||
      !parsed.privateKeyJwk ||
      !isValidRsaJwkString(parsed.publicKeyJwk, false) ||
      !isValidRsaJwkString(parsed.privateKeyJwk, true)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveDeviceKeyPair(pair: StoredChatKeyPair): void {
  const key = `${DEVICE_KEY_STORAGE_PREFIX}${pair.citizenDocId.trim().toUpperCase()}`;
  localStorage.setItem(key, JSON.stringify(pair));
}

export function removeDeviceKeyPair(citizenDocId: string): void {
  const key = `${DEVICE_KEY_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function loadLocalPreferredEncMode(citizenDocId: string): ChatEncryptionMode | null {
  try {
    const raw = localStorage.getItem(`${CHAT_KEY_MODE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`);
    if (raw === 'none' || raw === 'device' || raw === 'cz') return raw;
    return null;
  } catch {
    return null;
  }
}

export function saveLocalPreferredEncMode(citizenDocId: string, mode: ChatEncryptionMode): void {
  try {
    localStorage.setItem(`${CHAT_KEY_MODE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`, mode);
  } catch {
    // ignore
  }
}

export const CHAT_THREAD_MODE_STORAGE_PREFIX = 'civic_chat_thread_enc_modes_';

export function loadLocalThreadEncModes(citizenDocId: string): Record<string, ChatEncryptionMode> {
  try {
    const raw = localStorage.getItem(
      `${CHAT_THREAD_MODE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, ChatEncryptionMode> = {};
    for (const [tid, val] of Object.entries(parsed)) {
      if (val === 'none' || val === 'cz' || val === 'device') {
        out[tid] = val;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalThreadEncModes(
  citizenDocId: string,
  modes: Record<string, ChatEncryptionMode>
): void {
  try {
    localStorage.setItem(
      `${CHAT_THREAD_MODE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`,
      JSON.stringify(modes)
    );
  } catch {
    // ignore
  }
}

export function loadLocalMessageArchive(citizenDocId: string): CivicMessage[] {
  try {
    const raw = localStorage.getItem(`${LOCAL_ARCHIVE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CivicMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalMessageArchive(citizenDocId: string, messages: CivicMessage[]): void {
  try {
    const clean = messages.map((m) => ({
      ...m,
      createdAt: undefined,
      updatedAt: undefined,
    }));
    localStorage.setItem(
      `${LOCAL_ARCHIVE_STORAGE_PREFIX}${citizenDocId.trim().toUpperCase()}`,
      JSON.stringify(clean.slice(-500))
    );
  } catch {
    // storage quota exceeded — ignore gracefully
  }
}

export function mergeMessagesWithArchive(
  cloudMessages: CivicMessage[],
  archiveMessages: CivicMessage[]
): CivicMessage[] {
  if (archiveMessages.length === 0) return cloudMessages;
  const map = new Map<string, CivicMessage>();
  for (const m of archiveMessages) {
    if (m && m.id) map.set(m.id, m);
  }
  for (const m of cloudMessages) {
    if (!m || !m.id) continue;
    const prev = map.get(m.id);
    map.set(
      m.id,
      prev?.savedLocallyAfterPeerDelete
        ? { ...m, savedLocallyAfterPeerDelete: true }
        : m
    );
  }
  return Array.from(map.values());
}

/**
 * Encrypts a message payload with a fresh AES-GCM-256 key and wraps that key
 * for each participant:
 * - Normal (`cz`): wraps with each participant's CZ ID key (`cz:<b64>`).
 * - Plus (`device`):
 *   - On initial send (`forceDeviceOnly: false`): wraps with CZ ID keys first and marks
 *     `upgradeToPlusPending: true` so unread messages stay readable if the original device
 *     is lost. Once read and all device keys are ready, it is re-encrypted with `forceDeviceOnly: true`.
 *   - On conversion (`forceDeviceOnly: true`): wraps strictly with EVERY registered device key
 *     of every participant (`${cz}#${deviceId}` -> `device:<b64>`). Zero CZ keys remain.
 */
export async function encryptMessageEnvelope(opts: {
  payload: DecryptedMessagePayload;
  senderMode: ChatEncryptionMode;
  recipients: RecipientKeyInfo[];
  forceDeviceOnly?: boolean;
}): Promise<EncryptedEnvelopeResult | null> {
  const { payload, senderMode, recipients, forceDeviceOnly = false } = opts;
  if (senderMode === 'none' && !forceDeviceOnly) return null;

  const aesKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawAesBytes = new Uint8Array(await crypto.subtle.exportKey('raw', aesKey));
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const plaintextBytes = encoder.encode(JSON.stringify(payload));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(plaintextBytes)
  );

  const wrappedKeys: Record<string, string> = {};
  const skippedCitizenDocIds: string[] = [];
  let deviceWrapCount = 0;
  let czWrapCount = 0;
  let wrappedParticipantCount = 0;

  if (forceDeviceOnly) {
    // Strict multi-device Encryption+ conversion — ONLY device keys, NO CZ keys
    for (const rec of recipients) {
      const czId = rec.czDocId.trim().toUpperCase();
      if (!czId) continue;
      const devKeys = getEffectiveDeviceKeys({
        deviceKeys: rec.deviceKeys,
        devicePublicKeyJwk: rec.devicePublicKeyJwk,
      });
      if (devKeys.length === 0) {
        skippedCitizenDocIds.push(czId);
        continue;
      }
      let wrappedForRec = 0;
      for (const dk of devKeys) {
        try {
          const pubKey = await importRsaPublicKey(dk.publicKeyJwk);
          const wrappedBuf = await crypto.subtle.encrypt(
            { name: 'RSA-OAEP' },
            pubKey,
            toArrayBuffer(rawAesBytes)
          );
          const mapKey = dk.deviceId === 'legacy' ? czId : `${czId}#${dk.deviceId}`;
          wrappedKeys[mapKey] = `device:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
          deviceWrapCount += 1;
          wrappedForRec += 1;
        } catch {
          // skip unreadable device key
        }
      }
      if (wrappedForRec > 0) wrappedParticipantCount += 1;
      else skippedCitizenDocIds.push(czId);
    }

    if (deviceWrapCount === 0 || skippedCitizenDocIds.length > 0) return null;

    return {
      encrypted: true,
      encryptionMode: 'device',
      encryptionLabel: 'Using Encryption+',
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
      iv: bytesToBase64(iv),
      wrappedKeys,
      wrappedParticipantCount,
      skippedCitizenDocIds: [],
      upgradeToPlusPending: false,
    };
  }

  // Initial send: wrap with CZ keys first so unread messages remain readable if a device is lost.
  // If sender wants Plus (`device`), flag `upgradeToPlusPending: true` to convert after read!
  const wantsPlusUpgrade = senderMode === 'device';
  for (const rec of recipients) {
    const czId = rec.czDocId.trim().toUpperCase();
    if (!czId) continue;

    if (rec.czPublicKeyJwk && isValidRsaJwkString(rec.czPublicKeyJwk, false)) {
      try {
        const pubKey = await importRsaPublicKey(rec.czPublicKeyJwk);
        const wrappedBuf = await crypto.subtle.encrypt(
          { name: 'RSA-OAEP' },
          pubKey,
          toArrayBuffer(rawAesBytes)
        );
        wrappedKeys[czId] = `cz:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
        czWrapCount += 1;
        wrappedParticipantCount += 1;
        continue;
      } catch {
        // fall through to device keys only if CZ key fails
      }
    }

    // Fallback: if a participant has only device key(s) and no CZ key
    const devKeys = getEffectiveDeviceKeys({
      deviceKeys: rec.deviceKeys,
      devicePublicKeyJwk: rec.devicePublicKeyJwk,
    });
    let wrappedForRec = 0;
    for (const dk of devKeys) {
      try {
        const pubKey = await importRsaPublicKey(dk.publicKeyJwk);
        const wrappedBuf = await crypto.subtle.encrypt(
          { name: 'RSA-OAEP' },
          pubKey,
          toArrayBuffer(rawAesBytes)
        );
        const mapKey = dk.deviceId === 'legacy' ? czId : `${czId}#${dk.deviceId}`;
        wrappedKeys[mapKey] = `device:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
        deviceWrapCount += 1;
        wrappedForRec += 1;
      } catch {
        // skip
      }
    }
    if (wrappedForRec > 0) wrappedParticipantCount += 1;
    else skippedCitizenDocIds.push(czId);
  }

  if (wrappedParticipantCount === 0) return null;

  const isPureDevice = deviceWrapCount > 0 && czWrapCount === 0 && skippedCitizenDocIds.length === 0;
  return {
    encrypted: true,
    encryptionMode: isPureDevice ? 'device' : deviceWrapCount > 0 ? 'mixed' : 'cz',
    encryptionLabel: isPureDevice ? 'Using Encryption+' : 'Using Encryption',
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
    wrappedKeys,
    wrappedParticipantCount,
    skippedCitizenDocIds,
    upgradeToPlusPending: wantsPlusUpgrade && !isPureDevice,
  };
}

export async function decryptMessageEnvelope(opts: {
  message: CivicMessage;
  myCzDocId: string;
  myDeviceId?: string;
  myCzPrivateKey: CryptoKey | null;
  myDevicePrivateKey: CryptoKey | null;
}): Promise<DecryptResult> {
  const { message, myCzDocId, myDeviceId, myCzPrivateKey, myDevicePrivateKey } = opts;
  if (!message.encrypted || !message.ciphertext || !message.iv || !message.wrappedKeys) {
    return {
      ok: true,
      payload: {
        text: message.text,
        sharedItem: message.sharedItem,
        txInfo: message.txInfo,
        photoInfo: message.photoInfo,
      },
    };
  }

  const target = myCzDocId.trim().toUpperCase();
  const candidates: string[] = [];

  if (myDeviceId && message.wrappedKeys[`${target}#${myDeviceId}`]) {
    candidates.push(message.wrappedKeys[`${target}#${myDeviceId}`]);
  }
  if (message.wrappedKeys[target]) {
    candidates.push(message.wrappedKeys[target]);
  }
  for (const [k, v] of Object.entries(message.wrappedKeys)) {
    if (k.startsWith(`${target}#`) && typeof v === 'string' && !candidates.includes(v)) {
      candidates.push(v);
    }
  }

  if (candidates.length === 0) {
    return { ok: false, reason: 'no_wrapped_key' };
  }

  let sawMissingDeviceKey = false;
  let sawMissingCzKey = false;

  for (const entry of candidates) {
    if (!entry || typeof entry !== 'string') continue;
    const sepIdx = entry.indexOf(':');
    const keyKind = sepIdx > 0 ? entry.slice(0, sepIdx) : 'cz';
    const wrappedB64 = sepIdx > 0 ? entry.slice(sepIdx + 1) : entry;

    // Strict separation: device-wrapped Encryption+ keys NEVER decrypt with CZ key
    const privKey = keyKind === 'device' ? myDevicePrivateKey : myCzPrivateKey;
    if (!privKey) {
      if (keyKind === 'device') sawMissingDeviceKey = true;
      else sawMissingCzKey = true;
      continue;
    }

    try {
      const wrappedBytes = base64ToBytes(wrappedB64);
      const rawAesBuf = await crypto.subtle.decrypt(
        { name: 'RSA-OAEP' },
        privKey,
        toArrayBuffer(wrappedBytes)
      );
      const aesKey = await crypto.subtle.importKey(
        'raw',
        rawAesBuf,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );
      const ivBytes = base64ToBytes(message.iv);
      const cipherBytes = base64ToBytes(message.ciphertext);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(ivBytes) },
        aesKey,
        toArrayBuffer(cipherBytes)
      );
      const parsed = JSON.parse(decoder.decode(plainBuf)) as DecryptedMessagePayload;
      return { ok: true, payload: parsed };
    } catch {
      // try next candidate key (multi-device support)
    }
  }

  if (sawMissingDeviceKey) return { ok: false, reason: 'missing_device_key' };
  if (sawMissingCzKey) return { ok: false, reason: 'missing_cz_key' };
  return { ok: false, reason: 'decrypt_failed' };
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Builds a downloadable transfer bundle containing ONLY the device-stored key
 * (never the CZ key), plus optionally all messages and local on-device photos.
 */
export async function buildDeviceTransferBundle(opts: {
  deviceKeyPair: StoredChatKeyPair;
  includeMessages?: CivicMessage[];
  includePhotos?: ExportedDevicePhoto[];
  passphrase?: string;
}): Promise<DeviceTransferBundleV2> {
  const { deviceKeyPair, includeMessages, includePhotos, passphrase } = opts;
  const trimmedPass = (passphrase || '').trim();
  const base: DeviceTransferBundleV2 = {
    format: 'civic-device-transfer-v2',
    exportedAtIso: new Date().toISOString(),
    citizenDocId: deviceKeyPair.citizenDocId.trim().toUpperCase(),
    deviceKeyOnly: true,
    deviceId: deviceKeyPair.deviceId || getOrCreateLocalDeviceId(),
    deviceLabel: deviceKeyPair.deviceLabel,
    passphraseProtected: Boolean(trimmedPass),
    publicKeyJwk: deviceKeyPair.publicKeyJwk,
    fingerprint: deviceKeyPair.fingerprint,
  };

  if (trimmedPass) {
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    crypto.getRandomValues(salt);
    crypto.getRandomValues(iv);
    const iterations = 150000;
    const encKey = await derivePassphraseKey(trimmedPass, salt, iterations);
    const cipherBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      encKey,
      toArrayBuffer(encoder.encode(deviceKeyPair.privateKeyJwk))
    );
    base.encryptedPrivateKey = {
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      iterations,
    };
  } else {
    base.privateKeyJwk = deviceKeyPair.privateKeyJwk;
  }

  if (includeMessages && includeMessages.length > 0) {
    base.messages = includeMessages.map((m) => ({
      ...m,
      createdAt: undefined,
      updatedAt: undefined,
    }));
  }

  if (includePhotos && includePhotos.length > 0) {
    base.photos = includePhotos;
  }

  return base;
}

export async function parseDeviceTransferBundle(opts: {
  rawJson: string;
  passphrase?: string;
  expectedCitizenDocId?: string;
}): Promise<
  | {
      ok: true;
      keyPair: StoredChatKeyPair;
      messages: CivicMessage[];
      photos: ExportedDevicePhoto[];
      citizenMismatch: boolean;
    }
  | { ok: false; error: string; needsPassphrase?: boolean }
> {
  let parsed: Partial<DeviceTransferBundleV2>;
  try {
    parsed = JSON.parse(opts.rawJson) as Partial<DeviceTransferBundleV2>;
  } catch {
    return { ok: false, error: 'Invalid JSON file.' };
  }

  if (
    (parsed.format !== 'civic-device-transfer-v1' && parsed.format !== 'civic-device-transfer-v2') ||
    !parsed.publicKeyJwk ||
    !parsed.citizenDocId
  ) {
    return { ok: false, error: 'Not a valid Device Data backup file.' };
  }

  if (!isValidRsaJwkString(parsed.publicKeyJwk, false)) {
    return { ok: false, error: 'Backup public key is invalid.' };
  }

  let privateKeyJwk = '';
  if (parsed.passphraseProtected) {
    const pw = (opts.passphrase || '').trim();
    if (!pw) {
      return {
        ok: false,
        needsPassphrase: true,
        error: 'This backup is protected with a passphrase. Enter it to unlock.',
      };
    }
    const enc = parsed.encryptedPrivateKey;
    if (!enc || !enc.salt || !enc.iv || !enc.ciphertext || !enc.iterations) {
      return { ok: false, error: 'Encrypted key payload is incomplete.' };
    }
    try {
      const decKey = await derivePassphraseKey(pw, base64ToBytes(enc.salt), enc.iterations);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(enc.iv)) },
        decKey,
        toArrayBuffer(base64ToBytes(enc.ciphertext))
      );
      privateKeyJwk = decoder.decode(plainBuf);
    } catch {
      return { ok: false, error: 'Incorrect passphrase — could not decrypt key backup.' };
    }
  } else {
    privateKeyJwk = parsed.privateKeyJwk || '';
  }

  if (!isValidRsaJwkString(privateKeyJwk, true)) {
    return { ok: false, error: 'Backup private key is invalid or corrupted.' };
  }

  const targetCz = (opts.expectedCitizenDocId || parsed.citizenDocId).trim().toUpperCase();
  const citizenMismatch =
    Boolean(opts.expectedCitizenDocId) &&
    parsed.citizenDocId.trim().toUpperCase() !== targetCz;
  const fingerprint = parsed.fingerprint || (await computeKeyFingerprint(parsed.publicKeyJwk));
  const resolvedDeviceId = parsed.deviceId || getOrCreateLocalDeviceId();

  return {
    ok: true,
    keyPair: {
      citizenDocId: targetCz,
      deviceId: resolvedDeviceId,
      deviceLabel: parsed.deviceLabel || getDefaultDeviceLabel(resolvedDeviceId),
      publicKeyJwk: parsed.publicKeyJwk,
      privateKeyJwk,
      createdAtIso: parsed.exportedAtIso || new Date().toISOString(),
      fingerprint,
    },
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    photos: Array.isArray(parsed.photos) ? parsed.photos : [],
    citizenMismatch,
  };
}

export function triggerJsonDownload(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Computes a live chat encryption label preview for the active thread header. */
export function getThreadEncryptionPreview(
  myMode: ChatEncryptionMode,
  peerInfos: RecipientKeyInfo[]
): { label: ChatEncryptionLabel; tier: ChatEncryptionTier; ready: boolean; detail: string } {
  if (myMode === 'none') {
    return {
      label: 'Plain Text',
      tier: 'none',
      ready: true,
      detail: 'Encryption off — messages sent as plain text to database',
    };
  }

  if (peerInfos.length === 0) {
    return {
      label: myMode === 'device' ? 'Using Encryption+' : 'Using Encryption',
      tier: myMode,
      ready: false,
      detail: 'Keys initializing...',
    };
  }

  const allHaveDevice = peerInfos.every(
    (p) =>
      getEffectiveDeviceKeys({
        deviceKeys: p.deviceKeys,
        devicePublicKeyJwk: p.devicePublicKeyJwk,
      }).length > 0
  );
  const allHaveCz = peerInfos.every(
    (p) => Boolean(p.czPublicKeyJwk && isValidRsaJwkString(p.czPublicKeyJwk, false))
  );
  const allHaveAnyKey = peerInfos.every(
    (p) =>
      getEffectiveDeviceKeys({
        deviceKeys: p.deviceKeys,
        devicePublicKeyJwk: p.devicePublicKeyJwk,
      }).length > 0 ||
      Boolean(p.czPublicKeyJwk && isValidRsaJwkString(p.czPublicKeyJwk, false))
  );

  if (!allHaveAnyKey) {
    const missingCount = peerInfos.filter(
      (p) =>
        !p.czPublicKeyJwk &&
        getEffectiveDeviceKeys({
          deviceKeys: p.deviceKeys,
          devicePublicKeyJwk: p.devicePublicKeyJwk,
        }).length === 0
    ).length;
    return {
      label: myMode === 'device' ? 'Using Encryption+' : 'Using Encryption',
      tier: myMode === 'device' ? 'cz' : myMode,
      ready: true,
      detail:
        myMode === 'device'
          ? `Ready — auto-creates ${missingCount} CZ key${missingCount === 1 ? '' : 's'} on send; upgrades to Encryption+ once read`
          : `Ready — auto-creates ${missingCount} CZ ID key${missingCount === 1 ? '' : 's'} on send`,
    };
  }

  if (myMode === 'device' && allHaveDevice) {
    return {
      label: 'Using Encryption+',
      tier: 'device',
      ready: true,
      detail: 'Sent via CZ key first, auto-converts to multi-device Encryption+ once read',
    };
  }

  if (myMode === 'device' && allHaveCz) {
    return {
      label: 'Using Encryption',
      tier: 'cz',
      ready: true,
      detail: 'Starts with CZ key (unread-safe), auto-converts to Encryption+ when devices are ready & read',
    };
  }

  return {
    label: 'Using Encryption',
    tier: 'cz',
    ready: true,
    detail: 'CZ ID keys active (readable on all devices signed into your CZ ID)',
  };
}
