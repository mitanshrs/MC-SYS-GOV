import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  DecryptedMessagePayload,
  EncryptedEnvelopeResult,
  getEffectiveDeviceKeys,
  importRsaPublicKey,
  isValidRsaJwkString,
  RecipientKeyInfo,
} from './chatCrypto';
import {
  generateShortKeyId,
  keyB64ToRawBytes,
  makeChatThreadKeyDocId,
} from './chatKeyring';
import type {
  ChatEncryptionMode,
  ChatThreadKeyRecord,
  CivicMessageThreadType,
} from '../types/civic';

const REGISTRY_ID = 'main';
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

export function generateChatCodeBytes(): Uint8Array {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return raw;
}

export async function importChatCodeKey(rawBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(rawBytes),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function computeChatCodeFingerprint(rawBytes: Uint8Array): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(rawBytes));
    const hex = Array.from(new Uint8Array(digest))
      .slice(0, 6)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join('');
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  } catch {
    return 'CHAT-CODE';
  }
}

export function formatChatCodeForDisplay(rawBytes: Uint8Array): string {
  return bytesToBase64(rawBytes);
}

export interface UnwrappedChatThreadKey {
  key: CryptoKey;
  rawBytes: Uint8Array;
  keyId: string;
  keyVersion: number;
  mode: ChatEncryptionMode;
  codeFingerprint: string;
}

/**
 * Wraps the chat's symmetric AES-256-GCM encryption code for all members:
 * - mode === 'cz': wraps strictly with each member's CZ ID public key (`cz:<b64>`).
 * - mode === 'device': wraps strictly with every registered device key of both DM members (`device:<b64>`). Zero CZ keys.
 */
