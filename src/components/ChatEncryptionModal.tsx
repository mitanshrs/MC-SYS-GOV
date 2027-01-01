import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChatAutoBackupConfig,
  ChatBackupEncryptionKind,
  ChatBackupRecord,
  ChatEncryptionMode,
  CitizenDeviceKeyEntry,
  CivicMessage,
  StoredSymmetricChatKey,
} from '../types/civic';
import {
  buildDeviceTransferBundle,
  parseDeviceTransferBundle,
  StoredChatKeyPair,
  triggerJsonDownload,
} from '../lib/chatCrypto';
import {
  exportLocalDevicePhotosAsBase64,
  ExportedDevicePhoto,
} from '../lib/devicePhotoStore';
import {
  createEncryptedCloudBackup,
  decryptCloudBackupRecord,
  deleteEncryptedCloudBackup,
  listEncryptedCloudBackups,
} from '../lib/chatCloudBackup';

interface ChatEncryptionModalProps {
  citizenDocId: string;
  citizenUsername: string;
  activeMode: ChatEncryptionMode;
  isGroup?: boolean;
  settingUpMode?: 'cz' | 'device' | null;
  canUseEncryptionPlus?: boolean;
  peerChatOpen?: boolean;
  p2pConnected?: boolean;
  p2pOnlyKeys?: boolean;
  splitEnabled?: boolean;
  activeThreadId?: string;
  keyring?: StoredSymmetricChatKey[];
  autoBackupConfig?: ChatAutoBackupConfig;
  chatCodeFingerprint?: string;
  chatCodeVersion?: number;
  chatCodeValue?: string;
  currentDeviceId: string;
  registeredDevices: CitizenDeviceKeyEntry[];
  czKeyReady: boolean;
  czFingerprint: string;
  deviceKeyPair: StoredChatKeyPair | null;
  devicePrivateKey: CryptoKey | null;
  allMessages: CivicMessage[];
  archiveCount: number;
  localPhotoCount: number;
  busy: boolean;
  onClose: () => void;
  onSelectMode: (mode: ChatEncryptionMode) => Promise<void>;
  onToggleP2pOnlyKeys?: (enabled: boolean) => void;
  onToggleSplitEncryption?: (enabled: boolean) => void;
  onSendKeyViaP2p?: () => Promise<void>;
  onRedoEncryptionPlus?: () => Promise<void>;
  onRemoveEncryptionPlus?: () => Promise<void>;
  onConvertAllPlusToCz?: () => Promise<void>;
  onUpdateAutoBackupConfig?: (patch: Partial<ChatAutoBackupConfig>, sessionPassphrase?: string) => void;
  onGenerateDeviceKey: () => Promise<StoredChatKeyPair | null>;
  onRenameDevice: (label: string) => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onImportBundle: (
    keyPair: StoredChatKeyPair,
    messages: CivicMessage[],
    photos: ExportedDevicePhoto[]
  ) => Promise<void>;
  onRestoreCloudBackup: (
    messages: CivicMessage[],
    restoredKeyPair: StoredChatKeyPair | null,
    restoredKeys?: StoredSymmetricChatKey[]
  ) => Promise<void>;
  onClearArchive: () => void;
  onDeleteAllData: (opts: {
    clearArchive: boolean;
    clearPhotos: boolean;
    deleteDeviceKey: boolean;
  }) => Promise<void>;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ChatEncryptionModal({
  citizenDocId,
  citizenUsername,
  activeMode,
  isGroup = false,
  settingUpMode = null,
  canUseEncryptionPlus = false,
  peerChatOpen = false,
  p2pConnected = false,
  p2pOnlyKeys = false,
  splitEnabled = false,
  activeThreadId = '',
  keyring = [],
  autoBackupConfig = { enabled: false, encryptionKind: 'device_hybrid' },
  chatCodeFingerprint = '',
  chatCodeVersion = 0,
  chatCodeValue = '',
  currentDeviceId,
  registeredDevices,
  czKeyReady,
  czFingerprint,
  deviceKeyPair,
  devicePrivateKey,
  allMessages,
  archiveCount,
  localPhotoCount,
  busy,
  onClose,
  onSelectMode,
  onToggleP2pOnlyKeys,
  onToggleSplitEncryption,
  onSendKeyViaP2p,
  onRedoEncryptionPlus,
  onRemoveEncryptionPlus,
  onConvertAllPlusToCz,
  onUpdateAutoBackupConfig,
  onGenerateDeviceKey,
  onRenameDevice,
  onRemoveDevice,
  onImportBundle,
  onRestoreCloudBackup,
  onClearArchive,
  onDeleteAllData,
  notify,
}: ChatEncryptionModalProps) {
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exporting, setExporting] = useState(false);

