import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  computeKeyFingerprint,
  importRsaPublicKey,
  isValidRsaJwkString,
  StoredChatKeyPair,
} from './chatCrypto';
import type {
  ChatBackupEncryptionKind,
  ChatBackupRecord,
  CivicMessage,
  StoredSymmetricChatKey,
} from '../types/civic';

const REGISTRY_ID = 'main';
const PBKDF2_ITERATIONS = 150_000;
export const MAX_BACKUP_CIPHERTEXT_CHARS = 450_000;
export const MAX_BACKUP_MESSAGES = 100;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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

async function deriveAesKeyFromPassphrase(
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

interface CloudBackupInnerPayload {
  format: 'civic-chat-cloud-backup-v1' | 'civic-chat-cloud-backup-v2';
  citizenDocId: string;
  createdAtIso: string;
  messages: CivicMessage[];
  /** Local symmetric chat keyring (both CZ & device keys) stored strictly encrypted inside the backup blob */
  keys?: StoredSymmetricChatKey[];
  /** Only populated inside passphrase_aes_gcm encrypted blob when user opts in */
  deviceKey?: {
    publicKeyJwk: string;
    privateKeyJwk: string;
    fingerprint: string;
  };
}

function stripMessagePlaintextForBackup(m: CivicMessage): CivicMessage {
  const clean: CivicMessage = {
    id: m.id,
    threadId: m.threadId,
    ...(m.threadType ? { threadType: m.threadType } : {}),
    ...(m.groupId ? { groupId: m.groupId } : {}),
    participants: [...(m.participants || [])],
    senderCitizenDocId: m.senderCitizenDocId,
    senderUsername: m.senderUsername,
    recipientCitizenDocId: m.recipientCitizenDocId,
    recipientUsername: m.recipientUsername,
    kind: m.kind,
    readByRecipient: Boolean(m.readByRecipient),
    ...(m.readByCitizenDocIds ? { readByCitizenDocIds: [...m.readByCitizenDocIds] } : {}),
    ...(m.readAt ? { readAt: m.readAt } : {}),
    createdAtIso: m.createdAtIso,
  };
  if (m.encrypted && m.ciphertext && m.iv) {
    clean.encrypted = true;
    if (m.encryptionMode) clean.encryptionMode = m.encryptionMode;
    if (m.encryptionLabel) clean.encryptionLabel = m.encryptionLabel;
    if (m.encryptionKeyId) clean.encryptionKeyId = m.encryptionKeyId;
    clean.ciphertext = m.ciphertext;
    clean.iv = m.iv;
    if (m.wrappedKeys && Object.keys(m.wrappedKeys).length > 0) {
      clean.wrappedKeys = { ...m.wrappedKeys };
    }
  }
  return clean;
}

export function makeBackupDocId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `cbk_${Date.now()}_${rand}`.slice(0, 64);
}

export interface SaveCloudBackupParams {
  citizenDocId: string;
  label?: string;
  isAutoBackup?: boolean;
  encryptionKind: ChatBackupEncryptionKind;
  passphrase?: string;
  includeDeviceKey: boolean;
  deviceKeyPair: StoredChatKeyPair | null;
  messages: CivicMessage[];
  /** All symmetric chat keys (both CZ & device) from the local keyring */
  keys?: StoredSymmetricChatKey[];
}

export type SaveCloudBackupResult =
  | { ok: true; record: ChatBackupRecord }
  | { ok: false; error: string };

/**
 * Encrypts ONLY encryption keys + the latest 100 encrypted messages client-side
 * before storing the unreadable ciphertext blob in Firestore `chatBackups`.
 */