async function wrapChatCodeForParticipants(opts: {
  rawKeyBytes: Uint8Array;
  mode: 'cz' | 'device';
  recipients: RecipientKeyInfo[];
}): Promise<{ wrappedChatKeys: Record<string, string>; missingCzIds: string[] }> {
  const { rawKeyBytes, mode, recipients } = opts;
  const wrappedChatKeys: Record<string, string> = {};
  const missingCzIds: string[] = [];

  for (const rec of recipients) {
    const czId = rec.czDocId.trim().toUpperCase();
    if (!czId) continue;

    if (mode === 'device') {
      const devKeys = getEffectiveDeviceKeys({
        deviceKeys: rec.deviceKeys,
        devicePublicKeyJwk: rec.devicePublicKeyJwk,
      });
      if (devKeys.length === 0) {
        missingCzIds.push(czId);
        continue;
      }
      let wrappedCount = 0;
      for (const dk of devKeys) {
        try {
          const pubKey = await importRsaPublicKey(dk.publicKeyJwk);
          const wrappedBuf = await crypto.subtle.encrypt(
            { name: 'RSA-OAEP' },
            pubKey,
            toArrayBuffer(rawKeyBytes)
          );
          const mapKey = dk.deviceId === 'legacy' ? czId : `${czId}#${dk.deviceId}`;
          wrappedChatKeys[mapKey] = `device:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
          wrappedCount += 1;
        } catch {
          // skip invalid device key
        }
      }
      if (wrappedCount === 0) missingCzIds.push(czId);
    } else {
      if (!rec.czPublicKeyJwk || !isValidRsaJwkString(rec.czPublicKeyJwk, false)) {
        missingCzIds.push(czId);
        continue;
      }
      try {
        const pubKey = await importRsaPublicKey(rec.czPublicKeyJwk);
        const wrappedBuf = await crypto.subtle.encrypt(
          { name: 'RSA-OAEP' },
          pubKey,
          toArrayBuffer(rawKeyBytes)
        );
        wrappedChatKeys[czId] = `cz:${bytesToBase64(new Uint8Array(wrappedBuf))}`;
      } catch {
        missingCzIds.push(czId);
      }
    }
  }

  return { wrappedChatKeys, missingCzIds };
}

/**
 * Unwraps this member's copy of a chat's symmetric encryption code strictly using
 * the matching private key type (CZ private key for 'cz', Device private key for 'device').
 */
export async function unwrapChatThreadKey(opts: {
  record: ChatThreadKeyRecord;
  myCzDocId: string;
  myDeviceId?: string;
  myCzPrivateKey: CryptoKey | null;
  myDevicePrivateKey: CryptoKey | null;
}): Promise<UnwrappedChatThreadKey | null> {
  const { record, myCzDocId, myDeviceId, myCzPrivateKey, myDevicePrivateKey } = opts;
  if (!record || record.mode === 'none' || !record.wrappedChatKeys) return null;

  const target = myCzDocId.trim().toUpperCase();
  const candidates: string[] = [];

  if (myDeviceId && record.wrappedChatKeys[`${target}#${myDeviceId}`]) {
    candidates.push(record.wrappedChatKeys[`${target}#${myDeviceId}`]);
  }
  if (record.wrappedChatKeys[target]) {
    candidates.push(record.wrappedChatKeys[target]);
  }
  for (const [k, v] of Object.entries(record.wrappedChatKeys)) {
    if (k.startsWith(`${target}#`) && typeof v === 'string' && !candidates.includes(v)) {
      candidates.push(v);
    }
  }

  for (const entry of candidates) {
    if (!entry || typeof entry !== 'string') continue;
    const sepIdx = entry.indexOf(':');
    const keyKind = sepIdx > 0 ? entry.slice(0, sepIdx) : 'cz';
    const wrappedB64 = sepIdx > 0 ? entry.slice(sepIdx + 1) : entry;
    const privKey = keyKind === 'device' ? myDevicePrivateKey : myCzPrivateKey;
    if (!privKey) continue;

    try {
      const wrappedBytes = base64ToBytes(wrappedB64);
      const rawBuf = await crypto.subtle.decrypt(
        { name: 'RSA-OAEP' },
        privKey,
        toArrayBuffer(wrappedBytes)
      );
      const rawBytes = new Uint8Array(rawBuf);
      if (rawBytes.length !== 32) continue;
      const key = await importChatCodeKey(rawBytes);
      const codeFingerprint = record.codeFingerprint || (await computeChatCodeFingerprint(rawBytes));
      const keyId = record.keyId || codeFingerprint.replace(/[^A-Z0-9]/g, '').slice(0, 8);
      return {
        key,
        rawBytes,
        keyId,
        keyVersion: record.keyVersion || 1,
        mode: record.mode,
        codeFingerprint,
      };
    } catch {
      // try next candidate key (multi-device)
    }
  }

  return null;
}

/**
 * Encrypts a message payload using the chat's own shared AES-256-GCM encryption code.
 * Always stamps `encryptionKeyId` (e.g. "38362_972").
 * When `includeWrappedKeys` is false (e.g. after key was delivered & deleted from DB),
 * zero wrapped key material is stored inside the message doc.
 */
export async function encryptPayloadWithChatKey(opts: {
  payload: DecryptedMessagePayload;
  chatKey: CryptoKey;
  mode: 'cz' | 'device';
  keyId: string;
  participantCount: number;
  wrappedKeys?: Record<string, string>;
  includeWrappedKeys?: boolean;
}): Promise<EncryptedEnvelopeResult & { encryptionKeyId: string }> {
  const { payload, chatKey, mode, keyId, participantCount, wrappedKeys, includeWrappedKeys } = opts;

  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintextBytes = encoder.encode(JSON.stringify(payload));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    chatKey,
    toArrayBuffer(plaintextBytes)
  );

  return {
    encrypted: true,
    encryptionMode: mode,
    encryptionLabel: mode === 'device' ? 'Using Encryption+' : 'Using Encryption',
    encryptionKeyId: keyId,
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
    wrappedKeys: includeWrappedKeys && wrappedKeys ? { ...wrappedKeys } : {},
    wrappedParticipantCount: participantCount,
    skippedCitizenDocIds: [],
    upgradeToPlusPending: false,
  };
}

/**
 * Fast-path decryption using the chat's cached symmetric encryption code.
 * Returns null if the message was encrypted with a different key/version so caller
 * falls back cleanly to per-message `decryptMessageEnvelope`.
 */
export async function tryDecryptWithChatKey(opts: {
  ciphertext: string;
  iv: string;
  chatKey: CryptoKey;
}): Promise<DecryptedMessagePayload | null> {
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(base64ToBytes(opts.iv)) },
      opts.chatKey,
      toArrayBuffer(base64ToBytes(opts.ciphertext))
    );
    return JSON.parse(decoder.decode(plainBuf)) as DecryptedMessagePayload;
  } catch {
    return null;
  }
}

