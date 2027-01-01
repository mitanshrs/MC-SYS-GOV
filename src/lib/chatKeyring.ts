import type {
  ChatAutoBackupConfig,
  ChatEncryptionMode,
  ChatThreadSplitSettings,
  StoredSymmetricChatKey,
} from '../types/civic';

export const CHAT_KEYRING_PREFIX = 'civic_chat_keyring_v1_';
export const CHAT_P2P_ONLY_KEYS_PREFIX = 'civic_chat_p2p_only_keys_v1_';
export const CHAT_SPLIT_SETTINGS_PREFIX = 'civic_chat_split_settings_v1_';
export const CHAT_AUTO_BACKUP_PREFIX = 'civic_chat_auto_backup_v1_';

function normCz(cz: string): string {
  return (cz || '').trim().toUpperCase();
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

/** Generates a readable per-chat key ID such as `38362_972`. */
export function generateShortKeyId(): string {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const left = String(10000 + (buf[0] % 90000));
  const right = String(100 + (buf[1] % 900));
  return `${left}_${right}`;
}

export function rawBytesToKeyB64(rawBytes: Uint8Array): string {
  return bytesToBase64(rawBytes);
}

export function keyB64ToRawBytes(b64: string): Uint8Array | null {
  try {
    const out = base64ToBytes(b64);
    return out.length === 32 ? out : null;
  } catch {
    return null;
  }
}

export function loadLocalKeyring(czDocId: string): StoredSymmetricChatKey[] {
  const cz = normCz(czDocId);
  if (!cz) return [];
  try {
    const raw = localStorage.getItem(`${CHAT_KEYRING_PREFIX}${cz}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredSymmetricChatKey =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as StoredSymmetricChatKey).keyId === 'string' &&
            typeof (item as StoredSymmetricChatKey).threadId === 'string' &&
            ((item as StoredSymmetricChatKey).scope === 'cz' ||
              (item as StoredSymmetricChatKey).scope === 'device') &&
            typeof (item as StoredSymmetricChatKey).rawKeyB64 === 'string'
        )
    );
  } catch {
    return [];
  }
}

export function saveLocalKeyring(czDocId: string, keys: StoredSymmetricChatKey[]): void {
  const cz = normCz(czDocId);
  if (!cz) return;
  try {
    // Keep up to 300 most recent symmetric keys to protect localStorage quota
    const trimmed = [...keys]
      .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      .slice(0, 300);
    localStorage.setItem(`${CHAT_KEYRING_PREFIX}${cz}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLocalKeyring(czDocId: string): void {
  const cz = normCz(czDocId);
  if (!cz) return;
  try {
    localStorage.removeItem(`${CHAT_KEYRING_PREFIX}${cz}`);
  } catch {
    // ignore
  }
}

export function upsertKeyringEntry(
  czDocId: string,
  entry: StoredSymmetricChatKey
): StoredSymmetricChatKey[] {
  const list = loadLocalKeyring(czDocId);
  const idx = list.findIndex((k) => k.keyId === entry.keyId);
  if (idx >= 0) {
    const prev = list[idx];
    const next = [...list];
    next[idx] = {
      ...prev,
      ...entry,
      // Once acked, never regress peerAcked back to false
      peerAcked: Boolean(prev.peerAcked || entry.peerAcked),
    };
    saveLocalKeyring(czDocId, next);
    return next;
  }
  const next = [entry, ...list];
  saveLocalKeyring(czDocId, next);
  return next;
}

export function markKeyringEntryAcked(
  czDocId: string,
  keyId: string
): StoredSymmetricChatKey[] {
  const list = loadLocalKeyring(czDocId);
  let changed = false;
  const next = list.map((k) => {
    if (k.keyId !== keyId || k.peerAcked) return k;
    changed = true;
    return { ...k, peerAcked: true };
  });
  if (changed) saveLocalKeyring(czDocId, next);
  return next;
}

export function removeThreadDeviceKeysFromKeyring(
  czDocId: string,
  threadId: string,
  onlyKeyId?: string
): StoredSymmetricChatKey[] {
  const list = loadLocalKeyring(czDocId);
  const next = list.filter((k) => {
    if (k.threadId !== threadId || k.scope !== 'device') return true;
    if (onlyKeyId) return k.keyId !== onlyKeyId;
    return false;
  });
  saveLocalKeyring(czDocId, next);
  return next;
}

export function findKeyringKeyById(
  keys: StoredSymmetricChatKey[],
  keyId?: string
): StoredSymmetricChatKey | null {
  if (!keyId) return null;
  return keys.find((k) => k.keyId === keyId) || null;
}

/**
 * Finds the newest active key for a chat thread matching the desired scope.
 * When `requireAcked` is true (used when sending messages), only returns keys
 * that have been received by at least one other device.
 */
export function getActiveKeyringKeyForThread(
  keys: StoredSymmetricChatKey[],
  threadId: string,
  scope: 'cz' | 'device',
  opts?: { requireAcked?: boolean; ownerCzDocId?: string; isSplit?: boolean }
): StoredSymmetricChatKey | null {
  const ownerUpper = opts?.ownerCzDocId ? normCz(opts.ownerCzDocId) : undefined;
  const matches = keys.filter((k) => {
    if (k.threadId !== threadId || k.scope !== scope) return false;
    if (opts?.requireAcked && !k.peerAcked) return false;
    if (opts?.isSplit !== undefined && ownerUpper) {
      if (opts.isSplit) {
        return Boolean(k.isSplitKey && normCz(k.ownerCzDocId || '') === ownerUpper);
      }
      // Standard mode prefers non-split keys (or own key if none)
      return !k.isSplitKey;
    }
    return true;
  });
  if (matches.length === 0) return null;
  matches.sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''));
  return matches[0];
}

export function mergeKeyringFromBackup(
  czDocId: string,
  incomingKeys: StoredSymmetricChatKey[]
): StoredSymmetricChatKey[] {
  const current = loadLocalKeyring(czDocId);
  const byId = new Map<string, StoredSymmetricChatKey>();
  for (const k of current) byId.set(k.keyId, k);
  for (const inc of incomingKeys) {
    if (!inc || !inc.keyId || !inc.threadId || !inc.rawKeyB64) continue;
    if (inc.scope !== 'cz' && inc.scope !== 'device') continue;
    const prev = byId.get(inc.keyId);
    if (prev) {
      byId.set(inc.keyId, {
        ...prev,
        ...inc,
        peerAcked: Boolean(prev.peerAcked || inc.peerAcked),
      });
    } else {
      byId.set(inc.keyId, inc);
    }
  }
  const merged = Array.from(byId.values());
  saveLocalKeyring(czDocId, merged);
  return merged;
}

// ---------------------------------------------------------------------------
// Setting: Only accept encryption keys through P2P
// ---------------------------------------------------------------------------
export function loadP2pOnlyKeysSetting(czDocId: string): boolean {
  const cz = normCz(czDocId);
  if (!cz) return false;
  try {
    return localStorage.getItem(`${CHAT_P2P_ONLY_KEYS_PREFIX}${cz}`) === '1';
  } catch {
    return false;
  }
}

export function saveP2pOnlyKeysSetting(czDocId: string, enabled: boolean): void {
  const cz = normCz(czDocId);
  if (!cz) return;
  try {
    localStorage.setItem(`${CHAT_P2P_ONLY_KEYS_PREFIX}${cz}`, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Per-chat Split Encryption settings
// ---------------------------------------------------------------------------
export function loadThreadSplitSettingsMap(
  czDocId: string
): Record<string, ChatThreadSplitSettings> {
  const cz = normCz(czDocId);
  if (!cz) return {};
  try {
    const raw = localStorage.getItem(`${CHAT_SPLIT_SETTINGS_PREFIX}${cz}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ChatThreadSplitSettings>;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, ChatThreadSplitSettings> = {};
    for (const [tid, val] of Object.entries(parsed)) {
      if (val && typeof val === 'object') {
        const mode: ChatEncryptionMode =
          val.myOutgoingMode === 'cz' || val.myOutgoingMode === 'device' || val.myOutgoingMode === 'none'
            ? val.myOutgoingMode
            : 'none';
        clean[tid] = {
          splitEnabled: Boolean(val.splitEnabled),
          myOutgoingMode: mode,
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveThreadSplitSettingsMap(
  czDocId: string,
  map: Record<string, ChatThreadSplitSettings>
): void {
  const cz = normCz(czDocId);
  if (!cz) return;
  try {
    localStorage.setItem(`${CHAT_SPLIT_SETTINGS_PREFIX}${cz}`, JSON.stringify(map));
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Auto-backup config (local preferences; never stores passphrase on disk/DB)
// ---------------------------------------------------------------------------
export function loadAutoBackupConfig(czDocId: string): ChatAutoBackupConfig {
  const cz = normCz(czDocId);
  const fallback: ChatAutoBackupConfig = { enabled: false, encryptionKind: 'device_hybrid' };
  if (!cz) return fallback;
  try {
    const raw = localStorage.getItem(`${CHAT_AUTO_BACKUP_PREFIX}${cz}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ChatAutoBackupConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      encryptionKind:
        parsed.encryptionKind === 'passphrase_aes_gcm' ? 'passphrase_aes_gcm' : 'device_hybrid',
      lastBackupAtIso:
        typeof parsed.lastBackupAtIso === 'string' ? parsed.lastBackupAtIso : undefined,
      lastMessageCount:
        typeof parsed.lastMessageCount === 'number' ? parsed.lastMessageCount : undefined,
    };
  } catch {
    return fallback;
  }
}

export function saveAutoBackupConfig(czDocId: string, cfg: ChatAutoBackupConfig): void {
  const cz = normCz(czDocId);
  if (!cz) return;
  try {
    localStorage.setItem(`${CHAT_AUTO_BACKUP_PREFIX}${cz}`, JSON.stringify(cfg));
  } catch {
    // ignore
  }
}

/**
 * Helper to make a split-key doc ID in `chatThreadKeys` so Player 1 and Player 2
 * can exchange independent keys simultaneously without overwriting each other.
 */
export function makeChatThreadKeyDocId(
  threadId: string,
  isSplitKey?: boolean,
  ownerCzDocId?: string
): string {
  const base = threadId.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (isSplitKey && ownerCzDocId) {
    const safeCz = ownerCzDocId.trim().toUpperCase().replace(/[^a-zA-Z0-9_-]/g, '_');
    return `${base}__${safeCz}`.slice(0, 90);
  }
  return base.slice(0, 90);
}

/** Strips `__CZ-XXXX` suffix when mapping a handoff doc back to its base chat threadId. */
export function getBaseThreadIdFromKeyDocId(docId: string): string {
  const idx = docId.indexOf('__');
  return idx > 0 ? docId.slice(0, idx) : docId;
}
