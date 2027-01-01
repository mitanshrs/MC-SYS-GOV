import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { sanitizePhotoInfo, sanitizeSharedItem, sanitizeTxInfo } from './messages';
import type {
  Citizen,
  CivicMessage,
  CivicMessagePhoto,
  CivicMessageShare,
  CivicMessageTx,
} from '../types/civic';

const REGISTRY_ID = 'main';

export const LOCAL_ARCHIVE_STORAGE_PREFIX = 'civic_chat_archive_';
export const ENCRYPTION_CLEANUP_FLAG_PREFIX = 'civic_enc_cleanup_done_v1_';

// All legacy localStorage encryption keys to read (for conversion) and then delete
const LEGACY_DEVICE_KEY_PREFIX = 'civic_device_chat_key_';
const LEGACY_DEVICE_ID_KEY = 'civic_chat_local_device_id_v1';
const LEGACY_ENC_MODE_PREFIX = 'civic_chat_enc_mode_';
const LEGACY_THREAD_ENC_MODES_PREFIX = 'civic_chat_thread_enc_modes_';
const LEGACY_KEYRING_PREFIX = 'civic_chat_keyring_v1_';
const LEGACY_P2P_ONLY_PREFIX = 'civic_chat_p2p_only_keys_v1_';
const LEGACY_SPLIT_SETTINGS_PREFIX = 'civic_chat_split_settings_v1_';
const LEGACY_AUTO_BACKUP_PREFIX = 'civic_chat_auto_backup_v1_';

const decoder = new TextDecoder();

interface LegacyStoredKeyringEntry {
  keyId: string;
  threadId: string;
  scope: 'cz' | 'device';
  rawKeyB64: string;
}

interface LegacyDecryptedPayload {
  text?: string;
  sharedItem?: CivicMessageShare;
  txInfo?: CivicMessageTx;
  photoInfo?: CivicMessagePhoto;
}

function normCz(cz: string): string {
  return (cz || '').trim().toUpperCase();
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

async function importAesKey(rawBytes: Uint8Array): Promise<CryptoKey | null> {
  if (rawBytes.length !== 32) return null;
  try {
    return await crypto.subtle.importKey(
      'raw',
      toArrayBuffer(rawBytes),
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
  } catch {
    return null;
  }
}

async function importRsaPrivateKeyFromJwk(jwkStr: string): Promise<CryptoKey | null> {
  try {
    const jwk = JSON.parse(jwkStr) as JsonWebKey;
    if (!jwk || jwk.kty !== 'RSA' || !jwk.d) return null;
    return await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    );
  } catch {
    return null;
  }
}

async function decryptAesPayload(
  ciphertextB64: string,
  ivB64: string,
  aesKey: CryptoKey
): Promise<LegacyDecryptedPayload | null> {
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(ivB64)) },
      aesKey,
      toArrayBuffer(base64ToBytes(ciphertextB64))
    );
    return JSON.parse(decoder.decode(plainBuf)) as LegacyDecryptedPayload;
  } catch {
    return null;
  }
}