export async function tryDecryptWithKeyringB64(opts: {
  ciphertext: string;
  iv: string;
  rawKeyB64: string;
}): Promise<DecryptedMessagePayload | null> {
  const rawBytes = keyB64ToRawBytes(opts.rawKeyB64);
  if (!rawBytes) return null;
  try {
    const key = await importChatCodeKey(rawBytes);
    return await tryDecryptWithChatKey({
      ciphertext: opts.ciphertext,
      iv: opts.iv,
      chatKey: key,
    });
  } catch {
    return null;
  }
}

export function subscribeChatThreadKeys(
  myCzRaw: string,
  onChange: (recordsByThreadId: Record<string, ChatThreadKeyRecord>) => void
): () => void {
  const myCz = myCzRaw.trim().toUpperCase();
  if (!myCz) return () => {};

  let stopped = false;
  let unsub: (() => void) | null = null;
  let retryTimer: number | null = null;
  let attempts = 0;

  const attach = () => {
    if (stopped) return;
    unsub?.();
    unsub = null;

    const q = query(
      collection(db, 'registries', REGISTRY_ID, 'chatThreadKeys'),
      where('participants', 'array-contains', myCz)
    );

    unsub = onSnapshot(
      q,
      (snap) => {
        attempts = 0;
        const next: Record<string, ChatThreadKeyRecord> = {};
        for (const d of snap.docs) {
          const rec = {
            ...(d.data() as Omit<ChatThreadKeyRecord, 'id'>),
            id: d.id,
          };
          // Safety invariant: never expose group Encryption+ mode in UI
          if (rec.threadType === 'group' && rec.mode === 'device') {
            rec.mode = 'cz';
          }
          // Key by doc ID (`d.id`) so split handoff docs (`<threadId>__<czId>`) never overwrite each other
          next[d.id] = rec;
        }
        onChange(next);
      },
      (err) => {
        if (stopped) return;
        console.warn('Chat thread keys listener error:', (err as { code?: string })?.code || err);
        if (attempts >= 12) return;
        attempts += 1;
        if (retryTimer !== null) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          attach();
        }, Math.min(900 * attempts, 4_000));
      }
    );
  };

  attach();

  return () => {
    stopped = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    unsub?.();
    unsub = null;
  };
}

export async function fetchChatThreadKeyOnce(
  threadId: string
): Promise<ChatThreadKeyRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', threadId));
    if (!snap.exists()) return null;
    const rec = {
      ...(snap.data() as Omit<ChatThreadKeyRecord, 'id'>),
      id: snap.id,
    };
    if (rec.threadType === 'group' && rec.mode === 'device') {
      rec.mode = 'cz';
    }
    return rec;
  } catch {
    return null;
  }
}

export async function saveChatThreadKeySetup(opts: {
  threadId: string;
  threadType: CivicMessageThreadType;
  groupId?: string;
  participants: string[];
  mode: 'cz' | 'device';
  recipients: RecipientKeyInfo[];
  updatedByCz: string;
  senderDeviceId?: string;
  keyId?: string;
  isSplitKey?: boolean;
  ownerCitizenDocId?: string;
  existingRecord?: ChatThreadKeyRecord | null;
  reuseRawKeyBytes?: Uint8Array | null;
  rotateKey?: boolean;
}): Promise<
  | { ok: true; record: ChatThreadKeyRecord; unwrapped: UnwrappedChatThreadKey }
  | { ok: false; error: string; missingCzIds?: string[] }