  const [importPassphrase, setImportPassphrase] = useState('');
  const [pendingRawJson, setPendingRawJson] = useState('');
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);

  // Encrypted Cloud Backup (Database — strictly unreadable ciphertext)
  const [cloudLabel, setCloudLabel] = useState('');
  const [cloudEncKind, setCloudEncKind] = useState<ChatBackupEncryptionKind>('passphrase_aes_gcm');
  const [cloudPassphrase, setCloudPassphrase] = useState('');
  const [cloudIncludeDeviceKey, setCloudIncludeDeviceKey] = useState(false);
  const [cloudBackups, setCloudBackups] = useState<ChatBackupRecord[]>([]);
  const [loadingCloudBackups, setLoadingCloudBackups] = useState(false);
  const [savingCloudBackup, setSavingCloudBackup] = useState(false);
  const [cloudError, setCloudError] = useState('');
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmDeleteBackupId, setConfirmDeleteBackupId] = useState<string | null>(null);

  // Multi-device label & revoke state
  const [editingDeviceLabel, setEditingDeviceLabel] = useState(false);
  const [deviceLabelDraft, setDeviceLabelDraft] = useState(deviceKeyPair?.deviceLabel || '');
  const [confirmRemoveDeviceId, setConfirmRemoveDeviceId] = useState<string | null>(null);

  // Delete Data danger zone state (inline confirmation — never window.confirm)
  const [showDeleteDataConfirm, setShowDeleteDataConfirm] = useState(false);
  const [delClearArchive, setDelClearArchive] = useState(true);
  const [delClearPhotos, setDelClearPhotos] = useState(true);
  const [delDeviceKey, setDelDeviceKey] = useState(false);
  const [delCloudBackups, setDelCloudBackups] = useState(false);
  const [deletingAllData, setDeletingAllData] = useState(false);
  const [revealChatCode, setRevealChatCode] = useState(false);
  const [copiedChatCode, setCopiedChatCode] = useState(false);
  const [confirmConvertAllPlus, setConfirmConvertAllPlus] = useState(false);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const encryptedMessageCount = useMemo(
    () => allMessages.filter((m) => Boolean(m.encrypted && m.ciphertext && m.iv)).length,
    [allMessages]
  );

  const loadCloudBackups = useCallback(async () => {
    setLoadingCloudBackups(true);
    setCloudError('');
    try {
      const list = await listEncryptedCloudBackups(citizenDocId);
      setCloudBackups(list);
    } catch {
      setCloudError('Could not load saved encrypted backups.');
    } finally {
      setLoadingCloudBackups(false);
    }
  }, [citizenDocId]);

  useEffect(() => {
    void loadCloudBackups();
  }, [loadCloudBackups]);

  const handleSaveCloudBackup = async () => {
    setCloudError('');
    if (cloudEncKind === 'passphrase_aes_gcm' && cloudPassphrase.trim().length < 6) {
      setCloudError('Enter a backup passphrase of at least 6 characters.');
      return;
    }
    setSavingCloudBackup(true);
    try {
      const res = await createEncryptedCloudBackup({
        citizenDocId,
        label: cloudLabel.trim() || undefined,
        encryptionKind: cloudEncKind,
        passphrase: cloudEncKind === 'passphrase_aes_gcm' ? cloudPassphrase : undefined,
        includeDeviceKey: cloudEncKind === 'passphrase_aes_gcm' && cloudIncludeDeviceKey,
        deviceKeyPair,
        messages: allMessages,
        keys: keyring,
      });
      if (!res.ok) {
        setCloudError(res.error);
        return;
      }
      setCloudBackups((prev) => [res.record, ...prev]);
      setCloudLabel('');
      setCloudPassphrase('');
      setCloudIncludeDeviceKey(false);
      notify(
        `Saved encrypted backup (${res.record.keyCount || 0} keys, ${res.record.messageCount} latest messages).`,
        'success'
      );
    } finally {
      setSavingCloudBackup(false);
    }
  };

  const handleRestoreCloudBackup = async (record: ChatBackupRecord, passphrase?: string) => {
    setCloudError('');
    setRestoringId(record.id);
    try {
      const res = await decryptCloudBackupRecord({
        record,
        expectedCitizenDocId: citizenDocId,
        passphrase,
        devicePrivateKey,
      });
      if (!res.ok) {
        if (res.needsPassphrase) {
          setRestoreTargetId(record.id);
        }
        setCloudError(res.error);
        return;
      }
      await onRestoreCloudBackup(res.messages, res.deviceKeyPair, res.keys);
      setRestoreTargetId(null);
      setRestorePassphrase('');
      notify(
        `Restored ${res.keys.length} key${res.keys.length === 1 ? '' : 's'} + ${res.messages.length} encrypted messages from backup.`,
        'success'
      );
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteCloudBackup = async (backupId: string) => {
    setCloudError('');
    try {
      await deleteEncryptedCloudBackup(backupId);
      setCloudBackups((prev) => prev.filter((b) => b.id !== backupId));
      setConfirmDeleteBackupId(null);
      notify('Deleted encrypted database backup.', 'info');
    } catch {
      setCloudError('Could not delete backup.');
    }
  };

  const handleConfirmDeleteData = async () => {
    const nothingSelected =
      !delClearArchive && !delClearPhotos && !delDeviceKey && !delCloudBackups;
    if (nothingSelected || deletingAllData) return;
    setDeletingAllData(true);
    setCloudError('');
    try {
      if (delClearArchive || delClearPhotos || delDeviceKey) {
        await onDeleteAllData({
          clearArchive: delClearArchive,
          clearPhotos: delClearPhotos,
          deleteDeviceKey: delDeviceKey,
        });
      }
      if (delCloudBackups && cloudBackups.length > 0) {
        const failedIds: string[] = [];
        for (const bk of cloudBackups) {
          try {
            await deleteEncryptedCloudBackup(bk.id);
          } catch {
            failedIds.push(bk.id);
          }
        }
        setCloudBackups((prev) => prev.filter((b) => failedIds.includes(b.id)));
        if (failedIds.length > 0) {
          setCloudError(`Could not delete ${failedIds.length} cloud backup(s).`);
        } else {
          notify('Deleted saved encrypted cloud backups.', 'info');
        }
      }
      setShowDeleteDataConfirm(false);
      setDelDeviceKey(false);
      setDelCloudBackups(false);
    } finally {
      setDeletingAllData(false);
    }
  };

  const handleExport = async (includeAllData: boolean) => {
    if (!deviceKeyPair) {
      notify('Create a Device Encryption+ key first to download device data.', 'error');
      return;
    }
    setExporting(true);
    try {
      const photos = includeAllData
        ? await exportLocalDevicePhotosAsBase64(citizenDocId)
        : undefined;
      const bundle = await buildDeviceTransferBundle({
        deviceKeyPair,
        includeMessages: includeAllData ? allMessages : undefined,
        includePhotos: photos && photos.length > 0 ? photos : undefined,
        passphrase: exportPassphrase.trim() || undefined,
      });
      const safeCz = citizenDocId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const suffix = includeAllData ? 'device-data' : 'device-key';
      const dateStr = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(`${safeCz}_${suffix}_${dateStr}.json`, bundle);
      notify(
        includeAllData
          ? `Downloaded device key + ${allMessages.length} messages${
              photos && photos.length > 0 ? ` + ${photos.length} local photos` : ''
            }.`
          : 'Downloaded device-stored encryption key.',
        'success'
      );
    } catch {
      notify('Could not build backup file.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const runImport = async (rawJson: string, passphrase?: string) => {
    setImportError('');
    setNeedsPassphrase(false);
    setImporting(true);
    try {
      const res = await parseDeviceTransferBundle({
        rawJson,
        passphrase,
        expectedCitizenDocId: citizenDocId,
      });
      if (!res.ok) {
        if (res.needsPassphrase) {
          setNeedsPassphrase(true);
          setPendingRawJson(rawJson);
        }
        setImportError(res.error);
        return;
      }
      if (res.citizenMismatch) {
        notify('Backup key belonged to another CZ ID — bound safely to current citizen.', 'info');
      }
      await onImportBundle(res.keyPair, res.messages, res.photos);
      setPendingRawJson('');
      setImportPassphrase('');
      setNeedsPassphrase(false);
      setImportError('');
      const parts = ['device key'];
      if (res.messages.length > 0) parts.push(`${res.messages.length} messages`);
      if (res.photos.length > 0) parts.push(`${res.photos.length} local photos`);
      notify(`Transferred ${parts.join(' + ')} onto this device.`, 'success');
    } catch {
      setImportError('Failed to import backup file.');
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setPendingRawJson(text);
      await runImport(text, importPassphrase);
    } catch {
      setImportError('Could not read the selected file.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="truncate">Message Encryption &amp; Key Transfer</span>
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {citizenUsername} ({citizenDocId})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Encryption Mode Selector (None / Normal / Plus) */}
          <div className="space-y-2.5">
            <div>
              <h4 className="text-xs font-bold text-slate-900">Choose Encryption Type (This Chat)</h4>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Every chat starts as <strong>None</strong> and uses its own shared key. <strong>Encryption</strong> keeps chats unreadable to anyone without the key. <strong>Encryption+</strong> keeps chats unreadable to anyone — even with full database access.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {/* None (Plain Text) */}
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSelectMode('none')}
                className={`text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                  activeMode === 'none'
                    ? 'bg-slate-100 border-slate-500 ring-1 ring-slate-500'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <ShieldOff className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>None</span>
                  </span>
                  {activeMode === 'none' && (
                    <CheckCircle2 className="w-4 h-4 text-slate-700 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-snug">
                  <strong>Default for new chats.</strong> Sends plain text until encryption setup finishes.
                </p>
                <p className="text-[10px] font-mono text-slate-500">Encryption inactive</p>
              </button>

              {/* Normal (CZ Encryption) */}
              <button
                type="button"
                disabled={busy || settingUpMode === 'cz'}
                onClick={() => void onSelectMode('cz')}
                className={`text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-1.5 disabled:opacity-70 ${
                  activeMode === 'cz'
                    ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>Encryption</span>
                  </span>
                  {activeMode === 'cz' && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-snug">
                  <strong>Cannot be read without the key.</strong> Shared with chat members and readable on every device signed into their CZ ID.
                </p>
                <p className="text-[10px] font-mono text-slate-500 break-all">
                  {settingUpMode === 'cz'
                    ? 'Setting up chat code…'
                    : activeMode === 'cz' && chatCodeFingerprint
                      ? `Active · ${chatCodeFingerprint}`
                      : czKeyReady
                        ? `CZ key · ${czFingerprint}`
                        : 'Created when you turn this on'}
                </p>
              </button>

              {/* Plus (Device Encryption+) — DMs ONLY, locked until both open / P2P / shared key exists */}
              <button
                type="button"
                disabled={busy || isGroup || settingUpMode === 'device' || !canUseEncryptionPlus}
                onClick={() => void onSelectMode('device')}
                className={`text-left p-3 rounded-xl border transition-colors space-y-1.5 ${
                  isGroup || !canUseEncryptionPlus
                    ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                    : activeMode === 'device'
                      ? 'bg-indigo-50 border-indigo-400 ring-1 ring-indigo-400 cursor-pointer'
                      : 'bg-white border-slate-200 hover:bg-slate-50 cursor-pointer'
                } disabled:opacity-70`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    <span>Encryption+</span>
                  </span>
                  {!isGroup && activeMode === 'device' && (
                    <CheckCircle2 className="w-4 h-4 text-indigo-700 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-snug">
                  {isGroup ? (
                    <span>Not supported in group chats (1-to-1 chats only).</span>
                  ) : !canUseEncryptionPlus ? (
                    <span><strong>Unreadable even with full database access.</strong> Locked until both users open this chat (or connect P2P) to make &amp; share a device-only key.</span>
                  ) : (
                    <>
                      <strong>Unreadable even with full database access.</strong> Key lives on devices only (removed from DB once shared). Plain text stays used until confirmed.
                    </>
                  )}
                </p>
                <p className="text-[10px] font-mono text-slate-500 break-all">
                  {isGroup
                    ? 'Groups use None or Encryption'
                    : settingUpMode === 'device'
                      ? 'Sharing device key…'
                      : !canUseEncryptionPlus
                        ? peerChatOpen
                          ? 'Ready when peer opens'
                          : 'Waiting for both chats open'
                        : activeMode === 'device'
                          ? 'Active on this device'
                          : 'Ready to turn on'}
                </p>
              </button>
            </div>

            {/* Security Settings: P2P-only Keys + Split Encryption + Encryption+ Controls */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
              <label className="flex items-start gap-2 text-[11px] text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={p2pOnlyKeys}
                  onChange={(e) => onToggleP2pOnlyKeys?.(e.target.checked)}
                  className="mt-0.5 accent-emerald-700 rounded cursor-pointer"
                />
                <span>
                  <strong>Only accept encryption keys through P2P</strong> — ignores database-shared keys on this device.
                </span>
              </label>

              {!isGroup && activeThreadId && (
                <label className="flex items-start gap-2 text-[11px] text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={splitEnabled}
                    onChange={(e) => onToggleSplitEncryption?.(e.target.checked)}
                    className="mt-0.5 accent-indigo-700 rounded cursor-pointer"
                  />
                  <span>
                    <strong>Split encryption (this chat)</strong> — send your messages with your own mode (e.g. one player uses Normal Encryption while the other uses Encryption+).
                  </span>
                </label>
              )}

              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-200">
                {!isGroup && p2pConnected && onSendKeyViaP2p && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSendKeyViaP2p()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>Send Key via P2P</span>
                  </button>
                )}
                {!isGroup && activeThreadId && onRedoEncryptionPlus && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRedoEncryptionPlus()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-indigo-800 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Redo Encryption+</span>
                  </button>
                )}
                {!isGroup && activeThreadId && onRemoveEncryptionPlus && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRemoveEncryptionPlus()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <ShieldOff className="w-3 h-3" />
                    <span>Remove Encryption+</span>
                  </button>
                )}
                {onConvertAllPlusToCz && !confirmConvertAllPlus && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmConvertAllPlus(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Make Every Encryption+ Chat → Encryption</span>
                  </button>
                )}
                {onConvertAllPlusToCz && confirmConvertAllPlus && (
                  <div className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-300 rounded-lg px-2 py-1 text-[10px]">
                    <span className="font-semibold text-amber-900">Convert all?</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmConvertAllPlus(false);
                        void onConvertAllPlusToCz();
                      }}
                      className="px-1.5 py-0.5 font-bold text-white bg-amber-700 hover:bg-amber-800 rounded cursor-pointer"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmConvertAllPlus(false)}
                      className="px-1.5 py-0.5 font-semibold text-slate-700 bg-white border border-slate-200 rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Local Keyring (CZ + Device Keys stored on this device) */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[11px] font-bold text-slate-900">
                  Local Keys on This Device ({keyring.length})
                </h4>
                <span className="text-[10px] text-slate-500">
                  CZ + Device keys used to decrypt by Key ID
                </span>
              </div>
              {keyring.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No chat keys saved on this device yet. Plain text is used until a key is shared and received.
                </p>
              ) : (
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {keyring.map((k) => {
                    const isThisChat = Boolean(activeThreadId && k.threadId === activeThreadId);
                    return (
                      <div
                        key={k.keyId}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[10px] ${
                          isThisChat ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-mono font-bold text-slate-900 truncate">
                            Key: {k.keyId}
                            {isThisChat ? ' · This chat' : ''}
                          </p>
                          <p className="text-slate-500 truncate">
                            {k.scope === 'device' ? 'Encryption+ (Device)' : 'Encryption (CZ)'} ·{' '}
                            {k.peerAcked ? 'Received' : 'Waiting for device'} ·{' '}
                            {k.sharedVia.toUpperCase()}
                            {k.isSplitKey ? ' · Split' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(k.keyId).then(() => {
                              setCopiedKeyId(k.keyId);
                              window.setTimeout(() => setCopiedKeyId((p) => (p === k.keyId ? null : p)), 1500);
                            });
                          }}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 font-semibold text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer shrink-0"
                        >
                          <Copy className="w-2.5 h-2.5" />
                          <span>{copiedKeyId === k.keyId ? 'Copied' : 'ID'}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Per-Chat Shared Encryption Code Panel */}
            {chatCodeFingerprint && activeMode !== 'none' && (
              <div
                className={`rounded-xl border p-3 space-y-2 ${
                  activeMode === 'device'
                    ? 'bg-indigo-50/70 border-indigo-200'
                    : 'bg-emerald-50/70 border-emerald-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-900 truncate">
                      This Chat&apos;s Encryption Code (v{chatCodeVersion || 1})
                    </p>
                    <p className="text-[10px] font-mono text-slate-600 truncate">
                      Fingerprint: {chatCodeFingerprint}
                    </p>
                  </div>
                  {chatCodeValue && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setRevealChatCode((v) => !v)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        {revealChatCode ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                        <span>{revealChatCode ? 'Hide' : 'View'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(chatCodeValue).then(() => {
                            setCopiedChatCode(true);
                            notify('Copied chat encryption code.', 'info');
                            window.setTimeout(() => setCopiedChatCode(false), 1800);
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedChatCode ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}
                </div>
                {chatCodeValue && revealChatCode && (
                  <p className="text-[10px] font-mono bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 break-all text-slate-800 select-all">
                    {chatCodeValue}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Registered Devices (Multi-Device Support for Encryption+) */}
          <div className="bg-indigo-50/50 border border-indigo-200 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  <span>Registered Devices ({registeredDevices.length}/10)</span>
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Encryption+ messages wrap for <strong>every registered device</strong> here. Remove a lost device so future Encryption+ messages exclude it.
                </p>
              </div>
              {!deviceKeyPair && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onGenerateDeviceKey()}
                  className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
                >
                  Register This Device
                </button>
              )}
            </div>

            {deviceKeyPair && editingDeviceLabel && (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  maxLength={40}
                  value={deviceLabelDraft}
                  onChange={(e) => setDeviceLabelDraft(e.target.value)}
                  placeholder="Device name (e.g. Home PC, Phone)"
                  className="flex-1 min-w-0 px-2.5 py-1 text-xs bg-white border border-indigo-300 rounded-lg"
                />
                <button
                  type="button"
                  disabled={busy || !deviceLabelDraft.trim()}
                  onClick={() => {
                    void onRenameDevice(deviceLabelDraft.trim()).then(() => {
                      setEditingDeviceLabel(false);
                    });
                  }}
                  className="px-2.5 py-1 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingDeviceLabel(false)}
                  className="px-2 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {registeredDevices.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No device keys registered yet. Normal (CZ ID) messages work across all devices automatically.
              </p>
            ) : (
              <div className="space-y-1.5">
                {registeredDevices.map((dev) => {
                  const isThis =
                    dev.deviceId === currentDeviceId ||
                    (deviceKeyPair && dev.publicKeyJwk === deviceKeyPair.publicKeyJwk);
                  const isConfirm = confirmRemoveDeviceId === dev.deviceId;
                  return (
                    <div
                      key={dev.deviceId}
                      className={`bg-white border rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 ${
                        isThis ? 'border-indigo-300' : 'border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{dev.label || dev.deviceId}</span>
                          {isThis && (
                            <span className="text-[9px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5 shrink-0">
                              This device
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {dev.fingerprint}
                          {dev.updatedAt
                            ? ` · ${new Date(dev.updatedAt).toLocaleDateString()}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isThis && deviceKeyPair && !editingDeviceLabel && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeviceLabelDraft(dev.label || deviceKeyPair.deviceLabel || '');
                              setEditingDeviceLabel(true);
                            }}
                            className="p-1 text-slate-500 hover:text-indigo-700 rounded cursor-pointer"
                            title="Rename this device"
                            aria-label="Rename this device"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {isConfirm ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                void onRemoveDevice(dev.deviceId).then(() => {
                                  setConfirmRemoveDeviceId(null);
                                });
                              }}
                              className="px-1.5 py-1 text-[10px] font-semibold text-white bg-red-700 hover:bg-red-800 rounded cursor-pointer"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveDeviceId(null)}
                              className="px-1.5 py-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveDeviceId(dev.deviceId)}
                            className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                            title="Revoke device"
                            aria-label={`Remove ${dev.label || dev.deviceId}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Encrypted Database Backup (Unreadable ciphertext stored in Firestore) */}
          <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>Encrypted Backup (Keys + Latest 100 Messages)</span>
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Stores your local keyring ({keyring.length} key{keyring.length === 1 ? '' : 's'}) and only the <strong>latest 100</strong> encrypted messages ({Math.min(100, encryptedMessageCount)}/{encryptedMessageCount}) as unreadable ciphertext so backups never fill up.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingCloudBackups}
                onClick={() => void loadCloudBackups()}
                className="p-1.5 text-slate-500 hover:text-emerald-800 rounded-lg cursor-pointer shrink-0"
                title="Refresh backups"
                aria-label="Refresh backups"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCloudBackups ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {onUpdateAutoBackupConfig && (
              <div className="bg-white/80 border border-emerald-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-start gap-2 text-[11px] text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(autoBackupConfig.enabled)}
                    onChange={(e) => {
                      const nextEnabled = e.target.checked;
                      if (nextEnabled && cloudEncKind === 'passphrase_aes_gcm' && cloudPassphrase.trim().length < 6) {
                        setCloudError('Enter a passphrase (min 6 chars) or pick Device Key Locked for Auto-Backup.');
                        return;
                      }
                      onUpdateAutoBackupConfig(
                        { enabled: nextEnabled, encryptionKind: cloudEncKind },
                        cloudEncKind === 'passphrase_aes_gcm' ? cloudPassphrase : ''
                      );
                    }}
                    className="mt-0.5 accent-emerald-700 rounded cursor-pointer"
                  />
                  <span>
                    <strong>Auto-Backup</strong> (replaces previous auto-backup; stores keys + latest 100 messages)
                  </span>
                </label>
                {autoBackupConfig.lastBackupAtIso && (
                  <span className="text-[10px] font-mono text-emerald-800">
                    Last: {new Date(autoBackupConfig.lastBackupAtIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setCloudEncKind('passphrase_aes_gcm');
                  setCloudError('');
                }}
                className={`text-left px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer ${
                  cloudEncKind === 'passphrase_aes_gcm'
                    ? 'bg-white border-emerald-500 ring-1 ring-emerald-500 text-slate-900'
                    : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                }`}
              >
                <p className="font-bold">Passphrase Locked</p>
                <p className="text-[10px] text-slate-500">Restore on any device with your passphrase</p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCloudEncKind('device_hybrid');
                  setCloudIncludeDeviceKey(false);
                  setCloudError('');
                }}
                className={`text-left px-2.5 py-2 rounded-lg border text-[11px] cursor-pointer ${
                  cloudEncKind === 'device_hybrid'
                    ? 'bg-white border-indigo-500 ring-1 ring-indigo-500 text-slate-900'
                    : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                }`}
              >
                <p className="font-bold">Device Key Locked</p>
                <p className="text-[10px] text-slate-500">Unlocks only with this device key</p>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                maxLength={80}
                value={cloudLabel}
                onChange={(e) => setCloudLabel(e.target.value)}
                placeholder="Backup label (optional)"
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
              {cloudEncKind === 'passphrase_aes_gcm' && (
                <input
                  type="password"
                  value={cloudPassphrase}
                  onChange={(e) => setCloudPassphrase(e.target.value)}
                  placeholder="Passphrase (min 6 chars) *"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              )}
            </div>

            {cloudEncKind === 'passphrase_aes_gcm' && deviceKeyPair && (
              <label className="flex items-start gap-2 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloudIncludeDeviceKey}
                  onChange={(e) => setCloudIncludeDeviceKey(e.target.checked)}
                  className="mt-0.5 accent-emerald-700 rounded cursor-pointer"
                />
                <span>
                  Also include my <strong>Device Encryption+ key</strong> inside this passphrase-locked backup (still unreadable in the database).
                </span>
              </label>
            )}

            <button
              type="button"
              disabled={
                savingCloudBackup ||
                (cloudEncKind === 'device_hybrid' && !deviceKeyPair)
              }
              onClick={() => void handleSaveCloudBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{savingCloudBackup ? 'Encrypting & Backing Up...' : 'Backup Encrypted Messages'}</span>
            </button>

            {cloudError && (
              <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {cloudError}
              </p>
            )}

            {cloudBackups.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-emerald-200/80">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  Saved Encrypted Backups ({cloudBackups.length})
                </p>
                {cloudBackups.map((bk) => {
                  const isPass = bk.encryptionKind === 'passphrase_aes_gcm';
                  const isConfirmDel = confirmDeleteBackupId === bk.id;
                  const isPromptPass = restoreTargetId === bk.id;
                  const dateLabel = bk.createdAtIso
                    ? new Date(bk.createdAtIso).toLocaleString()
                    : '';
                  return (
                    <div
                      key={bk.id}
                      className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-slate-900 truncate">
                            {bk.label || 'Encrypted Backup'}
                          </p>
                          <p className="text-[10px] text-slate-500 break-words">
                            {bk.keyCount ?? 0} key{(bk.keyCount ?? 0) === 1 ? '' : 's'} ·{' '}
                            {bk.messageCount} msg{bk.messageCount === 1 ? '' : 's'} ·{' '}
                            {isPass ? 'Passphrase Locked' : 'Device Key Locked'}
                            {bk.isAutoBackup ? ' · Auto' : ''}
                            {bk.includesDeviceKey ? ' · Includes RSA Key' : ''}
                            {dateLabel ? ` · ${dateLabel}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={restoringId === bk.id}
                            onClick={() => {
                              if (isPass) {
                                setRestoreTargetId(isPromptPass ? null : bk.id);
                                setRestorePassphrase('');
                                setCloudError('');
                              } else {
                                void handleRestoreCloudBackup(bk);
                              }
                            }}
                            className="px-2 py-1 text-[10px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded cursor-pointer disabled:opacity-50"
                          >
                            {restoringId === bk.id ? 'Restoring...' : 'Restore'}
                          </button>
                          {isConfirmDel ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteCloudBackup(bk.id)}
                                className="px-1.5 py-1 text-[10px] font-semibold text-white bg-red-700 hover:bg-red-800 rounded cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteBackupId(null)}
                                className="px-1.5 py-1 text-[10px] font-semibold text-slate-600 bg-slate-100 rounded cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBackupId(bk.id)}
                              className="p-1 text-slate-400 hover:text-red-700 rounded cursor-pointer"
                              aria-label="Delete backup"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      {isPromptPass && (
                        <div className="flex gap-1.5">
                          <input
                            type="password"
                            value={restorePassphrase}
                            onChange={(e) => setRestorePassphrase(e.target.value)}
                            placeholder="Enter backup passphrase"
                            className="flex-1 min-w-0 px-2.5 py-1 text-[11px] bg-slate-50 border border-slate-300 rounded-lg"
                          />
                          <button
                            type="button"
                            disabled={restoringId === bk.id || !restorePassphrase.trim()}
                            onClick={() => void handleRestoreCloudBackup(bk, restorePassphrase)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            Unlock
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Download / Export Device Data (Key + Messages + Local Photos) */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  <span>Download Device Data (Key, Messages &amp; Photos)</span>
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Exports <strong>only your device-stored key</strong> (never the CZ key), plus optionally all messages ({allMessages.length}) and local on-device direct photos ({localPhotoCount}).
                </p>
              </div>
            </div>

            {!deviceKeyPair ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onGenerateDeviceKey()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Create Device Key on This Device</span>
              </button>
            ) : (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Optional Backup Passphrase
                  </label>
                  <input
                    type="password"
                    value={exportPassphrase}
                    onChange={(e) => setExportPassphrase(e.target.value)}
                    placeholder="Leave blank for plain JSON, or set a passphrase to lock the key file"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExport(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Device Key</span>
                  </button>
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => void handleExport(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      Download Device Data ({allMessages.length} msgs · {localPhotoCount} photos)
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Transfer / Import Device Data */}
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Transfer Device Data to This Device</span>
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Import a downloaded device-data file (`.json`) to restore your device key, messages, and local on-device photos onto this device.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{importing ? 'Importing...' : 'Choose Backup File (.json)'}</span>
              </button>
              {archiveCount > 0 && (
                <button
                  type="button"
                  onClick={onClearArchive}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer"
                >
                  Clear local archive ({archiveCount})
                </button>
              )}
            </div>

            {needsPassphrase && (
              <div className="space-y-2 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                <p className="text-[11px] font-semibold text-amber-900">
                  Enter passphrase to unlock this backup file:
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={importPassphrase}
                    onChange={(e) => setImportPassphrase(e.target.value)}
                    placeholder="Backup passphrase"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-amber-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={importing || !importPassphrase.trim()}
                    onClick={() => void runImport(pendingRawJson, importPassphrase)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Unlock &amp; Import
                  </button>
                </div>
              </div>
            )}

            {importError && !needsPassphrase && (
              <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {importError}
              </p>
            )}
          </div>

          {/* Delete Data (Danger Zone — inline confirmation, no browser popups) */}
          <div className="bg-red-50/70 border border-red-200 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5 text-red-700 shrink-0" />
                  <span>Delete Data</span>
                </h4>
                <p className="text-[11px] text-red-800/90 mt-0.5">
                  Clear local device archive, on-device photos, this device&apos;s Encryption+ key, or saved encrypted cloud backups.
                </p>
              </div>
              {!showDeleteDataConfirm && (
                <button
                  type="button"
                  disabled={busy || deletingAllData}
                  onClick={() => setShowDeleteDataConfirm(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Data</span>
                </button>
              )}
            </div>

            {showDeleteDataConfirm && (
              <div className="bg-white border border-red-200 rounded-lg p-3 space-y-2.5">
                <p className="text-[11px] font-semibold text-slate-900">
                  Choose what to delete permanently:
                </p>
                <div className="space-y-1.5 text-[11px] text-slate-700">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={delClearArchive}
                      onChange={(e) => setDelClearArchive(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-red-700 focus:ring-red-700/30"
                    />
                    <span>
                      <strong>Local message archive</strong> ({archiveCount} saved message{archiveCount === 1 ? '' : 's'})
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={delClearPhotos}
                      onChange={(e) => setDelClearPhotos(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-red-700 focus:ring-red-700/30"
                    />
                    <span>
                      <strong>On-device direct photos</strong> ({localPhotoCount} photo{localPhotoCount === 1 ? '' : 's'} in browser storage)
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={delDeviceKey}
                      disabled={!deviceKeyPair}
                      onChange={(e) => setDelDeviceKey(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-red-700 focus:ring-red-700/30 disabled:opacity-40"
                    />
                    <span className={!deviceKeyPair ? 'text-slate-400' : ''}>
                      <strong>This device&apos;s Encryption+ key</strong> — unregisters this device and wipes its private key locally. Previous Encryption+ messages will become unreadable here unless backed up or on another device.
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={delCloudBackups}
                      disabled={cloudBackups.length === 0}
                      onChange={(e) => setDelCloudBackups(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-red-700 focus:ring-red-700/30 disabled:opacity-40"
                    />
                    <span className={cloudBackups.length === 0 ? 'text-slate-400' : ''}>
                      <strong>All saved encrypted cloud backups</strong> ({cloudBackups.length} backup{cloudBackups.length === 1 ? '' : 's'} in database)
                    </span>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={
                      deletingAllData ||
                      (!delClearArchive && !delClearPhotos && !delDeviceKey && !delCloudBackups)
                    }
                    onClick={() => void handleConfirmDeleteData()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingAllData ? 'Deleting...' : 'Confirm Delete'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={deletingAllData}
                    onClick={() => {
                      setShowDeleteDataConfirm(false);
                      setDelDeviceKey(false);
                      setDelCloudBackups(false);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