async function unwrapAndDecryptWithMap(opts: {
  ciphertext: string;
  iv: string;
  wrappedKeys: Record<string, string>;
  myCz: string;
  myDeviceId?: string;
  czPrivateKey: CryptoKey | null;
  devicePrivateKey: CryptoKey | null;
}): Promise<LegacyDecryptedPayload | null> {
  const { ciphertext, iv, wrappedKeys, myCz, myDeviceId, czPrivateKey, devicePrivateKey } = opts;
  const candidates: string[] = [];

  if (myDeviceId && wrappedKeys[`${myCz}#${myDeviceId}`]) {
    candidates.push(wrappedKeys[`${myCz}#${myDeviceId}`]);
  }
  if (wrappedKeys[myCz]) {
    candidates.push(wrappedKeys[myCz]);
  }
  for (const [k, v] of Object.entries(wrappedKeys)) {
    if (k.startsWith(`${myCz}#`) && typeof v === 'string' && !candidates.includes(v)) {
      candidates.push(v);
    }
  }

  for (const entry of candidates) {
    if (!entry || typeof entry !== 'string') continue;
    const sepIdx = entry.indexOf(':');
    const keyKind = sepIdx > 0 ? entry.slice(0, sepIdx) : 'cz';
    const wrappedB64 = sepIdx > 0 ? entry.slice(sepIdx + 1) : entry;
    const privKey = keyKind === 'device' ? devicePrivateKey : czPrivateKey;
    if (!privKey) continue;

    try {
      const rawBuf = await crypto.subtle.decrypt(
        { name: 'RSA-OAEP' },
        privKey,
        toArrayBuffer(base64ToBytes(wrappedB64))
      );
      const aesKey = await importAesKey(new Uint8Array(rawBuf));
      if (!aesKey) continue;
      const payload = await decryptAesPayload(ciphertext, iv, aesKey);
      if (payload) return payload;
    } catch {
      // try next key candidate
    }
  }
  return null;
}