export async function createEncryptedCloudBackup(
  params: SaveCloudBackupParams
): Promise<SaveCloudBackupResult> {
  const cz = params.citizenDocId.trim().toUpperCase();
  if (!cz) return { ok: false, error: 'Missing citizen ID.' };

  // Cap to latest 100 encrypted messages — never upload plaintext chat bodies or unbounded history
  const encryptedMessages = [...params.messages]
    .filter((m) => Boolean(m.encrypted && m.ciphertext && m.iv))
    .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
    .slice(0, MAX_BACKUP_MESSAGES)
    .map(stripMessagePlaintextForBackup);

  const keyringKeys = Array.isArray(params.keys) ? params.keys.slice(0, 300) : [];

  const includeKey =
    params.encryptionKind === 'passphrase_aes_gcm' &&
    params.includeDeviceKey &&
    Boolean(params.deviceKeyPair);

  if (encryptedMessages.length === 0 && keyringKeys.length === 0 && !includeKey) {
    return {
      ok: false,
      error: 'No encryption keys or encrypted messages found to back up yet.',
    };
  }

  const nowIso = new Date().toISOString();
  const inner: CloudBackupInnerPayload = {
    format: 'civic-chat-cloud-backup-v2',
    citizenDocId: cz,
    createdAtIso: nowIso,
    messages: encryptedMessages,
    ...(keyringKeys.length > 0 ? { keys: keyringKeys } : {}),
    ...(includeKey && params.deviceKeyPair
      ? {
          deviceKey: {
            publicKeyJwk: params.deviceKeyPair.publicKeyJwk,
            privateKeyJwk: params.deviceKeyPair.privateKeyJwk,
            fingerprint: params.deviceKeyPair.fingerprint,
          },
        }
      : {}),
  };

  const innerBytes = encoder.encode(JSON.stringify(inner));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const backupId = makeBackupDocId();
  const cleanLabel = (params.label || '').trim().slice(0, 80);

  let ciphertextB64 = '';
  let saltB64: string | undefined;
  let wrappedKeyB64: string | undefined;
  let iterations: number | undefined;

  try {
    if (params.encryptionKind === 'passphrase_aes_gcm') {
      const pass = (params.passphrase || '').trim();
      if (pass.length < 6) {
        return {
          ok: false,
          error: 'Enter a backup passphrase of at least 6 characters.',
        };
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const aesKey = await deriveAesKeyFromPassphrase(pass, salt, PBKDF2_ITERATIONS);
      const cipherBuf = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(innerBytes)
      );
      ciphertextB64 = bytesToBase64(new Uint8Array(cipherBuf));
      saltB64 = bytesToBase64(salt);
      iterations = PBKDF2_ITERATIONS;
    } else {
      if (!params.deviceKeyPair || !isValidRsaJwkString(params.deviceKeyPair.publicKeyJwk, false)) {
        return {
          ok: false,
          error: 'Create a Device Encryption+ key first to make a device-locked backup.',
        };
      }
      const aesKey = await crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt']
      );
      const rawAes = await crypto.subtle.exportKey('raw', aesKey);
      const rsaPub = await importRsaPublicKey(params.deviceKeyPair.publicKeyJwk);
      const wrappedBuf = await crypto.subtle.encrypt(
        { name: 'RSA-OAEP' },
        rsaPub,
        rawAes
      );
      const cipherBuf = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(innerBytes)
      );
      ciphertextB64 = bytesToBase64(new Uint8Array(cipherBuf));
      wrappedKeyB64 = bytesToBase64(new Uint8Array(wrappedBuf));
    }
  } catch {
    return { ok: false, error: 'Failed to encrypt backup payload on this device.' };
  }

  if (ciphertextB64.length > MAX_BACKUP_CIPHERTEXT_CHARS) {
    return {
      ok: false,
      error:
        'Backup exceeds the single database backup size limit (~330 KB). Use the file download backup for very large message histories.',
    };
  }

  const docPayload: Record<string, unknown> = {
    backupId,
    citizenDocId: cz,
    ...(cleanLabel ? { label: cleanLabel } : {}),
    messageCount: encryptedMessages.length,
    keyCount: keyringKeys.length,
    ...(params.isAutoBackup ? { isAutoBackup: true } : {}),
    ...(params.deviceKeyPair?.fingerprint
      ? { deviceKeyFingerprint: params.deviceKeyPair.fingerprint.slice(0, 40) }
      : {}),
    includesDeviceKey: includeKey,
    encryptionKind: params.encryptionKind,
    ...(saltB64 ? { salt: saltB64 } : {}),
    iv: bytesToBase64(iv),
    ...(wrappedKeyB64 ? { wrappedKey: wrappedKeyB64 } : {}),
    ...(iterations ? { iterations } : {}),
    ciphertext: ciphertextB64,
    createdAtIso: nowIso,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'registries', REGISTRY_ID, 'chatBackups', backupId), docPayload);
  } catch {
    return { ok: false, error: 'Could not save encrypted backup to database.' };
  }

  // If this is an auto-backup, prune older auto-backups so storage never fills up
  if (params.isAutoBackup) {
    void pruneOldAutoBackups(cz, backupId);
  }

  return {
    ok: true,
    record: {
      id: backupId,
      backupId,
      citizenDocId: cz,
      ...(cleanLabel ? { label: cleanLabel } : {}),
      messageCount: encryptedMessages.length,
      keyCount: keyringKeys.length,
      ...(params.isAutoBackup ? { isAutoBackup: true } : {}),
      ...(params.deviceKeyPair?.fingerprint
        ? { deviceKeyFingerprint: params.deviceKeyPair.fingerprint.slice(0, 40) }
        : {}),
      includesDeviceKey: includeKey,
      encryptionKind: params.encryptionKind,
      ...(saltB64 ? { salt: saltB64 } : {}),
      iv: bytesToBase64(iv),
      ...(wrappedKeyB64 ? { wrappedKey: wrappedKeyB64 } : {}),
      ...(iterations ? { iterations } : {}),
      ciphertext: ciphertextB64,
      createdAtIso: nowIso,
    },
  };
}

/** Keeps only the newest auto-backup for a citizen to prevent database bloat. */
export async function pruneOldAutoBackups(
  citizenDocId: string,
  keepBackupId: string
): Promise<void> {
  try {
    const list = await listEncryptedCloudBackups(citizenDocId);
    for (const bk of list) {
      if (bk.isAutoBackup && bk.id !== keepBackupId) {
        await deleteEncryptedCloudBackup(bk.id).catch(() => {});
      }
    }
  } catch {
    // non-fatal cleanup
  }
}