> {
  if (opts.threadType === 'group' && opts.mode === 'device') {
    return { ok: false, error: 'Encryption+ is not supported in group chats.' };
  }

  const participants = Array.from(
    new Set(opts.participants.map((p) => p.trim().toUpperCase()).filter(Boolean))
  )
    .sort()
    .slice(0, 30);
  if (participants.length < 2) {
    return { ok: false, error: 'Chat needs at least 2 participants to set up encryption.' };
  }

  const ownerCz = (opts.ownerCitizenDocId || opts.updatedByCz).trim().toUpperCase().slice(0, 40);
  const docId = makeChatThreadKeyDocId(opts.threadId, opts.isSplitKey, ownerCz);

  const shouldReuse = Boolean(
    opts.reuseRawKeyBytes &&
      opts.reuseRawKeyBytes.length === 32 &&
      !opts.rotateKey &&
      (!opts.existingRecord || opts.existingRecord.mode === 'none' || opts.mode === opts.existingRecord.mode)
  );
  const rawKeyBytes = shouldReuse ? opts.reuseRawKeyBytes! : generateChatCodeBytes();
  const codeFingerprint = await computeChatCodeFingerprint(rawKeyBytes);
  const keyId =
    opts.keyId ||
    (shouldReuse && opts.existingRecord?.keyId ? opts.existingRecord.keyId : generateShortKeyId());

  const { wrappedChatKeys, missingCzIds } = await wrapChatCodeForParticipants({
    rawKeyBytes,
    mode: opts.mode,
    recipients: opts.recipients,
  });

  if (missingCzIds.length > 0 || Object.keys(wrappedChatKeys).length === 0) {
    return {
      ok: false,
      missingCzIds,
      error:
        opts.mode === 'device'
          ? `Waiting for ${missingCzIds.length} member${missingCzIds.length === 1 ? '' : 's'} to register a device key for Encryption+.`
          : `Could not prepare encryption keys for ${missingCzIds.length} member${missingCzIds.length === 1 ? '' : 's'}.`,
    };
  }

  const nowIso = new Date().toISOString();
  const senderCz = opts.updatedByCz.trim().toUpperCase().slice(0, 40);
  const nextVersion = opts.existingRecord
    ? shouldReuse
      ? opts.existingRecord.keyVersion || 1
      : Math.min((opts.existingRecord.keyVersion || 1) + 1, 10000)
    : 1;

  const ackedByCitizenDocIds = [senderCz];
  const ackedByDeviceIds = opts.senderDeviceId ? [opts.senderDeviceId.slice(0, 64)] : [];

  const docData: Record<string, unknown> = {
    threadId: docId,
    threadType: opts.threadType,
    participants,
    mode: opts.mode,
    keyVersion: nextVersion,
    keyId,
    codeFingerprint,
    wrappedChatKeys,
    ackedByCitizenDocIds,
    ackedByDeviceIds,
    deliveryStatus: 'pending',
    ...(opts.isSplitKey ? { isSplitKey: true, ownerCitizenDocId: ownerCz } : {}),
    updatedByCitizenDocId: senderCz,
    createdAtIso: opts.existingRecord?.createdAtIso || nowIso,
    updatedAt: serverTimestamp(),
  };
  if (opts.threadType === 'group' && opts.groupId) {
    docData.groupId = opts.groupId.slice(0, 40);
  }
  if (!opts.existingRecord) {
    docData.createdAt = serverTimestamp();
  }

  const ref = doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', docId);
  await setDoc(ref, docData, { merge: Boolean(opts.existingRecord) });

  const key = await importChatCodeKey(rawKeyBytes);
  const record: ChatThreadKeyRecord = {
    id: docId,
    threadId: docId,
    threadType: opts.threadType,
    ...(opts.threadType === 'group' && opts.groupId ? { groupId: opts.groupId } : {}),
    participants,
    mode: opts.mode,
    keyVersion: nextVersion,
    keyId,
    codeFingerprint,
    wrappedChatKeys,
    ackedByCitizenDocIds,
    ackedByDeviceIds,
    deliveryStatus: 'pending',
    ...(opts.isSplitKey ? { isSplitKey: true, ownerCitizenDocId: ownerCz } : {}),
    updatedByCitizenDocId: senderCz,
    createdAtIso: opts.existingRecord?.createdAtIso || nowIso,
  };

  return {
    ok: true,
    record,
    unwrapped: {
      key,
      rawBytes: rawKeyBytes,
      keyId,
      keyVersion: nextVersion,
      mode: opts.mode,
      codeFingerprint,
    },
  };
}