export function loadLocalMessageArchive(citizenDocId: string): CivicMessage[] {
  const cz = normCz(citizenDocId);
  if (!cz) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_ARCHIVE_STORAGE_PREFIX}${cz}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CivicMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalMessageArchive(citizenDocId: string, messages: CivicMessage[]): void {
  const cz = normCz(citizenDocId);
  if (!cz) return;
  try {
    const trimmed = [...messages]
      .sort((a, b) => (a.createdAtIso || '').localeCompare(b.createdAtIso || ''))
      .slice(-500);
    localStorage.setItem(`${LOCAL_ARCHIVE_STORAGE_PREFIX}${cz}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLocalMessageArchive(citizenDocId: string): void {
  const cz = normCz(citizenDocId);
  if (!cz) return;
  try {
    localStorage.removeItem(`${LOCAL_ARCHIVE_STORAGE_PREFIX}${cz}`);
  } catch {
    // ignore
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

function getLegacyLocalKeyNamesForCitizen(czDocId: string): string[] {
  const cz = normCz(czDocId);
  return [
    `${LEGACY_DEVICE_KEY_PREFIX}${cz}`,
    `${LEGACY_ENC_MODE_PREFIX}${cz}`,
    `${LEGACY_THREAD_ENC_MODES_PREFIX}${cz}`,
    `${LEGACY_KEYRING_PREFIX}${cz}`,
    `${LEGACY_P2P_ONLY_PREFIX}${cz}`,
    `${LEGACY_SPLIT_SETTINGS_PREFIX}${cz}`,
    `${LEGACY_AUTO_BACKUP_PREFIX}${cz}`,
  ];
}

export function hasLocalEncryptionKeys(czDocId: string): boolean {
  const cz = normCz(czDocId);
  if (!cz) return false;
  try {
    for (const key of getLegacyLocalKeyNamesForCitizen(cz)) {
      if (localStorage.getItem(key) !== null) return true;
    }
    return localStorage.getItem(LEGACY_DEVICE_ID_KEY) !== null;
  } catch {
    return false;
  }
}

export function hasCitizenEncryptionFields(
  citizen: Pick<
    Citizen,
    | 'chatCzPublicKeyJwk'
    | 'chatDevicePublicKeyJwk'
    | 'chatDeviceKeys'
    | 'chatKeyUpdatedAt'
    | 'chatEncryptionMode'
  >
): boolean {
  return Boolean(
    citizen.chatCzPublicKeyJwk ||
      citizen.chatDevicePublicKeyJwk ||
      (Array.isArray(citizen.chatDeviceKeys) && citizen.chatDeviceKeys.length > 0) ||
      citizen.chatKeyUpdatedAt ||
      citizen.chatEncryptionMode
  );
}

export function isEncryptionCleanupDone(czDocId: string): boolean {
  const cz = normCz(czDocId);
  if (!cz) return true;
  try {
    return localStorage.getItem(`${ENCRYPTION_CLEANUP_FLAG_PREFIX}${cz}`) === '1';
  } catch {
    return false;
  }
}

function clearLocalEncryptionStorage(czDocId: string): number {
  let removed = 0;
  for (const key of getLegacyLocalKeyNamesForCitizen(czDocId)) {
    try {
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key);
        removed += 1;
      }
    } catch {
      // ignore
    }
  }
  try {
    if (localStorage.getItem(LEGACY_DEVICE_ID_KEY) !== null) {
      localStorage.removeItem(LEGACY_DEVICE_ID_KEY);
      removed += 1;
    }
  } catch {
    // ignore
  }
  return removed;
}

function toPlainMessageFields(
  m: CivicMessage,
  payload: LegacyDecryptedPayload
): {
  text?: string;
  sharedItem?: CivicMessageShare;
  txInfo?: CivicMessageTx;
  photoInfo?: CivicMessagePhoto;
} {
  const out: {
    text?: string;
    sharedItem?: CivicMessageShare;
    txInfo?: CivicMessageTx;
    photoInfo?: CivicMessagePhoto;
  } = {};

  if (payload.text && payload.text.trim()) {
    out.text = payload.text.trim().slice(0, 1500);
  }
  if (payload.sharedItem) {
    out.sharedItem = sanitizeSharedItem(payload.sharedItem);
  }
  if (payload.txInfo) {
    out.txInfo = sanitizeTxInfo(payload.txInfo);
  }
  if (payload.photoInfo) {
    out.photoInfo = sanitizePhotoInfo(payload.photoInfo);
  }

  // Ensure Firestore isValidMessage passes even if a decrypted text payload was whitespace-only
  if (m.kind === 'text' && !out.text) {
    out.text = '(empty message)';
  }
  return out;
}

function stripEncryptionFromLocalMessage(
  m: CivicMessage,
  plain: {
    text?: string;
    sharedItem?: CivicMessageShare;
    txInfo?: CivicMessageTx;
    photoInfo?: CivicMessagePhoto;
  }
): CivicMessage {
  const copy: CivicMessage = { ...m };
  copy.encrypted = false;
  delete copy.encryptionMode;
  delete copy.encryptionLabel;
  delete copy.encryptionKeyId;
  delete copy.ciphertext;
  delete copy.iv;
  delete copy.wrappedKeys;
  delete copy.upgradeToPlusPending;
  delete copy.convertedToPlusAtIso;
  if (plain.text !== undefined) copy.text = plain.text;
  if (plain.sharedItem !== undefined) copy.sharedItem = plain.sharedItem;
  if (plain.txInfo !== undefined) copy.txInfo = plain.txInfo;
  if (plain.photoInfo !== undefined) copy.photoInfo = plain.photoInfo;
  return copy;
}

export interface EncryptionCleanupResult {
  convertedCloudCount: number;
  convertedArchiveCount: number;
  skippedCloudCount: number;
  skippedArchiveCount: number;
  deletedDbDocs: number;
  clearedLocalKeys: number;
  hadWriteError: boolean;
}

/**
 * One-time migration:
 * 1. Reads existing encryption keys from localStorage (+ chatKeys/{myCz} & chatThreadKeys in Firestore).
 * 2. Decrypts every accessible encrypted message in Firestore and local archive and converts it to plain text.
 * 3. Deletes chatKeys, chatThreadKeys, chatBackups, and citizen public key fields from Firestore.
 * 4. Deletes all encryption keys and settings from localStorage.
 */
export async function runEncryptionRemovalAndMigration(opts: {
  citizen: Citizen;
  knownMessages: CivicMessage[];
}): Promise<EncryptionCleanupResult> {
  const { citizen, knownMessages } = opts;
  const myCz = normCz(citizen.docId);
  let convertedCloudCount = 0;
  let convertedArchiveCount = 0;
  let skippedCloudCount = 0;
  let skippedArchiveCount = 0;
  let deletedDbDocs = 0;
  let hadWriteError = false;

  // 1. Load local keys BEFORE deleting anything
  let devicePrivateKey: CryptoKey | null = null;
  let myDeviceId: string | undefined;
  try {
    const rawDev = localStorage.getItem(`${LEGACY_DEVICE_KEY_PREFIX}${myCz}`);
    if (rawDev) {
      const parsed = JSON.parse(rawDev) as { deviceId?: string; privateKeyJwk?: string };
      myDeviceId = parsed.deviceId || localStorage.getItem(LEGACY_DEVICE_ID_KEY) || undefined;
      if (parsed.privateKeyJwk) {
        devicePrivateKey = await importRsaPrivateKeyFromJwk(parsed.privateKeyJwk);
      }
    } else {
      myDeviceId = localStorage.getItem(LEGACY_DEVICE_ID_KEY) || undefined;
    }
  } catch {
    // ignore malformed local key
  }

  const keyringMap = new Map<string, CryptoKey>();
  try {
    const rawRing = localStorage.getItem(`${LEGACY_KEYRING_PREFIX}${myCz}`);
    if (rawRing) {
      const parsed = JSON.parse(rawRing) as LegacyStoredKeyringEntry[];
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry?.keyId || !entry?.rawKeyB64) continue;
          try {
            const key = await importAesKey(base64ToBytes(entry.rawKeyB64));
            if (key) keyringMap.set(entry.keyId, key);
          } catch {
            // skip invalid key entry
          }
        }
      }
    }
  } catch {
    // ignore
  }

  // Read CZ private key from chatKeys/{myCz} before deleting it
  let czPrivateKey: CryptoKey | null = null;
  let hasChatKeyDoc = false;
  try {
    const czKeySnap = await getDoc(doc(db, 'registries', REGISTRY_ID, 'chatKeys', myCz));
    if (czKeySnap.exists()) {
      hasChatKeyDoc = true;
      const data = czKeySnap.data() as { privateKeyJwk?: string };
      if (data.privateKeyJwk) {
        czPrivateKey = await importRsaPrivateKeyFromJwk(data.privateKeyJwk);
      }
    }
  } catch {
    // ignore if missing or unauthorized
  }

  // Read all chatThreadKeys docs for this citizen and unwrap any keys before deleting them
  const threadKeyDocs: Array<{ id: string; threadId: string; mode?: string }> = [];
  const threadAesKeysByThreadId = new Map<string, CryptoKey[]>();
  try {
    const tkSnap = await getDocs(
      query(
        collection(db, 'registries', REGISTRY_ID, 'chatThreadKeys'),
        where('participants', 'array-contains', myCz)
      )
    );
    for (const d of tkSnap.docs) {
      const data = d.data() as {
        threadId?: string;
        keyId?: string;
        mode?: string;
        wrappedChatKeys?: Record<string, string>;
      };
      const baseThreadId = (data.threadId || d.id).split('__')[0];
      threadKeyDocs.push({ id: d.id, threadId: data.threadId || d.id, mode: data.mode });

      if (data.wrappedChatKeys && typeof data.wrappedChatKeys === 'object') {
        const candidates: string[] = [];
        if (myDeviceId && data.wrappedChatKeys[`${myCz}#${myDeviceId}`]) {
          candidates.push(data.wrappedChatKeys[`${myCz}#${myDeviceId}`]);
        }
        if (data.wrappedChatKeys[myCz]) {
          candidates.push(data.wrappedChatKeys[myCz]);
        }
        for (const [k, v] of Object.entries(data.wrappedChatKeys)) {
          if (k.startsWith(`${myCz}#`) && typeof v === 'string' && !candidates.includes(v)) {
            candidates.push(v);
          }
        }
        for (const entry of candidates) {
          const sepIdx = entry.indexOf(':');
          const keyKind = sepIdx > 0 ? entry.slice(0, sepIdx) : 'cz';
          const wrappedB64 = sepIdx > 0 ? entry.slice(sepIdx + 1) : entry;
          const priv = keyKind === 'device' ? devicePrivateKey : czPrivateKey;
          if (!priv) continue;
          try {
            const rawBuf = await crypto.subtle.decrypt(
              { name: 'RSA-OAEP' },
              priv,
              toArrayBuffer(base64ToBytes(wrappedB64))
            );
            const aesKey = await importAesKey(new Uint8Array(rawBuf));
            if (aesKey) {
              if (data.keyId && !keyringMap.has(data.keyId)) {
                keyringMap.set(data.keyId, aesKey);
              }
              const list = threadAesKeysByThreadId.get(baseThreadId) || [];
              list.push(aesKey);
              threadAesKeysByThreadId.set(baseThreadId, list);
            }
          } catch {
            // try next candidate
          }
        }
      }
    }
  } catch {
    // ignore if unreadable
  }

  const tryDecryptMessage = async (m: CivicMessage): Promise<LegacyDecryptedPayload | null> => {
    if (!m.ciphertext || !m.iv) return null;

    // 1. Exact key ID in local keyring (or unwrapped chatThreadKeys)
    if (m.encryptionKeyId) {
      const exactKey = keyringMap.get(m.encryptionKeyId);
      if (exactKey) {
        const res = await decryptAesPayload(m.ciphertext, m.iv, exactKey);
        if (res) return res;
      }
    }

    // 2. Any unwrapped chatThreadKey for this thread
    const baseTid = (m.threadId || '').split('__')[0];
    for (const k of threadAesKeysByThreadId.get(m.threadId) || []) {
      const res = await decryptAesPayload(m.ciphertext, m.iv, k);
      if (res) return res;
    }
    if (baseTid && baseTid !== m.threadId) {
      for (const k of threadAesKeysByThreadId.get(baseTid) || []) {
        const res = await decryptAesPayload(m.ciphertext, m.iv, k);
        if (res) return res;
      }
    }

    // 3. Envelope wrappedKeys (CZ or Device RSA key)
    if (m.wrappedKeys && Object.keys(m.wrappedKeys).length > 0) {
      const res = await unwrapAndDecryptWithMap({
        ciphertext: m.ciphertext,
        iv: m.iv,
        wrappedKeys: m.wrappedKeys,
        myCz,
        myDeviceId,
        czPrivateKey,
        devicePrivateKey,
      });
      if (res) return res;
    }

    // 4. Last resort: try any keyring key we hold (covers older messages missing encryptionKeyId)
    for (const k of keyringMap.values()) {
      const res = await decryptAesPayload(m.ciphertext, m.iv, k);
      if (res) return res;
    }

    return null;
  };

  // 2A. Collect all encrypted cloud messages (from live snapshot + direct Firestore query)
  const encryptedCloudById = new Map<string, CivicMessage>();
  for (const m of knownMessages) {
    if (m.encrypted && m.id) encryptedCloudById.set(m.id, m);
  }
  try {
    const encSnap = await getDocs(
      query(
        collection(db, 'registries', REGISTRY_ID, 'messages'),
        where('participants', 'array-contains', myCz),
        where('encrypted', '==', true)
      )
    );
    for (const d of encSnap.docs) {
      const data = { ...(d.data() as Omit<CivicMessage, 'id'>), id: d.id };
      encryptedCloudById.set(d.id, data);
    }
  } catch {
    // if composite index isn't present, knownMessages already covers live loaded messages
  }

  // Convert decryptable cloud messages to plain text and remove encryption fields
  for (const msg of encryptedCloudById.values()) {
    const payload = await tryDecryptMessage(msg);
    if (!payload) {
      skippedCloudCount += 1;
      continue;
    }
    const plain = toPlainMessageFields(msg, payload);
    try {
      const patch: Record<string, unknown> = {
        encrypted: false,
        encryptionMode: deleteField(),
        encryptionLabel: deleteField(),
        encryptionKeyId: deleteField(),
        ciphertext: deleteField(),
        iv: deleteField(),
        wrappedKeys: deleteField(),
        upgradeToPlusPending: deleteField(),
        convertedToPlusAtIso: deleteField(),
        updatedAt: serverTimestamp(),
      };
      if (plain.text !== undefined) patch.text = plain.text;
      if (plain.sharedItem !== undefined) patch.sharedItem = plain.sharedItem;
      if (plain.txInfo !== undefined) patch.txInfo = plain.txInfo;
      if (plain.photoInfo !== undefined) patch.photoInfo = plain.photoInfo;
      await updateDoc(doc(db, 'registries', REGISTRY_ID, 'messages', msg.id), patch);
      convertedCloudCount += 1;
    } catch (err) {
      console.warn('Could not convert message to plain text:', msg.id, err);
      hadWriteError = true;
    }
  }

  // 2B. Convert decryptable local archive messages to plain text
  const archive = loadLocalMessageArchive(myCz);
  let archiveChanged = false;
  const nextArchive = await Promise.all(
    archive.map(async (m) => {
      if (!m.encrypted) return m;
      const payload = await tryDecryptMessage(m);
      if (!payload) {
        skippedArchiveCount += 1;
        return m;
      }
      convertedArchiveCount += 1;
      archiveChanged = true;
      return stripEncryptionFromLocalMessage(m, toPlainMessageFields(m, payload));
    })
  );
  if (archiveChanged) {
    saveLocalMessageArchive(myCz, nextArchive);
  }

  // 3. Delete all encryption documents & fields from Firestore
  // 3a. chatThreadKeys
  for (const tk of threadKeyDocs) {
    try {
      await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', tk.id));
      deletedDbDocs += 1;
    } catch {
      hadWriteError = true;
    }
  }

  // 3b. chatBackups
  try {
    const bkSnap = await getDocs(
      query(
        collection(db, 'registries', REGISTRY_ID, 'chatBackups'),
        where('citizenDocId', '==', myCz)
      )
    );
    for (const d of bkSnap.docs) {
      try {
        await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatBackups', d.id));
        deletedDbDocs += 1;
      } catch {
        hadWriteError = true;
      }
    }
  } catch {
    // ignore if none or denied
  }

  // 3c. chatKeys/{myCz}
  if (hasChatKeyDoc) {
    try {
      await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatKeys', myCz));
      deletedDbDocs += 1;
    } catch {
      hadWriteError = true;
    }
  }

  // 3d. Remove encryption metadata fields from citizen doc
  if (hasCitizenEncryptionFields(citizen)) {
    try {
      await updateDoc(doc(db, 'registries', REGISTRY_ID, 'citizens', citizen.id), {
        chatEncryptionMode: deleteField(),
        chatCzPublicKeyJwk: deleteField(),
        chatDevicePublicKeyJwk: deleteField(),
        chatDeviceKeys: deleteField(),
        chatKeyUpdatedAt: deleteField(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      hadWriteError = true;
    }
  }

  // 4. Delete all local encryption keys & settings ONLY if no cloud write error prevented conversion
  let clearedLocalKeys = 0;
  if (!hadWriteError) {
    clearedLocalKeys = clearLocalEncryptionStorage(myCz);
    try {
      localStorage.setItem(`${ENCRYPTION_CLEANUP_FLAG_PREFIX}${myCz}`, '1');
    } catch {
      // ignore
    }
  }

  return {
    convertedCloudCount,
    convertedArchiveCount,
    skippedCloudCount,
    skippedArchiveCount,
    deletedDbDocs,
    clearedLocalKeys,
    hadWriteError,
  };
}