export async function listEncryptedCloudBackups(
  citizenDocId: string
): Promise<ChatBackupRecord[]> {
  const cz = citizenDocId.trim().toUpperCase();
  if (!cz) return [];
  const q = query(
    collection(db, 'registries', REGISTRY_ID, 'chatBackups'),
    where('citizenDocId', '==', cz),
    limit(25)
  );
  const snap = await getDocs(q);
  const list = snap.docs.map((d) => ({
    ...(d.data() as Omit<ChatBackupRecord, 'id'>),
    id: d.id,
  }));
  list.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  return list;
}

export async function deleteEncryptedCloudBackup(backupId: string): Promise<void> {
  await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatBackups', backupId));
}

export type RestoreCloudBackupResult =
  | {
      ok: true;
      messages: CivicMessage[];
      keys: StoredSymmetricChatKey[];
      deviceKeyPair: StoredChatKeyPair | null;
    }
  | { ok: false; needsPassphrase?: boolean; error: string };

export async function decryptCloudBackupRecord(params: {
  record: ChatBackupRecord;
  expectedCitizenDocId: string;
  passphrase?: string;
  devicePrivateKey: CryptoKey | null;
}): Promise<RestoreCloudBackupResult> {
  const { record, expectedCitizenDocId, passphrase, devicePrivateKey } = params;
  const targetCz = expectedCitizenDocId.trim().toUpperCase();
  let plainBuf: ArrayBuffer;

  try {
    const iv = base64ToBytes(record.iv);
    const cipherBytes = base64ToBytes(record.ciphertext);

    if (record.encryptionKind === 'passphrase_aes_gcm') {
      const cleanPass = (passphrase || '').trim();
      if (!cleanPass) {
        return {
          ok: false,
          needsPassphrase: true,
          error: 'Enter the backup passphrase to unlock this encrypted backup.',
        };
      }
      if (!record.salt || !record.iterations) {
        return { ok: false, error: 'Backup metadata is incomplete.' };
      }
      const aesKey = await deriveAesKeyFromPassphrase(
        cleanPass,
        base64ToBytes(record.salt),
        record.iterations
      );
      plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(cipherBytes)
      );
    } else {
      if (!devicePrivateKey) {
        return {
          ok: false,
          error: 'This backup is locked to your Device Encryption+ key, which is not on this device.',
        };
      }
      if (!record.wrappedKey) {
        return { ok: false, error: 'Backup wrapped key is missing.' };
      }
      const rawAes = await crypto.subtle.decrypt(
        { name: 'RSA-OAEP' },
        devicePrivateKey,
        toArrayBuffer(base64ToBytes(record.wrappedKey))
      );
      const aesKey = await crypto.subtle.importKey(
        'raw',
        rawAes,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );
      plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(cipherBytes)
      );
    }
  } catch {
    return {
      ok: false,
      needsPassphrase: record.encryptionKind === 'passphrase_aes_gcm',
      error:
        record.encryptionKind === 'passphrase_aes_gcm'
          ? 'Incorrect passphrase — could not unlock this backup.'
          : 'This device key does not match the backup.',
    };
  }

  try {
    const parsed = JSON.parse(decoder.decode(plainBuf)) as CloudBackupInnerPayload;
    if (
      parsed.format !== 'civic-chat-cloud-backup-v1' &&
      parsed.format !== 'civic-chat-cloud-backup-v2'
    ) {
      return { ok: false, error: 'Unrecognized encrypted backup format.' };
    }
    const msgs = Array.isArray(parsed.messages)
      ? parsed.messages
          .filter((m) => Boolean(m && m.id && m.encrypted && m.ciphertext && m.iv))
          .slice(0, MAX_BACKUP_MESSAGES)
      : [];
    const keys = Array.isArray(parsed.keys)
      ? parsed.keys.filter(
          (k) =>
            Boolean(
              k &&
                k.keyId &&
                k.threadId &&
                (k.scope === 'cz' || k.scope === 'device') &&
                k.rawKeyB64
            )
        )
      : [];
    let restoredKey: StoredChatKeyPair | null = null;
    if (
      parsed.deviceKey &&
      isValidRsaJwkString(parsed.deviceKey.publicKeyJwk, false) &&
      isValidRsaJwkString(parsed.deviceKey.privateKeyJwk, true)
    ) {
      const fp =
        parsed.deviceKey.fingerprint ||
        (await computeKeyFingerprint(parsed.deviceKey.publicKeyJwk));
      restoredKey = {
        citizenDocId: targetCz,
        publicKeyJwk: parsed.deviceKey.publicKeyJwk,
        privateKeyJwk: parsed.deviceKey.privateKeyJwk,
        createdAtIso: parsed.createdAtIso || record.createdAtIso,
        fingerprint: fp,
      };
    }
    return {
      ok: true,
      messages: msgs,
      keys,
      deviceKeyPair: restoredKey,
    };
  } catch {
    return { ok: false, error: 'Backup contents are corrupted.' };
  }
}