/**
 * Confirms that this device unwrapped & saved the shared key to its local keyring.
 * Once every participant has received the key, immediately WIPES `wrappedChatKeys: {}`
 * and marks `deliveryStatus: 'received'` instead of deleting right away so the sender's
 * live listener reliably sees the confirmation, marks `peerAcked: true`, and then
 * deletes the empty ack stub from Firestore.
 */
export async function acknowledgeAndCleanupChatThreadKey(opts: {
  record: ChatThreadKeyRecord;
  myCzDocId: string;
  myDeviceId?: string;
}): Promise<{ wiped: boolean; deleted: boolean; ackedByCitizenDocIds: string[] }> {
  const myCz = opts.myCzDocId.trim().toUpperCase();
  const docId = opts.record.id || opts.record.threadId;
  const ref = doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', docId);

  const nextCzAcks = Array.from(
    new Set([...(opts.record.ackedByCitizenDocIds || []).map((c) => c.trim().toUpperCase()), myCz])
  ).slice(0, 30);
  const nextDevAcks = Array.from(
    new Set([
      ...(opts.record.ackedByDeviceIds || []),
      ...(opts.myDeviceId ? [opts.myDeviceId.slice(0, 64)] : []),
    ])
  ).slice(0, 60);

  const participants = (opts.record.participants || []).map((p) => p.trim().toUpperCase());
  const allReceived = participants.length > 0 && participants.every((p) => nextCzAcks.includes(p));

  try {
    await updateDoc(ref, {
      ackedByCitizenDocIds: nextCzAcks,
      ackedByDeviceIds: nextDevAcks,
      deliveryStatus: allReceived ? 'received' : 'pending',
      // Wipe all wrapped key material from Firestore the instant every participant has it locally
      ...(allReceived ? { wrappedChatKeys: {} } : {}),
      updatedByCitizenDocId: myCz,
      updatedAt: serverTimestamp(),
    });
    return { wiped: allReceived, deleted: false, ackedByCitizenDocIds: nextCzAcks };
  } catch {
    return { wiped: false, deleted: false, ackedByCitizenDocIds: nextCzAcks };
  }
}

export async function setChatThreadModeNone(opts: {
  threadId: string;
  threadType: CivicMessageThreadType;
  groupId?: string;
  participants: string[];
  updatedByCz: string;
  existingRecord?: ChatThreadKeyRecord | null;
}): Promise<boolean> {
  const participants = Array.from(
    new Set(opts.participants.map((p) => p.trim().toUpperCase()).filter(Boolean))
  )
    .sort()
    .slice(0, 30);
  if (participants.length < 2) return false;
  const nowIso = new Date().toISOString();
  const ref = doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', opts.threadId);

  const docData: Record<string, unknown> = {
    threadId: opts.threadId.slice(0, 90),
    threadType: opts.threadType,
    participants,
    mode: 'none',
    keyVersion: opts.existingRecord?.keyVersion || 1,
    wrappedChatKeys: opts.existingRecord?.wrappedChatKeys || {},
    updatedByCitizenDocId: opts.updatedByCz.trim().toUpperCase().slice(0, 40),
    createdAtIso: opts.existingRecord?.createdAtIso || nowIso,
    updatedAt: serverTimestamp(),
  };
  if (opts.existingRecord?.codeFingerprint) {
    docData.codeFingerprint = opts.existingRecord.codeFingerprint;
  }
  if (opts.threadType === 'group' && opts.groupId) {
    docData.groupId = opts.groupId.slice(0, 40);
  }
  if (!opts.existingRecord) {
    docData.createdAt = serverTimestamp();
  }

  try {
    await setDoc(ref, docData, { merge: Boolean(opts.existingRecord) });
    return true;
  } catch (err) {
    console.warn('Could not set chat mode to none:', (err as { code?: string })?.code || err);
    return false;
  }
}

export async function deleteChatThreadKeyDoc(threadId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatThreadKeys', threadId));
  } catch {
    // ignore if missing or unauthorized
  }
}
