import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Check,
  CheckCheck,
  Compass,
  Copy,
  CreditCard,
  Crown,
  Download,
  FileText,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Radio,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Send,
  Settings2,
  Share2,
  Shield,
  ShieldCheck,
  ShieldOff,
  SmilePlus,
  Store,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { FieldPath, deleteDoc, deleteField, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useCivic } from '../context/CivicContext';
import type {
  ChatAutoBackupConfig,
  ChatEncryptionMode,
  ChatThreadKeyRecord,
  ChatThreadSplitSettings,
  Citizen,
  CitizenDeviceKeyEntry,
  CivicMessage,
  CivicMessageGroup,
  CivicMessagePhoto,
  CivicMessageShare,
  CivicMessageShareType,
  CivicMessageTx,
  StoredSymmetricChatKey,
} from '../types/civic';
import {
  decryptMessageEnvelope,
  DecryptResult,
  encryptMessageEnvelope,
  generateChatRsaKeyPair,
  getDefaultDeviceLabel,
  getEffectiveDeviceKeys,
  getOrCreateLocalDeviceId,
  getThreadEncryptionPreview,
  importRsaPrivateKey,
  loadDeviceKeyPair,
  loadLocalMessageArchive,
  loadLocalThreadEncModes,
  mergeCitizenDeviceKeyEntry,
  mergeMessagesWithArchive,
  RecipientKeyInfo,
  removeDeviceKeyPair,
  saveDeviceKeyPair,
  saveLocalMessageArchive,
  saveLocalThreadEncModes,
  StoredChatKeyPair,
} from '../lib/chatCrypto';
import {
  clearLocalKeyring,
  findKeyringKeyById,
  generateShortKeyId,
  getActiveKeyringKeyForThread,
  getBaseThreadIdFromKeyDocId,
  keyB64ToRawBytes,
  loadAutoBackupConfig,
  loadLocalKeyring,
  loadP2pOnlyKeysSetting,
  loadThreadSplitSettingsMap,
  makeChatThreadKeyDocId,
  markKeyringEntryAcked,
  mergeKeyringFromBackup,
  rawBytesToKeyB64,
  removeThreadDeviceKeysFromKeyring,
  saveAutoBackupConfig,
  saveP2pOnlyKeysSetting,
  saveThreadSplitSettingsMap,
  upsertKeyringEntry,
} from '../lib/chatKeyring';
import { createEncryptedCloudBackup } from '../lib/chatCloudBackup';
import {
  clearLocalDevicePhotosForCitizen,
  deleteLocalDevicePhotoById,
  deleteLocalDevicePhotosForThread,
  ExportedDevicePhoto,
  importLocalDevicePhotosFromBase64,
  loadLocalDevicePhotosForCitizen,
  saveLocalDevicePhoto,
} from '../lib/devicePhotoStore';
import {
  ensureCzEncryptionKey,
  preProvisionCzPublicKeyForRecipient,
} from '../lib/chatKeyBootstrap';
import {
  acknowledgeAndCleanupChatThreadKey,
  deleteChatThreadKeyDoc,
  encryptPayloadWithChatKey,
  fetchChatThreadKeyOnce,
  formatChatCodeForDisplay,
  generateChatCodeBytes,
  importChatCodeKey,
  saveChatThreadKeySetup,
  setChatThreadModeNone,
  subscribeChatThreadKeys,
  tryDecryptWithChatKey,
  tryDecryptWithKeyringB64,
  unwrapChatThreadKey,
  UnwrappedChatThreadKey,
} from '../lib/chatThreadKeys';
import {
  ChatOpenPresence,
  clearTypingSignal,
  DirectLinkState,
  DirectPhotoSession,
  LiveChatSignalsSnapshot,
  MAX_P2P_PHOTO_BYTES,
  ReceivedDirectPhoto,
  subscribeLiveChatSignals,
  writeTypingSignal,
} from '../lib/p2pPhoto';
import {
  containsDisallowedMediaPayload,
  formatMessageDayOrTime,
  formatMessageTime,
  getMessagesForCitizen,
  isMessageUnreadForCitizen,
  makeGroupDocId,
  makeMessageDocId,
  makeMessageThreadId,
  normalizeCzList,
  sanitizeMessageForFirestore,
  sanitizeMessageGroupForFirestore,
  SHARE_TYPE_META,
  sortMessagesAsc,
} from '../lib/messages';
import { ChatEncryptionModal } from './ChatEncryptionModal';

interface MessagesViewProps {
  citizen: Citizen;
  onOpenPay?: () => void;
}

type ActiveSelection =
  | { kind: 'dm'; peerCzDocId: string }
  | { kind: 'group'; groupId: string };

type ThreadFilter = 'all' | 'dm' | 'group';

interface ThreadSummary {
  key: string;
  kind: 'dm' | 'group';
  threadId: string;
  title: string;
  subtitle: string;
  peerCzDocId?: string;
  group?: CivicMessageGroup;
  lastMessage: CivicMessage | null;
  lastTimestampIso: string;
  unreadCount: number;
  messages: CivicMessage[];
}

interface ShareCandidate {
  id: string;
  item: CivicMessageShare;
}

const SHARE_TABS: {
  id: CivicMessageShareType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'legal_doc', label: 'Legal Docs', icon: Scale },
  { id: 'bill', label: 'Bills', icon: Receipt },
  { id: 'plot', label: 'Plots', icon: Compass },
  { id: 'pass', label: 'Passes', icon: CreditCard },
  { id: 'merchant', label: 'Businesses', icon: Store },
  { id: 'bank_account', label: 'Bank IDs', icon: Landmark },
  { id: 'citizen', label: 'Citizens', icon: UserCheck },
  { id: 'transaction', label: 'Transactions', icon: FileText },
  { id: 'map_feature', label: 'Map Places', icon: MapPin },
  { id: 'other', label: 'Custom ID', icon: Share2 },
];

function getShareIcon(type: CivicMessageShareType) {
  const found = SHARE_TABS.find((t) => t.id === type);
  return found ? found.icon : FileText;
}

const SENDER_NAME_COLORS = [
  'text-emerald-700',
  'text-blue-700',
  'text-indigo-700',
  'text-amber-700',
  'text-teal-700',
  'text-rose-700',
];

function getSenderColorClass(czDocId: string): string {
  let hash = 0;
  for (let i = 0; i < czDocId.length; i += 1) {
    hash = (hash * 31 + czDocId.charCodeAt(i)) % 997;
  }
  return SENDER_NAME_COLORS[Math.abs(hash) % SENDER_NAME_COLORS.length];
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function MessagesView({ citizen, onOpenPay }: MessagesViewProps) {
  const {
    messages,
    messageGroups,
    citizens,
    legalDocs,
    bills,
    plots,
    passes,
    merchants,
    bankAccounts,
    mapFeatures,
    upsertDoc,
    removeDoc,
    notify,
    refreshMessagesNow,
  } = useCivic();

  const myCz = citizen.docId.trim().toUpperCase();
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<ThreadFilter>('all');
  const [activeSelection, setActiveSelection] = useState<ActiveSelection | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [refreshingMessages, setRefreshingMessages] = useState(false);

  // Encryption Keys, Multi-Device & Local Archive State
  const myDeviceId = useMemo(() => getOrCreateLocalDeviceId(), []);
  const [showEncryptionModal, setShowEncryptionModal] = useState(false);
  const [threadEncModes, setThreadEncModes] = useState<Record<string, ChatEncryptionMode>>(
    () => loadLocalThreadEncModes(citizen.docId)
  );
  const [chatThreadKeyRecords, setChatThreadKeyRecords] = useState<Record<string, ChatThreadKeyRecord>>({});
  const [unwrappedChatKeys, setUnwrappedChatKeys] = useState<Record<string, UnwrappedChatThreadKey>>({});
  const [settingUpModeByThread, setSettingUpModeByThread] = useState<Record<string, 'cz' | 'device' | null>>({});
  const [keyring, setKeyring] = useState<StoredSymmetricChatKey[]>(() =>
    loadLocalKeyring(citizen.docId)
  );
  const [p2pOnlyKeys, setP2pOnlyKeys] = useState<boolean>(() =>
    loadP2pOnlyKeysSetting(citizen.docId)
  );
  const [splitSettingsMap, setSplitSettingsMap] = useState<Record<string, ChatThreadSplitSettings>>(
    () => loadThreadSplitSettingsMap(citizen.docId)
  );
  const [autoBackupConfig, setAutoBackupConfig] = useState<ChatAutoBackupConfig>(() =>
    loadAutoBackupConfig(citizen.docId)
  );
  const p2pOnlyKeysRef = useRef(p2pOnlyKeys);
  p2pOnlyKeysRef.current = p2pOnlyKeys;
  const keyringRef = useRef(keyring);
  keyringRef.current = keyring;
  const ackedDocIdsRef = useRef<Set<string>>(new Set());
  const autoBackupInFlightRef = useRef(false);
  const lastAutoBackupAtRef = useRef<number>(0);
  const autoBackupPassphraseRef = useRef<string>('');
  const activeThreadIdRef = useRef<string | null>(null);
  const [czKeyPair, setCzKeyPair] = useState<StoredChatKeyPair | null>(null);
  const [czPrivateKeyObj, setCzPrivateKeyObj] = useState<CryptoKey | null>(null);
  const [deviceKeyPair, setDeviceKeyPair] = useState<StoredChatKeyPair | null>(null);
  const [devicePrivateKeyObj, setDevicePrivateKeyObj] = useState<CryptoKey | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);
  const [archiveMessages, setArchiveMessages] = useState<CivicMessage[]>(() =>
    loadLocalMessageArchive(citizen.docId)
  );
  const [decryptedMap, setDecryptedMap] = useState<Record<string, DecryptResult>>({});
  const decCacheKeyRef = useRef<Record<string, string>>({});
  const convertingMsgIdsRef = useRef<Set<string>>(new Set());

  // Direct P2P Transfer & Mutual Open Presence State (ZERO server storage — local IndexedDB only)
  const [peerChatOpen, setPeerChatOpen] = useState(false);
  const [directReady, setDirectReady] = useState(false);
  const [directMessagesOnly, setDirectMessagesOnly] = useState(false);
  const [peerDirectReady, setPeerDirectReady] = useState(false);
  const [directLinkState, setDirectLinkState] = useState<DirectLinkState>('off');
  const [directLinkDetail, setDirectLinkDetail] = useState('');
  const [transferProgress, setTransferProgress] = useState<{
    direction: 'send' | 'receive';
    fileName: string;
    pct: number;
  } | null>(null);
  const [directPhotosByThread, setDirectPhotosByThread] = useState<
    Record<string, ReceivedDirectPhoto[]>
  >({});
  const [liveSignals, setLiveSignals] = useState<LiveChatSignalsSnapshot>({
    waitingP2pByThread: {},
    typingByThread: {},
  });
  const [directTypingByThread, setDirectTypingByThread] = useState<Record<string, boolean>>({});
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [pendingReactions, setPendingReactions] = useState<Record<string, string | null>>({});
  const [confirmDeleteChat, setConfirmDeleteChat] = useState(false);
  const [deletingChat, setDeletingChat] = useState(false);
  const presenceRef = useRef<ChatOpenPresence | null>(null);
  const autoUpgradedThreadsRef = useRef<Set<string>>(new Set());
  const manualThreadModeRef = useRef<Record<string, ChatEncryptionMode>>({});
  const autoDeviceKeyInFlightRef = useRef(false);
  const p2pSessionRef = useRef<DirectPhotoSession | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const lastTypingSentAtRef = useRef<number>(0);
  const typingStopTimerRef = useRef<number | null>(null);
  const activeTypingThreadRef = useRef<string | null>(null);
  const directTypingExpireTimersRef = useRef<Record<string, number>>({});
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const archivingPendingIdsRef = useRef<Set<string>>(new Set());

  // New DM Modal
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');

  // Create Group Modal
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupSearch, setNewGroupSearch] = useState('');
  const [newGroupSelectedCz, setNewGroupSelectedCz] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Group Info / Manage Modal
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [addMemberSearch, setAddMemberSearch] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [confirmLeaveGroup, setConfirmLeaveGroup] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);

  // Share Item Modal
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareTab, setShareTab] = useState<CivicMessageShareType>('legal_doc');
  const [shareSearch, setShareSearch] = useState('');
  const [shareCaption, setShareCaption] = useState('');
  const [customShareDocId, setCustomShareDocId] = useState('');
  const [customShareTitle, setCustomShareTitle] = useState('');
  const [customShareSubtitle, setCustomShareSubtitle] = useState('');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const markedReadIdsRef = useRef<Set<string>>(new Set());

  const revokeAllObjectUrls = useCallback(() => {
    objectUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    });
    objectUrlsRef.current.clear();
  }, []);

  // Cleanup all in-memory photo Blob URLs, typing timers, and active P2P session on unmount
  useEffect(() => {
    return () => {
      void p2pSessionRef.current?.stop();
      p2pSessionRef.current = null;
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (activeTypingThreadRef.current) {
        void clearTypingSignal(activeTypingThreadRef.current, myCz);
        activeTypingThreadRef.current = null;
      }
      Object.values(directTypingExpireTimersRef.current).forEach((id) => window.clearTimeout(id));
      directTypingExpireTimersRef.current = {};
      revokeAllObjectUrls();
    };
  }, [revokeAllObjectUrls, myCz]);

  const loadLocalPhotosFresh = useCallback(async (targetCz: string) => {
    const saved = await loadLocalDevicePhotosForCitizen(targetCz);
    const nextUrls = new Set<string>();
    const grouped: Record<string, ReceivedDirectPhoto[]> = {};
    for (const p of saved) {
      const objectUrl = URL.createObjectURL(p.blob);
      nextUrls.add(objectUrl);
      const entry: ReceivedDirectPhoto = {
        id: p.id,
        senderCitizenDocId: p.senderCitizenDocId,
        senderUsername: p.senderUsername,
        fileName: p.fileName,
        mimeType: p.mimeType,
        sizeBytes: p.sizeBytes,
        objectUrl,
        receivedAtIso: p.receivedAtIso,
        isMine: p.isMine,
      };
      if (!grouped[p.threadId]) grouped[p.threadId] = [];
      grouped[p.threadId].push(entry);
    }
    objectUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    });
    objectUrlsRef.current = nextUrls;
    setDirectPhotosByThread(grouped);
  }, []);

  // Reset open thread, keys, archive, presence, and reload local on-device photos on citizen switch
  useEffect(() => {
    presenceRef.current?.stop();
    presenceRef.current = null;
    setPeerChatOpen(false);
    autoUpgradedThreadsRef.current.clear();
    convertingMsgIdsRef.current.clear();
    manualThreadModeRef.current = {};

    void p2pSessionRef.current?.stop();
    p2pSessionRef.current = null;
    setDirectReady(false);
    setDirectMessagesOnly(false);
    setPeerDirectReady(false);
    setDirectLinkState('off');
    setDirectLinkDetail('');
    setTransferProgress(null);
    setDirectTypingByThread({});
    setReactionPickerMsgId(null);
    setConfirmDeleteChat(false);
    revokeAllObjectUrls();
    setDirectPhotosByThread({});

    setActiveSelection(null);
    setShowNewChat(false);
    setShowCreateGroup(false);
    setShowGroupInfo(false);
    setShowShareModal(false);
    setShowEncryptionModal(false);
    setConfirmLeaveGroup(false);
    setConfirmDeleteGroup(false);
    setConfirmDeleteMsgId(null);
    setDraftText('');
    markedReadIdsRef.current.clear();
    decCacheKeyRef.current = {};
    setDecryptedMap({});
    setArchiveMessages(loadLocalMessageArchive(myCz));
    setThreadEncModes(loadLocalThreadEncModes(myCz));
    void loadLocalPhotosFresh(myCz);
  }, [myCz, revokeAllObjectUrls, loadLocalPhotosFresh]);

  const setThreadEncMode = useCallback(
    (threadId: string, mode: ChatEncryptionMode) => {
      setThreadEncModes((prev) => {
        if (prev[threadId] === mode) return prev;
        const next = { ...prev, [threadId]: mode };
        saveLocalThreadEncModes(myCz, next);
        return next;
      });
    },
    [myCz]
  );

  const clearThreadEncMode = useCallback(
    (threadId: string) => {
      delete manualThreadModeRef.current[threadId];
      setThreadEncModes((prev) => {
        if (!(threadId in prev)) return prev;
        const next = { ...prev };
        delete next[threadId];
        saveLocalThreadEncModes(myCz, next);
        return next;
      });
    },
    [myCz]
  );

  const buildDeviceEntry = useCallback(
    (pair: StoredChatKeyPair): CitizenDeviceKeyEntry => {
      const devId = pair.deviceId || myDeviceId;
      return {
        deviceId: devId,
        label: (pair.deviceLabel || getDefaultDeviceLabel(devId)).slice(0, 40),
        publicKeyJwk: pair.publicKeyJwk,
        fingerprint: pair.fingerprint,
        updatedAt: new Date().toISOString(),
      };
    },
    [myDeviceId]
  );

  // Bootstrap CZ Encryption key pair (stored with CZ ID in /chatKeys/{myCz}) + load & register Device key in chatDeviceKeys
  useEffect(() => {
    let cancelled = false;

    const loadDeviceKey = async () => {
      const localPair = loadDeviceKeyPair(myCz);
      if (localPair && !cancelled) {
        const resolvedId = localPair.deviceId || myDeviceId;
        const normalized: StoredChatKeyPair = {
          ...localPair,
          deviceId: resolvedId,
          deviceLabel: localPair.deviceLabel || getDefaultDeviceLabel(resolvedId),
        };
        if (!localPair.deviceId || !localPair.deviceLabel) {
          saveDeviceKeyPair(normalized);
        }
        setDeviceKeyPair(normalized);
        try {
          const priv = await importRsaPrivateKey(normalized.privateKeyJwk);
          if (!cancelled) setDevicePrivateKeyObj(priv);
        } catch {
          if (!cancelled) setDevicePrivateKeyObj(null);
        }
        // Register this device into citizen.chatDeviceKeys WITHOUT overwriting other devices
        const existingList = citizen.chatDeviceKeys || [];
        const alreadyRegistered = existingList.some(
          (d) =>
            d.deviceId === resolvedId && d.publicKeyJwk === normalized.publicKeyJwk
        );
        if (!alreadyRegistered || citizen.chatDevicePublicKeyJwk !== normalized.publicKeyJwk) {
          const mergedDevices = mergeCitizenDeviceKeyEntry(
            existingList,
            buildDeviceEntry(normalized)
          );
          void upsertDoc(
            'citizens',
            citizen.id,
            {
              chatDeviceKeys: mergedDevices,
              chatDevicePublicKeyJwk: normalized.publicKeyJwk,
              chatKeyUpdatedAt: new Date().toISOString(),
            },
            false
          ).catch(() => {});
        }
      } else if (!cancelled) {
        setDeviceKeyPair(null);
        setDevicePrivateKeyObj(null);
      }
    };

    // Only load an EXISTING CZ key if the user already has one (do NOT auto-create default encryption for new users/chats)
    const loadExistingCzKey = async () => {
      if (!citizen.chatCzPublicKeyJwk) return;
      const res = await ensureCzEncryptionKey({ citizen, upsertDoc });
      if (!cancelled && res) {
        setCzKeyPair(res.keyPair);
        setCzPrivateKeyObj(res.privateKey);
      }
    };

    void loadDeviceKey();
    void loadExistingCzKey();

    return () => {
      cancelled = true;
    };
  }, [myCz, citizen.id, citizen.chatCzPublicKeyJwk, myDeviceId, buildDeviceEntry]);

  // Live subscription to per-chat encryption codes for all chats involving myCz
  useEffect(() => {
    if (!myCz) return;
    return subscribeChatThreadKeys(myCz, (records) => {
      setChatThreadKeyRecords(records);
    });
  }, [myCz]);

  // Reload local keyring/settings if the signed-in citizen changes
  useEffect(() => {
    setKeyring(loadLocalKeyring(myCz));
    setP2pOnlyKeys(loadP2pOnlyKeysSetting(myCz));
    setSplitSettingsMap(loadThreadSplitSettingsMap(myCz));
    setAutoBackupConfig(loadAutoBackupConfig(myCz));
  }, [myCz]);

  // Unwrap active per-chat encryption codes in memory, save to local keyring,
  // acknowledge receipt (wiping wrappedChatKeys immediately so zero key material lingers),
  // and delete the empty ack stub once the sender has observed confirmation.
  // Respects the "Only accept encryption keys through P2P" setting.
  useEffect(() => {
    const records = Object.values(chatThreadKeyRecords);
    if (records.length === 0) return;
    let cancelled = false;
    const activeDevId = deviceKeyPair?.deviceId || myDeviceId;

    void (async () => {
      const updates: Record<string, UnwrappedChatThreadKey> = {};
      for (const rec of records) {
        if (rec.mode === 'none') continue;
        const baseThreadId = rec.isSplitKey
          ? getBaseThreadIdFromKeyDocId(rec.threadId || rec.id)
          : rec.threadId || rec.id;
        const docKey = rec.id || rec.threadId;
        const ackTrackKey = `${docKey}::${rec.keyId || rec.keyVersion || 1}`;
        const cacheKey = `${docKey}::v${rec.keyVersion || 1}::${rec.mode}`;
        const existingAcked = (rec.ackedByCitizenDocIds || []).map((c) => c.trim().toUpperCase());
        const otherAcked = existingAcked.some((c) => c && c !== myCz);
        const myExistingEntry = rec.keyId
          ? findKeyringKeyById(keyringRef.current, rec.keyId)
          : null;
        const wrappedCount = rec.wrappedChatKeys ? Object.keys(rec.wrappedChatKeys).length : 0;
        const isEmptyAckStub = rec.deliveryStatus === 'received' && wrappedCount === 0;
        const isSender =
          Boolean(myExistingEntry && myExistingEntry.sharedVia === 'self') ||
          (rec.updatedByCitizenDocId || '').trim().toUpperCase() === myCz;

        // Whenever ANY other participant has acknowledged receipt of this key ID,
        // immediately mark it acked in our local keyring (even if recipient updated updatedByCitizenDocId).
        if (otherAcked && rec.keyId && myExistingEntry && !myExistingEntry.peerAcked) {
          const updatedList = markKeyringEntryAcked(myCz, rec.keyId);
          setKeyring(updatedList);
          keyringRef.current = updatedList;
          decCacheKeyRef.current = {};
        }

        // Once all participants have acked and key material is wiped, the sender (or DM participant)
        // removes the empty ack stub from Firestore.
        if (isEmptyAckStub) {
          if (myExistingEntry && (isSender || rec.threadType === 'dm')) {
            await deleteChatThreadKeyDoc(docKey);
            if (!cancelled) {
              setChatThreadKeyRecords((prev) => {
                if (!(docKey in prev)) return prev;
                const copy = { ...prev };
                delete copy[docKey];
                return copy;
              });
            }
          }
          continue;
        }

        // Setting: Only accept encryption keys through P2P (skip DB-delivered keys from peers)
        if (!isSender && p2pOnlyKeys) {
          continue;
        }

        let unwrapped: UnwrappedChatThreadKey | null = unwrappedChatKeys[cacheKey] || null;
        if (!unwrapped && wrappedCount > 0) {
          unwrapped = await unwrapChatThreadKey({
            record: rec,
            myCzDocId: myCz,
            myDeviceId: activeDevId,
            myCzPrivateKey: czPrivateKeyObj,
            myDevicePrivateKey: devicePrivateKeyObj,
          });
          if (cancelled) return;
          if (unwrapped) {
            updates[cacheKey] = unwrapped;
          }
        }

        if (unwrapped) {
          const keyId = rec.keyId || unwrapped.keyId;
          const desiredAcked = !isSender || otherAcked;
          const alreadyStoredSame =
            myExistingEntry &&
            myExistingEntry.keyId === keyId &&
            Boolean(myExistingEntry.peerAcked) === Boolean(myExistingEntry.peerAcked || desiredAcked);
          if (!alreadyStoredSame) {
            const nextKeyring = upsertKeyringEntry(myCz, {
              keyId,
              threadId: baseThreadId,
              scope: rec.mode,
              rawKeyB64: rawBytesToKeyB64(unwrapped.rawBytes),
              createdAtIso: rec.createdAtIso || new Date().toISOString(),
              sharedVia: isSender ? 'self' : 'db',
              peerAcked: desiredAcked,
              ...(rec.isSplitKey
                ? {
                    isSplitKey: true,
                    ownerCzDocId: rec.ownerCitizenDocId || rec.updatedByCitizenDocId,
                  }
                : {}),
            });
            setKeyring(nextKeyring);
            keyringRef.current = nextKeyring;
            decCacheKeyRef.current = {};
          }

          // If we are a recipient who hasn't acked yet, write ack and wipe wrappedChatKeys
          // so the sender immediately sees confirmation before deleting the empty stub.
          if (!isSender && !existingAcked.includes(myCz) && !ackedDocIdsRef.current.has(ackTrackKey)) {
            ackedDocIdsRef.current.add(ackTrackKey);
            const res = await acknowledgeAndCleanupChatThreadKey({
              record: rec,
              myCzDocId: myCz,
              myDeviceId: activeDevId,
            });
            if (res.wiped) {
              notifyRef.current(
                `Received chat key ${keyId} and removed it from the database.`,
                'success'
              );
            }
          }
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setUnwrappedChatKeys((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    chatThreadKeyRecords,
    unwrappedChatKeys,
    p2pOnlyKeys,
    myCz,
    myDeviceId,
    deviceKeyPair?.deviceId,
    czPrivateKeyObj,
    devicePrivateKeyObj,
  ]);

  const ensureCzKeyReady = useCallback(async () => {
    if (czKeyPair && czPrivateKeyObj) return czKeyPair;
    const res = await ensureCzEncryptionKey({ citizen, upsertDoc });
    if (res) {
      setCzKeyPair(res.keyPair);
      setCzPrivateKeyObj(res.privateKey);
      return res.keyPair;
    }
    return null;
  }, [czKeyPair, czPrivateKeyObj, citizen, upsertDoc]);

  const registeredDevices = useMemo<CitizenDeviceKeyEntry[]>(
    () =>
      getEffectiveDeviceKeys({
        deviceKeys: citizen.chatDeviceKeys,
        devicePublicKeyJwk: citizen.chatDevicePublicKeyJwk || deviceKeyPair?.publicKeyJwk,
        fingerprint: deviceKeyPair?.fingerprint,
      }),
    [citizen.chatDeviceKeys, citizen.chatDevicePublicKeyJwk, deviceKeyPair?.publicKeyJwk, deviceKeyPair?.fingerprint]
  );

  const localPhotoCount = useMemo(
    () => Object.values(directPhotosByThread).reduce((sum, list) => sum + list.length, 0),
    [directPhotosByThread]
  );

  const handleGenerateDeviceKey = useCallback(async (): Promise<StoredChatKeyPair | null> => {
    setKeyBusy(true);
    try {
      const basePair = await generateChatRsaKeyPair(myCz);
      const pair: StoredChatKeyPair = {
        ...basePair,
        deviceId: myDeviceId,
        deviceLabel: getDefaultDeviceLabel(myDeviceId),
      };
      saveDeviceKeyPair(pair);
      const priv = await importRsaPrivateKey(pair.privateKeyJwk);
      setDeviceKeyPair(pair);
      setDevicePrivateKeyObj(priv);
      const mergedDevices = mergeCitizenDeviceKeyEntry(
        citizen.chatDeviceKeys,
        buildDeviceEntry(pair)
      );
      await upsertDoc(
        'citizens',
        citizen.id,
        {
          chatDeviceKeys: mergedDevices,
          chatDevicePublicKeyJwk: pair.publicKeyJwk,
          chatKeyUpdatedAt: new Date().toISOString(),
        },
        false
      );
      notify('Device Encryption+ key registered on this device.', 'success');
      return pair;
    } catch {
      notify('Could not generate device encryption key.', 'error');
      return null;
    } finally {
      setKeyBusy(false);
    }
  }, [myCz, myDeviceId, citizen.id, citizen.chatDeviceKeys, buildDeviceEntry, upsertDoc, notify]);

  const handleRenameDevice = useCallback(
    async (newLabel: string) => {
      if (!deviceKeyPair) return;
      const clean = newLabel.trim().slice(0, 40);
      if (!clean) return;
      setKeyBusy(true);
      try {
        const updated: StoredChatKeyPair = {
          ...deviceKeyPair,
          deviceId: deviceKeyPair.deviceId || myDeviceId,
          deviceLabel: clean,
        };
        saveDeviceKeyPair(updated);
        setDeviceKeyPair(updated);
        const mergedDevices = mergeCitizenDeviceKeyEntry(
          citizen.chatDeviceKeys,
          buildDeviceEntry(updated)
        );
        await upsertDoc(
          'citizens',
          citizen.id,
          {
            chatDeviceKeys: mergedDevices,
            chatKeyUpdatedAt: new Date().toISOString(),
          },
          false
        );
        notify(`Renamed this device to "${clean}".`, 'success');
      } catch {
        notify('Could not rename device.', 'error');
      } finally {
        setKeyBusy(false);
      }
    },
    [deviceKeyPair, myDeviceId, citizen.id, citizen.chatDeviceKeys, buildDeviceEntry, upsertDoc, notify]
  );

  const handleRemoveDevice = useCallback(
    async (targetDeviceId: string) => {
      setKeyBusy(true);
      try {
        const nextList = (citizen.chatDeviceKeys || []).filter(
          (d) => d.deviceId !== targetDeviceId
        );
        const patch: Record<string, unknown> = {
          chatDeviceKeys: nextList,
          chatKeyUpdatedAt: new Date().toISOString(),
        };
        if (nextList.length === 0) {
          patch.chatDevicePublicKeyJwk = '';
        } else {
          patch.chatDevicePublicKeyJwk = nextList[0].publicKeyJwk;
        }
        await upsertDoc('citizens', citizen.id, patch, false);
        notify('Removed device from registered Encryption+ keys.', 'info');
      } catch {
        notify('Could not remove device.', 'error');
      } finally {
        setKeyBusy(false);
      }
    },
    [citizen.id, citizen.chatDeviceKeys, upsertDoc, notify]
  );

  const handleToggleP2pOnlyKeys = useCallback(
    (enabled: boolean) => {
      setP2pOnlyKeys(enabled);
      saveP2pOnlyKeysSetting(myCz, enabled);
      notify(
        enabled
          ? 'P2P-only key mode ON — this device only accepts encryption keys over direct P2P.'
          : 'P2P-only key mode OFF — keys can be received via database handoff or P2P.',
        'info'
      );
    },
    [myCz, notify]
  );

  const handleToggleSplitEncryption = useCallback(
    (enabled: boolean) => {
      const thread = activeThreadRef.current;
      if (!thread || thread.kind !== 'dm') return;
      const tid = thread.threadId;
      setSplitSettingsMap((prev) => {
        const current = prev[tid]?.myOutgoingMode || threadEncModes[tid] || 'none';
        const next: Record<string, ChatThreadSplitSettings> = {
          ...prev,
          [tid]: {
            splitEnabled: enabled,
            myOutgoingMode: current,
          },
        };
        saveThreadSplitSettingsMap(myCz, next);
        return next;
      });
      notify(
        enabled
          ? 'Split encryption ON for this chat — your outgoing mode is independent from the other person.'
          : 'Split encryption OFF — using standard shared chat mode.',
        'info'
      );
    },
    [myCz, threadEncModes, notify]
  );

  const handleSelectEncMode = useCallback(
    async (mode: ChatEncryptionMode) => {
      const thread = activeThreadRef.current;
      const tid = thread?.threadId || activeThreadIdRef.current;
      if (!thread || !tid) {
        notify('Open a chat to change its encryption mode.', 'info');
        return;
      }

      const isGroup = thread.kind === 'group';
      // Rule 2: Encryption+ is NOT supported in group chats
      if (isGroup && mode === 'device') {
        notify('Encryption+ is not supported in group chats. Use None or Encryption.', 'error');
        return;
      }

      const splitCfg = !isGroup ? splitSettingsMap[tid] : undefined;
      const isSplit = Boolean(!isGroup && splitCfg?.splitEnabled);
      const participants =
        isGroup && thread.group
          ? normalizeCzList(
              messageGroups.find((g) => g.groupId === thread.group?.groupId)?.memberCitizenDocIds ||
                thread.group.memberCitizenDocIds,
              30
            )
          : thread.peerCzDocId
            ? [myCz, thread.peerCzDocId.trim().toUpperCase()].sort()
            : [];

      const updateOutgoingSplitMode = (nextMode: ChatEncryptionMode) => {
        if (!isSplit) return;
        setSplitSettingsMap((prev) => {
          const next: Record<string, ChatThreadSplitSettings> = {
            ...prev,
            [tid]: { splitEnabled: true, myOutgoingMode: nextMode },
          };
          saveThreadSplitSettingsMap(myCz, next);
          return next;
        });
      };

      if (mode === 'none') {
        manualThreadModeRef.current[tid] = 'none';
        setThreadEncMode(tid, 'none');
        updateOutgoingSplitMode('none');
        if (!isSplit && chatThreadKeyRecords[tid]) {
          void setChatThreadModeNone({
            threadId: tid,
            threadType: thread.kind,
            groupId: isGroup ? thread.group?.groupId : undefined,
            participants,
            updatedByCz: myCz,
            existingRecord: chatThreadKeyRecords[tid],
          });
        }
        notify('This chat is now Plain Text (None).', 'info');
        return;
      }

      // Once a key is created for this chat & mode, NEVER change or rotate it automatically.
      const existingAnyKey = getActiveKeyringKeyForThread(keyringRef.current, tid, mode, {
        requireAcked: false,
        isSplit,
        ownerCzDocId: isSplit ? myCz : undefined,
      });

      const p2pConnected = Boolean(p2pSessionRef.current?.isConnected && thread.kind === 'dm');

      // Requirement 2: Encryption+ only creates a new key when the other person's chat is open
      // (or P2P connected). Normal Encryption can be created and wait anytime.
      if (mode === 'device' && !existingAnyKey && !peerChatOpen && !p2pConnected) {
        notify(
          'Encryption+ only creates a key automatically when the other person has this chat open (or P2P is connected). Use Normal Encryption to send a key and wait.',
          'info'
        );
        return;
      }

      // If ANY key already exists for this chat & mode, reuse it — never auto-replace it!
      if (existingAnyKey) {
        manualThreadModeRef.current[tid] = mode;
        setThreadEncMode(tid, mode);
        updateOutgoingSplitMode(mode);
        if (existingAnyKey.peerAcked) {
          notify(
            `Switched to ${mode === 'device' ? 'Encryption+' : 'Encryption'} (Key: ${existingAnyKey.keyId}).`,
            'success'
          );
        } else if (p2pConnected && p2pSessionRef.current) {
          p2pSessionRef.current.sendDirectChatKey({
            keyId: existingAnyKey.keyId,
            threadId: tid,
            scope: existingAnyKey.scope,
            rawKeyB64: existingAnyKey.rawKeyB64,
            createdAtIso: existingAnyKey.createdAtIso,
            isSplitKey: existingAnyKey.isSplitKey,
            ownerCzDocId: existingAnyKey.ownerCzDocId,
          });
          notify(
            `Keeping existing key ${existingAnyKey.keyId} and re-sent via P2P. Waiting for confirmation.`,
            'info'
          );
        } else {
          notify(
            `Keeping existing key ${existingAnyKey.keyId} — waiting for the other person's device to confirm receipt.`,
            'info'
          );
        }
        return;
      }

      // If user requires P2P-only keys, block DB sharing when P2P isn't connected
      if (!p2pConnected && p2pOnlyKeysRef.current) {
        notify(
          'P2P-only key mode is ON. Connect P2P with this person to share a new key.',
          'info'
        );
        return;
      }

      manualThreadModeRef.current[tid] = mode;
      setSettingUpModeByThread((prev) => ({ ...prev, [tid]: mode }));
      notify(
        `Creating ${mode === 'device' ? 'Encryption+' : 'Encryption'} key… Plain text stays used until a device receives it.`,
        'info'
      );

      try {
        // Fast, zero-DB path: share key directly over live WebRTC P2P DataChannel
        if (p2pConnected && p2pSessionRef.current) {
          const rawBytes = generateChatCodeBytes();
          const keyId = generateShortKeyId();
          const rawKeyB64 = rawBytesToKeyB64(rawBytes);
          const createdAtIso = new Date().toISOString();
          const sent = p2pSessionRef.current.sendDirectChatKey({
            keyId,
            threadId: tid,
            scope: mode,
            rawKeyB64,
            createdAtIso,
            isSplitKey: isSplit,
            ownerCzDocId: isSplit ? myCz : undefined,
          });
          if (!sent) {
            notify('Could not send key over P2P — try again.', 'error');
            return;
          }
          const nextRing = upsertKeyringEntry(myCz, {
            keyId,
            threadId: tid,
            scope: mode,
            rawKeyB64,
            createdAtIso,
            sharedVia: 'p2p',
            peerAcked: false,
            ...(isSplit ? { isSplitKey: true, ownerCzDocId: myCz } : {}),
          });
          setKeyring(nextRing);
          keyringRef.current = nextRing;
          setThreadEncMode(tid, mode);
          updateOutgoingSplitMode(mode);
          notify(
            `Sent key ${keyId} via P2P. Waiting for device confirmation before encrypting.`,
            'info'
          );
          return;
        }

        // Ephemeral DB handoff path (wiped on receipt & deleted once sender sees confirmation)
        const docId = makeChatThreadKeyDocId(tid, isSplit, isSplit ? myCz : undefined);
        const existingRec = chatThreadKeyRecords[docId] || null;
        // Avoid overwriting a pending handoff created moments ago by the peer
        const remoteExisting = await fetchChatThreadKeyOnce(docId);
        if (
          remoteExisting &&
          remoteExisting.mode === mode &&
          remoteExisting.deliveryStatus !== 'received' &&
          remoteExisting.wrappedChatKeys &&
          Object.keys(remoteExisting.wrappedChatKeys).length > 0
        ) {
          setThreadEncMode(tid, mode);
          updateOutgoingSplitMode(mode);
          notify(
            `Key ${remoteExisting.keyId || ''} already created for this chat — waiting to receive it.`,
            'info'
          );
          return;
        }

        if (mode === 'cz') {
          const resolvedRecipients: RecipientKeyInfo[] = await Promise.all(
            participants.map(async (czId) => {
              const upper = czId.trim().toUpperCase();
              if (upper === myCz) {
                const selfRes = await ensureCzKeyReady();
                return {
                  czDocId: upper,
                  czPublicKeyJwk: selfRes?.publicKeyJwk || czKeyPair?.publicKeyJwk || citizen.chatCzPublicKeyJwk,
                };
              }
              const targetObj = citizens.find((c) => c.docId.trim().toUpperCase() === upper);
              if (!targetObj) return { czDocId: upper };
              let pub = targetObj.chatCzPublicKeyJwk;
              if (!pub) {
                pub =
                  (await preProvisionCzPublicKeyForRecipient({
                    targetCitizen: targetObj,
                    upsertDoc,
                  })) || undefined;
              }
              return { czDocId: upper, czPublicKeyJwk: pub };
            })
          );

          const res = await saveChatThreadKeySetup({
            threadId: tid,
            threadType: thread.kind,
            groupId: isGroup ? thread.group?.groupId : undefined,
            participants,
            mode: 'cz',
            recipients: resolvedRecipients,
            updatedByCz: myCz,
            senderDeviceId: myDeviceId,
            isSplitKey: isSplit,
            ownerCitizenDocId: isSplit ? myCz : undefined,
            existingRecord: existingRec,
            rotateKey: false,
          });

          if (!res.ok) {
            notify(`${res.error} Continuing with Plain Text.`, 'error');
            return;
          }

          const nextRing = upsertKeyringEntry(myCz, {
            keyId: res.unwrapped.keyId,
            threadId: tid,
            scope: 'cz',
            rawKeyB64: rawBytesToKeyB64(res.unwrapped.rawBytes),
            createdAtIso: res.record.createdAtIso,
            sharedVia: 'self',
            peerAcked: false,
            ...(isSplit ? { isSplitKey: true, ownerCzDocId: myCz } : {}),
          });
          setKeyring(nextRing);
          keyringRef.current = nextRing;
          setChatThreadKeyRecords((prev) => ({ ...prev, [res.record.id]: res.record }));
          setThreadEncMode(tid, 'cz');
          updateOutgoingSplitMode('cz');
          notify(
            `Sent Encryption key ${res.unwrapped.keyId} — waiting for the other person to open the chat.`,
            'info'
          );
          return;
        }

        // DM Encryption+ setup (only runs when both chats are open or P2P connected)
        let myPair = deviceKeyPair;
        if (!myPair) {
          const base = await generateChatRsaKeyPair(myCz);
          myPair = {
            ...base,
            deviceId: myDeviceId,
            deviceLabel: getDefaultDeviceLabel(myDeviceId),
          };
          saveDeviceKeyPair(myPair);
          const priv = await importRsaPrivateKey(myPair.privateKeyJwk);
          setDeviceKeyPair(myPair);
          setDevicePrivateKeyObj(priv);
          const mergedDevices = mergeCitizenDeviceKeyEntry(
            citizen.chatDeviceKeys,
            buildDeviceEntry(myPair)
          );
          await upsertDoc(
            'citizens',
            citizen.id,
            {
              chatDeviceKeys: mergedDevices,
              chatDevicePublicKeyJwk: myPair.publicKeyJwk,
              chatKeyUpdatedAt: new Date().toISOString(),
            },
            false
          ).catch(() => {});
        }

        const resolvedRecipients: RecipientKeyInfo[] = participants.map((czId) => {
          const upper = czId.trim().toUpperCase();
          if (upper === myCz && myPair) {
            return {
              czDocId: upper,
              deviceKeys: mergeCitizenDeviceKeyEntry(
                citizen.chatDeviceKeys,
                buildDeviceEntry(myPair)
              ),
              devicePublicKeyJwk: myPair.publicKeyJwk,
            };
          }
          const found = citizens.find((c) => c.docId.trim().toUpperCase() === upper);
          return {
            czDocId: upper,
            deviceKeys: found?.chatDeviceKeys,
            devicePublicKeyJwk: found?.chatDevicePublicKeyJwk,
          };
        });

        const res = await saveChatThreadKeySetup({
          threadId: tid,
          threadType: 'dm',
          participants,
          mode: 'device',
          recipients: resolvedRecipients,
          updatedByCz: myCz,
          senderDeviceId: myDeviceId,
          isSplitKey: isSplit,
          ownerCitizenDocId: isSplit ? myCz : undefined,
          existingRecord: existingRec,
          rotateKey: false,
        });

        if (!res.ok) {
          notify(`${res.error} Continuing with Plain Text until both devices are ready.`, 'info');
          return;
        }

        const nextRing = upsertKeyringEntry(myCz, {
          keyId: res.unwrapped.keyId,
          threadId: tid,
          scope: 'device',
          rawKeyB64: rawBytesToKeyB64(res.unwrapped.rawBytes),
          createdAtIso: res.record.createdAtIso,
          sharedVia: 'self',
          peerAcked: false,
          ...(isSplit ? { isSplitKey: true, ownerCzDocId: myCz } : {}),
        });
        setKeyring(nextRing);
        keyringRef.current = nextRing;
        setChatThreadKeyRecords((prev) => ({ ...prev, [res.record.id]: res.record }));
        setThreadEncMode(tid, 'device');
        updateOutgoingSplitMode('device');
        notify(
          `Shared Encryption+ key ${res.unwrapped.keyId}. Plain text stays used until confirmed.`,
          'info'
        );
      } finally {
        setSettingUpModeByThread((prev) => ({ ...prev, [tid]: null }));
      }
    },
    [
      chatThreadKeyRecords,
      messageGroups,
      citizens,
      splitSettingsMap,
      peerChatOpen,
      myCz,
      ensureCzKeyReady,
      czKeyPair?.publicKeyJwk,
      citizen.chatCzPublicKeyJwk,
      citizen.chatDeviceKeys,
      citizen.id,
      deviceKeyPair,
      myDeviceId,
      buildDeviceEntry,
      setThreadEncMode,
      upsertDoc,
      notify,
    ]
  );

  const handleSendKeyViaP2p = useCallback(async () => {
    const thread = activeThreadRef.current;
    if (!thread || thread.kind !== 'dm') return;
    if (!p2pSessionRef.current?.isConnected) {
      notify('Connect P2P in this chat first to send an encryption key directly.', 'info');
      return;
    }
    const tid = thread.threadId;
    const isSplit = Boolean(splitSettingsMap[tid]?.splitEnabled);
    const scope: 'cz' | 'device' =
      (isSplit ? splitSettingsMap[tid]?.myOutgoingMode : threadEncModes[tid]) === 'cz'
        ? 'cz'
        : 'device';
    let keyEntry = getActiveKeyringKeyForThread(keyringRef.current, tid, scope, {
      isSplit,
      ownerCzDocId: isSplit ? myCz : undefined,
    });
    if (!keyEntry) {
      const rawBytes = generateChatCodeBytes();
      const keyId = generateShortKeyId();
      keyEntry = {
        keyId,
        threadId: tid,
        scope,
        rawKeyB64: rawBytesToKeyB64(rawBytes),
        createdAtIso: new Date().toISOString(),
        sharedVia: 'p2p',
        peerAcked: false,
        ...(isSplit ? { isSplitKey: true, ownerCzDocId: myCz } : {}),
      };
      setKeyring(upsertKeyringEntry(myCz, keyEntry));
    }
    const sent = p2pSessionRef.current.sendDirectChatKey({
      keyId: keyEntry.keyId,
      threadId: tid,
      scope: keyEntry.scope,
      rawKeyB64: keyEntry.rawKeyB64,
      createdAtIso: keyEntry.createdAtIso,
      isSplitKey: keyEntry.isSplitKey,
      ownerCzDocId: keyEntry.ownerCzDocId,
    });
    if (sent) {
      notify(`Sent key ${keyEntry.keyId} directly via P2P (skipped database).`, 'success');
    } else {
      notify('Could not send key over P2P.', 'error');
    }
  }, [myCz, splitSettingsMap, threadEncModes, notify]);

  const handleRedoEncryptionPlus = useCallback(async () => {
    const thread = activeThreadRef.current;
    if (!thread || thread.kind !== 'dm') return;
    const tid = thread.threadId;
    const nextRing = removeThreadDeviceKeysFromKeyring(myCz, tid);
    keyringRef.current = nextRing;
    setKeyring(nextRing);
    autoUpgradedThreadsRef.current.delete(tid);
    decCacheKeyRef.current = {};
    setDecryptedMap({});
    setChatThreadKeyRecords((prev) => {
      const copy = { ...prev };
      delete copy[tid];
      delete copy[`${tid}__${myCz}`];
      return copy;
    });
    await deleteChatThreadKeyDoc(tid);
    await deleteChatThreadKeyDoc(`${tid}__${myCz}`);
    if (!peerChatOpen && !p2pSessionRef.current?.isConnected) {
      notify(
        'Cleared old Encryption+ key. Open this chat on both devices (or connect P2P) to generate a new key.',
        'info'
      );
      return;
    }
    await handleSelectEncMode('device');
  }, [myCz, peerChatOpen, handleSelectEncMode, notify]);

  const handleRemoveEncryptionPlus = useCallback(async () => {
    const thread = activeThreadRef.current;
    if (!thread || thread.kind !== 'dm') return;
    const tid = thread.threadId;
    const nextRing = removeThreadDeviceKeysFromKeyring(myCz, tid);
    setKeyring(nextRing);
    void deleteChatThreadKeyDoc(tid);
    void deleteChatThreadKeyDoc(`${tid}__${myCz}`);
    manualThreadModeRef.current[tid] = 'cz';
    const hasCzKey = Boolean(getActiveKeyringKeyForThread(nextRing, tid, 'cz'));
    const fallbackMode: ChatEncryptionMode = hasCzKey ? 'cz' : 'none';
    setThreadEncMode(tid, fallbackMode);
    if (splitSettingsMap[tid]?.splitEnabled) {
      setSplitSettingsMap((prev) => {
        const next: Record<string, ChatThreadSplitSettings> = {
          ...prev,
          [tid]: { splitEnabled: true, myOutgoingMode: fallbackMode },
        };
        saveThreadSplitSettingsMap(myCz, next);
        return next;
      });
    }
    notify(
      hasCzKey
        ? 'Removed Encryption+ for this chat — switched to Normal Encryption.'
        : 'Removed Encryption+ for this chat — switched to Plain Text.',
      'info'
    );
  }, [myCz, splitSettingsMap, setThreadEncMode, notify]);

  const handleConvertAllPlusToCz = useCallback(async () => {
    setKeyBusy(true);
    try {
      const plusThreadIds = new Set<string>();
      for (const [tid, mode] of Object.entries(threadEncModes)) {
        if (mode === 'device') plusThreadIds.add(tid);
      }
      for (const [tid, cfg] of Object.entries(splitSettingsMap)) {
        if (cfg.myOutgoingMode === 'device') plusThreadIds.add(tid);
      }
      for (const k of keyringRef.current) {
        if (k.scope === 'device') plusThreadIds.add(k.threadId);
      }
      for (const rec of Object.values(chatThreadKeyRecords)) {
        if (rec.mode === 'device') {
          plusThreadIds.add(rec.isSplitKey ? getBaseThreadIdFromKeyDocId(rec.threadId || rec.id) : rec.threadId || rec.id);
          void deleteChatThreadKeyDoc(rec.id || rec.threadId);
        }
      }

      if (plusThreadIds.size === 0) {
        notify('No Encryption+ chats found to convert.', 'info');
        return;
      }

      setThreadEncModes((prev) => {
        const next = { ...prev };
        for (const tid of plusThreadIds) {
          next[tid] = 'cz';
          manualThreadModeRef.current[tid] = 'cz';
        }
        saveLocalThreadEncModes(myCz, next);
        return next;
      });

      setSplitSettingsMap((prev) => {
        const next = { ...prev };
        for (const tid of plusThreadIds) {
          if (next[tid]?.myOutgoingMode === 'device') {
            next[tid] = { ...next[tid], myOutgoingMode: 'cz' };
          }
        }
        saveThreadSplitSettingsMap(myCz, next);
        return next;
      });

      notify(
        `Converted ${plusThreadIds.size} Encryption+ chat${plusThreadIds.size === 1 ? '' : 's'} to Normal Encryption.`,
        'success'
      );
    } finally {
      setKeyBusy(false);
    }
  }, [myCz, threadEncModes, splitSettingsMap, chatThreadKeyRecords, notify]);

  const handleUpdateAutoBackupConfig = useCallback(
    (patch: Partial<ChatAutoBackupConfig>, sessionPassphrase?: string) => {
      if (typeof sessionPassphrase === 'string') {
        autoBackupPassphraseRef.current = sessionPassphrase;
      }
      setAutoBackupConfig((prev) => {
        const next = { ...prev, ...patch };
        saveAutoBackupConfig(myCz, next);
        return next;
      });
    },
    [myCz]
  );

  const handleImportBundle = useCallback(
    async (
      keyPair: StoredChatKeyPair,
      importedMessages: CivicMessage[],
      importedPhotos: ExportedDevicePhoto[] = []
    ) => {
      setKeyBusy(true);
      try {
        const resolvedId = keyPair.deviceId || myDeviceId;
        const normalized: StoredChatKeyPair = {
          ...keyPair,
          deviceId: resolvedId,
          deviceLabel: keyPair.deviceLabel || getDefaultDeviceLabel(resolvedId),
        };
        saveDeviceKeyPair(normalized);
        const priv = await importRsaPrivateKey(normalized.privateKeyJwk);
        setDeviceKeyPair(normalized);
        setDevicePrivateKeyObj(priv);
        decCacheKeyRef.current = {};
        setDecryptedMap({});

        if (importedMessages.length > 0) {
          setArchiveMessages((prev) => {
            const merged = mergeMessagesWithArchive(importedMessages, prev);
            saveLocalMessageArchive(myCz, merged);
            return merged;
          });
        }

        if (importedPhotos.length > 0) {
          await importLocalDevicePhotosFromBase64(myCz, importedPhotos);
          await loadLocalPhotosFresh(myCz);
        }

        const mergedDevices = mergeCitizenDeviceKeyEntry(
          citizen.chatDeviceKeys,
          buildDeviceEntry(normalized)
        );
        await upsertDoc(
          'citizens',
          citizen.id,
          {
            chatDeviceKeys: mergedDevices,
            chatDevicePublicKeyJwk: normalized.publicKeyJwk,
            chatKeyUpdatedAt: new Date().toISOString(),
          },
          false
        ).catch(() => {});
      } finally {
        setKeyBusy(false);
      }
    },
    [myCz, myDeviceId, citizen.id, citizen.chatDeviceKeys, buildDeviceEntry, loadLocalPhotosFresh, upsertDoc]
  );

  const handleClearArchive = useCallback(() => {
    setArchiveMessages([]);
    saveLocalMessageArchive(myCz, []);
    notify('Cleared local transferred message archive.', 'info');
  }, [myCz, notify]);

  const handleDeleteAllLocalData = useCallback(
    async (opts: {
      clearArchive: boolean;
      clearPhotos: boolean;
      deleteDeviceKey: boolean;
    }) => {
      setKeyBusy(true);
      const removed: string[] = [];
      try {
        if (opts.clearArchive) {
          setArchiveMessages([]);
          saveLocalMessageArchive(myCz, []);
          removed.push('local message archive');
        }
        if (opts.clearPhotos) {
          await clearLocalDevicePhotosForCitizen(myCz);
          revokeAllObjectUrls();
          setDirectPhotosByThread({});
          removed.push('on-device photos');
        }
        if (opts.deleteDeviceKey) {
          const targetIds = new Set<string>([myDeviceId]);
          if (deviceKeyPair?.deviceId) targetIds.add(deviceKeyPair.deviceId);
          removeDeviceKeyPair(myCz);
          setDeviceKeyPair(null);
          setDevicePrivateKeyObj(null);
          decCacheKeyRef.current = {};
          setDecryptedMap({});
          setThreadEncModes((prev) => {
            const next: Record<string, ChatEncryptionMode> = {};
            for (const [tid, mode] of Object.entries(prev)) {
              next[tid] = mode === 'device' ? 'cz' : mode;
            }
            saveLocalThreadEncModes(myCz, next);
            return next;
          });
          const nextList = (citizen.chatDeviceKeys || []).filter(
            (d) => !targetIds.has(d.deviceId)
          );
          await upsertDoc(
            'citizens',
            citizen.id,
            {
              chatDeviceKeys: nextList,
              chatDevicePublicKeyJwk: nextList.length > 0 ? nextList[0].publicKeyJwk : '',
              chatKeyUpdatedAt: new Date().toISOString(),
            },
            false
          ).catch(() => {});
          clearLocalKeyring(myCz);
          setKeyring([]);
          removed.push('device Encryption+ key & keyring');
        }
        if (removed.length > 0) {
          notify(`Deleted ${removed.join(', ')}.`, 'info');
        }
      } catch {
        notify('Some local data could not be deleted.', 'error');
      } finally {
        setKeyBusy(false);
      }
    },
    [
      myCz,
      myDeviceId,
      deviceKeyPair,
      citizen.id,
      citizen.chatDeviceKeys,
      revokeAllObjectUrls,
      upsertDoc,
      notify,
    ]
  );

  const handleRestoreCloudBackup = useCallback(
    async (
      restoredMessages: CivicMessage[],
      restoredKeyPair: StoredChatKeyPair | null,
      restoredKeys: StoredSymmetricChatKey[] = []
    ) => {
      if (restoredKeys.length > 0) {
        const mergedKeys = mergeKeyringFromBackup(myCz, restoredKeys);
        setKeyring(mergedKeys);
      }
      if (restoredKeyPair) {
        await handleImportBundle(restoredKeyPair, restoredMessages, []);
        return;
      }
      decCacheKeyRef.current = {};
      setDecryptedMap({});
      if (restoredMessages.length > 0) {
        setArchiveMessages((prev) => {
          const merged = mergeMessagesWithArchive(restoredMessages, prev);
          saveLocalMessageArchive(myCz, merged);
          return merged;
        });
      }
    },
    [handleImportBundle, myCz]
  );

  const citizenLookup = useMemo(() => {
    const map = new Map<string, Citizen>();
    for (const c of citizens) {
      map.set(c.docId.trim().toUpperCase(), c);
    }
    return map;
  }, [citizens]);

  const myGroups = useMemo(
    () =>
      messageGroups.filter((g) =>
        (g.memberCitizenDocIds || [])
          .map((id) => (id || '').trim().toUpperCase())
          .includes(myCz)
      ),
    [messageGroups, myCz]
  );

  const myGroupMap = useMemo(() => {
    const map = new Map<string, CivicMessageGroup>();
    for (const g of myGroups) {
      map.set(g.groupId, g);
    }
    return map;
  }, [myGroups]);

  const mergedMyMessages = useMemo(() => {
    const cloudMine = getMessagesForCitizen(messages, citizen.docId);
    const archiveMine = getMessagesForCitizen(archiveMessages, citizen.docId);
    return mergeMessagesWithArchive(cloudMine, archiveMine).filter((m) => {
      const deletedFor = (m.deletedForCitizenDocIds || []).map((id) =>
        (id || '').trim().toUpperCase()
      );
      return !deletedFor.includes(myCz);
    });
  }, [messages, archiveMessages, citizen.docId, myCz]);

  // Safety fallback: if ANY incoming encrypted message from another participant uses a keyId
  // that is still marked unacked in our local keyring, mark it confirmed right away.
  useEffect(() => {
    if (!myCz || mergedMyMessages.length === 0 || keyring.length === 0) return;
    const unackedIds = new Set(keyring.filter((k) => !k.peerAcked).map((k) => k.keyId));
    if (unackedIds.size === 0) return;
    const confirmedIds = new Set<string>();
    for (const m of mergedMyMessages) {
      if (!m.encrypted || !m.encryptionKeyId) continue;
      if ((m.senderCitizenDocId || '').trim().toUpperCase() === myCz) continue;
      if (unackedIds.has(m.encryptionKeyId)) {
        confirmedIds.add(m.encryptionKeyId);
      }
    }
    if (confirmedIds.size === 0) return;
    let latest = keyringRef.current;
    for (const keyId of confirmedIds) {
      latest = markKeyringEntryAcked(myCz, keyId);
    }
    setKeyring(latest);
    keyringRef.current = latest;
    decCacheKeyRef.current = {};
  }, [mergedMyMessages, keyring, myCz]);

  // Subscribe once to ephemeral live signals (typing bubbles + peers waiting for P2P)
  useEffect(() => {
    if (!myCz) return;
    return subscribeLiveChatSignals(myCz, (snap) => {
      setLiveSignals(snap);
    });
  }, [myCz]);

  // Clean up typing stop timer and ephemeral typing doc on unmount
  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      if (activeTypingThreadRef.current) {
        void clearTypingSignal(activeTypingThreadRef.current, myCz);
        activeTypingThreadRef.current = null;
      }
    };
  }, [myCz]);

  // Decrypt all visible encrypted messages in memory whenever messages, keyring, or device/CZ keys change
  useEffect(() => {
    let cancelled = false;
    const activeDevId = deviceKeyPair?.deviceId || myDeviceId;
    const keySignature = `${czKeyPair?.fingerprint || 'none'}_${deviceKeyPair?.fingerprint || 'none'}_kr${keyring.length}`;

    const pending = mergedMyMessages.filter((m) => {
      if (!m.encrypted) return false;
      const cacheKey = `${m.id}::${m.encryptionMode || ''}::${m.encryptionKeyId || ''}::${(m.ciphertext || '').slice(0, 12)}::${keySignature}`;
      return decCacheKeyRef.current[m.id] !== cacheKey;
    });

    if (pending.length === 0) return;

    void (async () => {
      const updates: Record<string, DecryptResult> = {};
      for (const m of pending) {
        let res: DecryptResult | null = null;

        // 1. Primary path: look up exact key ID in local keyring (holds BOTH cz & device keys)
        if (m.encryptionKeyId && m.ciphertext && m.iv) {
          const krEntry = findKeyringKeyById(keyring, m.encryptionKeyId);
          if (krEntry) {
            const payload = await tryDecryptWithKeyringB64({
              ciphertext: m.ciphertext,
              iv: m.iv,
              rawKeyB64: krEntry.rawKeyB64,
            });
            if (payload) {
              res = { ok: true, payload };
            }
          }
        }

        // 2. Fallback: active cached chat key (legacy chatThreadKeys docs)
        if (!res) {
          const rec = chatThreadKeyRecords[m.threadId];
          const cachedChat = rec
            ? unwrappedChatKeys[`${rec.id || rec.threadId}::v${rec.keyVersion || 1}::${rec.mode}`]
            : undefined;
          if (cachedChat && m.ciphertext && m.iv) {
            const fastPayload = await tryDecryptWithChatKey({
              ciphertext: m.ciphertext,
              iv: m.iv,
              chatKey: cachedChat.key,
            });
            if (fastPayload) {
              res = { ok: true, payload: fastPayload };
            }
          }
        }

        // 3. Fallback: envelope unwrap (keeps Normal CZ Encryption readable on ANY device logged into your account!)
        if (!res && m.wrappedKeys && Object.keys(m.wrappedKeys).length > 0) {
          res = await decryptMessageEnvelope({
            message: m,
            myCzDocId: myCz,
            myDeviceId: activeDevId,
            myCzPrivateKey: czPrivateKeyObj,
            myDevicePrivateKey: devicePrivateKeyObj,
          });
        }

        // 4. Key-ID-only Encryption+ message not found in local keyring
        if (!res) {
          res = {
            ok: false,
            reason: m.encryptionMode === 'device' ? 'missing_device_key' : 'missing_cz_key',
          };
        }

        if (cancelled) return;
        updates[m.id] = res;
        if (res.ok || res.reason === 'no_wrapped_key' || res.reason === 'decrypt_failed') {
          decCacheKeyRef.current[m.id] = `${m.id}::${m.encryptionMode || ''}::${m.encryptionKeyId || ''}::${(m.ciphertext || '').slice(0, 12)}::${keySignature}`;
        }
      }
      if (!cancelled && Object.keys(updates).length > 0) {
        setDecryptedMap((prev) => ({ ...prev, ...updates }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    mergedMyMessages,
    keyring,
    chatThreadKeyRecords,
    unwrappedChatKeys,
    myCz,
    myDeviceId,
    deviceKeyPair?.deviceId,
    czPrivateKeyObj,
    devicePrivateKeyObj,
    czKeyPair?.fingerprint,
    deviceKeyPair?.fingerprint,
  ]);

  const getMessageContent = useCallback(
    (
      m: CivicMessage
    ): {
      locked: boolean;
      lockMessage?: string;
      text?: string;
      sharedItem?: CivicMessageShare;
      txInfo?: CivicMessageTx;
      photoInfo?: CivicMessagePhoto;
    } => {
      if (!m.encrypted) {
        return {
          locked: false,
          text: m.text,
          sharedItem: m.sharedItem,
          txInfo: m.txInfo,
          photoInfo: m.photoInfo,
        };
      }
      const res = decryptedMap[m.id];
      const keyTag = m.encryptionKeyId ? ` (Key: ${m.encryptionKeyId})` : '';
      if (!res) {
        return { locked: true, lockMessage: `Decrypting message${keyTag}...` };
      }
      if (!res.ok) {
        if (res.reason === 'missing_device_key') {
          return {
            locked: true,
            lockMessage: `Encryption+ message${keyTag} — key not found on this device. Restore backup or receive via P2P.`,
          };
        }
        if (res.reason === 'missing_cz_key') {
          return { locked: true, lockMessage: `Waiting for encryption key${keyTag}...` };
        }
        if (res.reason === 'decrypt_failed') {
          return {
            locked: true,
            lockMessage: `Encrypted for a different key${keyTag} — transfer the original key to read.`,
          };
        }
        return { locked: true, lockMessage: `Encrypted message unavailable${keyTag}.` };
      }
      return {
        locked: false,
        text: res.payload.text,
        sharedItem: res.payload.sharedItem,
        txInfo: res.payload.txInfo,
        photoInfo: res.payload.photoInfo,
      };
    },
    [decryptedMap]
  );

  const threads = useMemo<ThreadSummary[]>(() => {
    const dmBuckets = new Map<string, CivicMessage[]>();
    const groupBuckets = new Map<string, CivicMessage[]>();

    for (const m of mergedMyMessages) {
      if (m.threadType === 'group' && m.groupId) {
        const list = groupBuckets.get(m.groupId) || [];
        list.push(m);
        groupBuckets.set(m.groupId, list);
      } else {
        const list = dmBuckets.get(m.threadId) || [];
        list.push(m);
        dmBuckets.set(m.threadId, list);
      }
    }

    const summaries: ThreadSummary[] = [];

    dmBuckets.forEach((list, threadId) => {
      const sorted = sortMessagesAsc(list);
      const last = sorted[sorted.length - 1] || null;
      const isMeSender = (last?.senderCitizenDocId || '').trim().toUpperCase() === myCz;
      const peerCzRaw = isMeSender ? last?.recipientCitizenDocId : last?.senderCitizenDocId;
      const peerCzDocId = (peerCzRaw || '').trim().toUpperCase();
      const peerCzObj = citizenLookup.get(peerCzDocId);
      const peerUsername =
        peerCzObj?.username ||
        (isMeSender ? last?.recipientUsername : last?.senderUsername) ||
        peerCzDocId;
      const unreadCount = sorted.reduce(
        (sum, m) => (isMessageUnreadForCitizen(m, myCz) ? sum + 1 : sum),
        0
      );
      summaries.push({
        key: `dm:${peerCzDocId}`,
        kind: 'dm',
        threadId,
        title: peerUsername,
        subtitle: peerCzDocId,
        peerCzDocId,
        lastMessage: last,
        lastTimestampIso: last?.createdAtIso || '',
        unreadCount,
        messages: sorted,
      });
    });

    for (const g of myGroups) {
      const sorted = sortMessagesAsc(groupBuckets.get(g.groupId) || []);
      const last = sorted[sorted.length - 1] || null;
      const unreadCount = sorted.reduce(
        (sum, m) => (isMessageUnreadForCitizen(m, myCz) ? sum + 1 : sum),
        0
      );
      const memberCount = g.memberCitizenDocIds.length;
      summaries.push({
        key: `group:${g.groupId}`,
        kind: 'group',
        threadId: g.groupId,
        title: g.name,
        subtitle: `${memberCount} member${memberCount === 1 ? '' : 's'} · Group`,
        group: g,
        lastMessage: last,
        lastTimestampIso: last?.createdAtIso || g.lastMessageAtIso || g.createdAtIso || '',
        unreadCount,
        messages: sorted,
      });
    }

    summaries.sort((a, b) => b.lastTimestampIso.localeCompare(a.lastTimestampIso));
    return summaries;
  }, [mergedMyMessages, myGroups, myCz, citizenLookup]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return threads.filter((t) => {
      if (threadFilter === 'dm' && t.kind !== 'dm') return false;
      if (threadFilter === 'group' && t.kind !== 'group') return false;
      if (!q) return true;
      const lastDecoded = t.lastMessage ? getMessageContent(t.lastMessage) : null;
      return (
        t.title.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        (t.peerCzDocId || '').toLowerCase().includes(q) ||
        (t.group?.groupId || '').toLowerCase().includes(q) ||
        (t.group?.description || '').toLowerCase().includes(q) ||
        (lastDecoded?.text || '').toLowerCase().includes(q) ||
        (lastDecoded?.sharedItem?.docId || '').toLowerCase().includes(q) ||
        (lastDecoded?.photoInfo?.fileName || '').toLowerCase().includes(q) ||
        (lastDecoded?.txInfo?.txId || '').toLowerCase().includes(q)
      );
    });
  }, [threads, threadSearch, threadFilter, getMessageContent]);

  const activeThread = useMemo<ThreadSummary | null>(() => {
    if (!activeSelection) return null;
    if (activeSelection.kind === 'group') {
      return (
        threads.find((t) => t.kind === 'group' && t.group?.groupId === activeSelection.groupId) ||
        null
      );
    }
    const peerUpper = activeSelection.peerCzDocId.trim().toUpperCase();
    const tid = makeMessageThreadId(citizen.docId, peerUpper);
    const existing = threads.find((t) => t.kind === 'dm' && t.threadId === tid);
    if (existing) return existing;
    const peerObj = citizenLookup.get(peerUpper);
    return {
      key: `dm:${peerUpper}`,
      kind: 'dm',
      threadId: tid,
      title: peerObj?.username || peerUpper,
      subtitle: peerObj?.docId || peerUpper,
      peerCzDocId: peerObj?.docId?.trim().toUpperCase() || peerUpper,
      lastMessage: null,
      lastTimestampIso: '',
      unreadCount: 0,
      messages: [],
    };
  }, [activeSelection, citizen.docId, threads, citizenLookup]);

  const activeThreadRef = useRef(activeThread);
  activeThreadRef.current = activeThread;
  activeThreadIdRef.current = activeThread?.threadId || null;

  const getThreadEncMode = useCallback(
    (threadId: string, threadMessages?: CivicMessage[], isGroup?: boolean): ChatEncryptionMode => {
      const rec = chatThreadKeyRecords[threadId];
      if (rec) {
        // Rule 2: Group chats NEVER use Encryption+
        if ((isGroup || rec.threadType === 'group') && rec.mode === 'device') {
          return 'cz';
        }
        return rec.mode;
      }
      const explicit = threadEncModes[threadId];
      if (explicit) {
        if (isGroup && explicit === 'device') return 'cz';
        return explicit;
      }
      if (
        threadMessages &&
        threadMessages.some(
          (m) => m.encrypted && (m.encryptionMode === 'device' || m.upgradeToPlusPending === true)
        )
      ) {
        return isGroup ? 'cz' : 'device';
      }
      if (threadMessages && threadMessages.some((m) => m.encrypted)) {
        return 'cz';
      }
      // Rule 3: New chats start as 'none' (NO default encryption)
      return 'none';
    },
    [chatThreadKeyRecords, threadEncModes]
  );

  const activeEncMode: ChatEncryptionMode = activeThread
    ? getThreadEncMode(activeThread.threadId, activeThread.messages, activeThread.kind === 'group')
    : 'none';
  const activeChatKeyRecord = activeThread ? chatThreadKeyRecords[activeThread.threadId] || null : null;
  const activeUnwrappedChatKey =
    activeChatKeyRecord && activeChatKeyRecord.mode !== 'none'
      ? unwrappedChatKeys[`${activeChatKeyRecord.threadId}::v${activeChatKeyRecord.keyVersion || 1}::${activeChatKeyRecord.mode}`] || null
      : null;
  const activeSettingUpMode = activeThread ? settingUpModeByThread[activeThread.threadId] || null : null;

  const activeGroup =
    activeThread?.kind === 'group' && activeThread.group
      ? myGroupMap.get(activeThread.group.groupId) || activeThread.group
      : null;

  const isActiveGroupAdmin = useMemo(() => {
    if (!activeGroup) return false;
    return (activeGroup.adminCitizenDocIds || [])
      .map((id) => id.trim().toUpperCase())
      .includes(myCz);
  }, [activeGroup, myCz]);

  const isActiveGroupCreator = Boolean(
    activeGroup && activeGroup.creatorCitizenDocId.trim().toUpperCase() === myCz
  );

  // Build RecipientKeyInfo list for the active thread (multi-device aware)
  const activeParticipantKeyInfos = useMemo<RecipientKeyInfo[]>(() => {
    if (!activeThread) return [];
    const ids =
      activeThread.kind === 'group' && activeGroup
        ? normalizeCzList(activeGroup.memberCitizenDocIds, 30)
        : activeThread.peerCzDocId
          ? [myCz, activeThread.peerCzDocId]
          : [];
    return ids.map((czId) => {
      const upper = czId.trim().toUpperCase();
      const found = citizenLookup.get(upper);
      if (upper === myCz) {
        const myDevices = deviceKeyPair
          ? mergeCitizenDeviceKeyEntry(citizen.chatDeviceKeys, buildDeviceEntry(deviceKeyPair))
          : citizen.chatDeviceKeys;
        return {
          czDocId: upper,
          czPublicKeyJwk: czKeyPair?.publicKeyJwk || found?.chatCzPublicKeyJwk,
          devicePublicKeyJwk: deviceKeyPair?.publicKeyJwk || found?.chatDevicePublicKeyJwk,
          deviceKeys: myDevices,
          preferredMode: activeEncMode,
        };
      }
      return {
        czDocId: upper,
        czPublicKeyJwk: found?.chatCzPublicKeyJwk,
        devicePublicKeyJwk: found?.chatDevicePublicKeyJwk,
        deviceKeys: found?.chatDeviceKeys,
        preferredMode: found?.chatEncryptionMode || 'cz',
      };
    });
  }, [
    activeThread,
    activeGroup,
    myCz,
    citizenLookup,
    citizen.chatDeviceKeys,
    buildDeviceEntry,
    czKeyPair?.publicKeyJwk,
    deviceKeyPair,
    activeEncMode,
  ]);

  const encryptionPreview = useMemo(
    () => getThreadEncryptionPreview(activeEncMode, activeParticipantKeyInfos),
    [activeEncMode, activeParticipantKeyInfos]
  );

  // Stop any active direct photo session and presence watcher when switching threads
  useEffect(() => {
    void p2pSessionRef.current?.stop();
    p2pSessionRef.current = null;
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (activeTypingThreadRef.current && activeTypingThreadRef.current !== activeThread?.threadId) {
      void clearTypingSignal(activeTypingThreadRef.current, myCz);
      activeTypingThreadRef.current = null;
    }
    lastTypingSentAtRef.current = 0;
    setPeerChatOpen(false);
    setDirectReady(false);
    setDirectMessagesOnly(false);
    setPeerDirectReady(false);
    setDirectLinkState('off');
    setDirectLinkDetail('');
    setTransferProgress(null);
    setReactionPickerMsgId(null);
    setConfirmDeleteMsgId(null);
    setConfirmDeleteChat(false);
    if (activeThread?.threadId) {
      void refreshMessagesNow();
    }
  }, [activeThread?.key, activeThread?.threadId, myCz, refreshMessagesNow]);

  // Cooperative "Delete for me": when another participant deletes a message for themselves,
  // it stays in Firestore until every remaining participant opens the chat, saves it locally
  // on their device, acknowledges, and then removes it permanently from the database.
  useEffect(() => {
    if (!activeThread) return;
    const myUpper = myCz.trim().toUpperCase();
    const candidates = messages.filter((m) => {
      if (m.threadId !== activeThread.threadId) return false;
      const deletedFor = (m.deletedForCitizenDocIds || []).map((x) => (x || '').trim().toUpperCase());
      if (deletedFor.length === 0) return false;
      if (deletedFor.includes(myUpper)) return false;
      const archivedBy = (m.archivedLocallyByCitizenDocIds || []).map((x) => (x || '').trim().toUpperCase());
      const participants = (m.participants || []).map((x) => (x || '').trim().toUpperCase());
      const needsArchiveAck = !archivedBy.includes(myUpper);
      const allCoveredNow = participants.length > 0 && participants.every((p) => deletedFor.includes(p) || archivedBy.includes(p));
      return (needsArchiveAck || allCoveredNow) && !archivingPendingIdsRef.current.has(m.id);
    });
    if (candidates.length === 0) return;

    for (const msg of candidates) {
      archivingPendingIdsRef.current.add(msg.id);
      const localCopy: CivicMessage = {
        ...msg,
        savedLocallyAfterPeerDelete: true,
        createdAt: undefined,
        updatedAt: undefined,
      };
      setArchiveMessages((prev) => {
        const merged = mergeMessagesWithArchive([localCopy], prev);
        saveLocalMessageArchive(myUpper, merged);
        return merged;
      });

      void (async () => {
        try {
          const prevDeleted = normalizeCzList(msg.deletedForCitizenDocIds || [], 30);
          const prevArchived = normalizeCzList(msg.archivedLocallyByCitizenDocIds || [], 30);
          const nextArchived = normalizeCzList([...prevArchived, myUpper], 30);
          const msgRef = doc(db, 'registries', 'main', 'messages', msg.id);

          if (!prevArchived.includes(myUpper)) {
            await updateDoc(msgRef, {
              archivedLocallyByCitizenDocIds: nextArchived,
              updatedAt: serverTimestamp(),
            });
          }

          const covered = new Set([...prevDeleted, ...nextArchived]);
          const allParticipants = normalizeCzList(msg.participants || [], 30);
          if (allParticipants.length > 0 && allParticipants.every((p) => covered.has(p))) {
            await deleteDoc(msgRef);
          }
        } catch {
          // Will retry safely on next open if offline or transient error
          archivingPendingIdsRef.current.delete(msg.id);
        }
      })();
    }
  }, [activeThread, messages, myCz]);

  // Announce open DM presence so both sides automatically detect mutual open and upgrade to Encryption+
  useEffect(() => {
    if (!activeThread || activeThread.kind !== 'dm' || !activeThread.peerCzDocId) {
      presenceRef.current?.stop();
      presenceRef.current = null;
      setPeerChatOpen(false);
      return;
    }

    const watcher = new ChatOpenPresence({
      threadId: activeThread.threadId,
      myCz,
      peerCz: activeThread.peerCzDocId,
      onPeerOpenChange: (open) => setPeerChatOpen(open),
    });
    presenceRef.current = watcher;
    watcher.start();

    return () => {
      watcher.stop();
      if (presenceRef.current === watcher) presenceRef.current = null;
    };
  }, [activeThread?.threadId, activeThread?.kind, activeThread?.peerCzDocId, myCz]);

  // Automatically create & share an Encryption+ key ONLY when BOTH users open a DM simultaneously.
  // Once ANY Encryption+ key exists for this chat (acked or pending), NEVER change or replace it automatically.
  // Plain text stays used until at least one other device receives & confirms the key.
  useEffect(() => {
    if (
      !peerChatOpen ||
      !activeThread ||
      activeThread.kind !== 'dm' ||
      !activeThread.peerCzDocId
    ) {
      return;
    }
    const threadId = activeThread.threadId;
    const threadTitle = activeThread.title;
    const peerCz = activeThread.peerCzDocId.trim().toUpperCase();

    // Respect explicit manual selection of None or Normal (CZ) for THIS chat
    const manualChoice = manualThreadModeRef.current[threadId];
    if (manualChoice === 'none' || manualChoice === 'cz') {
      return;
    }

    // Rule 1: Once ANY Encryption+ key exists for this chat (even if waiting for confirmation),
    // never automatically create or overwrite it!
    const existingAnyDevice = getActiveKeyringKeyForThread(keyring, threadId, 'device', {
      requireAcked: false,
    });
    if (existingAnyDevice) {
      autoUpgradedThreadsRef.current.add(threadId);
      return;
    }

    // Also skip if a handoff doc is already waiting in Firestore
    const existingPending =
      chatThreadKeyRecords[threadId]?.mode === 'device' ||
      chatThreadKeyRecords[`${threadId}__${myCz}`]?.mode === 'device';
    if (existingPending) return;

    if (autoUpgradedThreadsRef.current.has(threadId)) return;
    if (autoDeviceKeyInFlightRef.current) return;

    // Respect P2P-only key setting (wait for live P2P connection before creating/sharing)
    const p2pConnected = Boolean(p2pSessionRef.current?.isConnected);
    if (p2pOnlyKeys && !p2pConnected) {
      return;
    }

    autoDeviceKeyInFlightRef.current = true;
    void (async () => {
      try {
        // Prefer direct P2P key share (zero database touch) when connected
        if (p2pConnected && p2pSessionRef.current) {
          if (getActiveKeyringKeyForThread(keyringRef.current, threadId, 'device')) {
            autoUpgradedThreadsRef.current.add(threadId);
            return;
          }
          const rawBytes = generateChatCodeBytes();
          const keyId = generateShortKeyId();
          const rawKeyB64 = rawBytesToKeyB64(rawBytes);
          const createdAtIso = new Date().toISOString();
          const sent = p2pSessionRef.current.sendDirectChatKey({
            keyId,
            threadId,
            scope: 'device',
            rawKeyB64,
            createdAtIso,
          });
          if (sent) {
            const nextRing = upsertKeyringEntry(myCz, {
              keyId,
              threadId,
              scope: 'device',
              rawKeyB64,
              createdAtIso,
              sharedVia: 'p2p',
              peerAcked: false,
            });
            setKeyring(nextRing);
            keyringRef.current = nextRing;
            setThreadEncMode(threadId, 'device');
            autoUpgradedThreadsRef.current.add(threadId);
            notifyRef.current(
              `Sent Encryption+ key ${keyId} via P2P. Plain text stays used until confirmed.`,
              'info'
            );
          }
          return;
        }

        let pair = deviceKeyPair;
        let createdNew = false;
        if (!pair) {
          const base = await generateChatRsaKeyPair(myCz);
          pair = {
            ...base,
            deviceId: myDeviceId,
            deviceLabel: getDefaultDeviceLabel(myDeviceId),
          };
          saveDeviceKeyPair(pair);
          const priv = await importRsaPrivateKey(pair.privateKeyJwk);
          setDeviceKeyPair(pair);
          setDevicePrivateKeyObj(priv);
          createdNew = true;
        }
        const myDevices = mergeCitizenDeviceKeyEntry(
          citizen.chatDeviceKeys,
          buildDeviceEntry(pair)
        );
        const alreadyRegistered = (citizen.chatDeviceKeys || []).some(
          (d) =>
            d.deviceId === (pair!.deviceId || myDeviceId) &&
            d.publicKeyJwk === pair!.publicKeyJwk
        );
        if (createdNew || !alreadyRegistered) {
          await upsertDoc(
            'citizens',
            citizen.id,
            {
              chatDeviceKeys: myDevices,
              chatDevicePublicKeyJwk: pair.publicKeyJwk,
              chatKeyUpdatedAt: new Date().toISOString(),
            },
            false
          ).catch(() => {});
        }

        // Wait until peer's device key is registered too before sending ephemeral Encryption+ handoff
        const peerObj = citizenLookup.get(peerCz);
        const peerDevices = getEffectiveDeviceKeys({
          deviceKeys: peerObj?.chatDeviceKeys,
          devicePublicKeyJwk: peerObj?.chatDevicePublicKeyJwk,
        });
        if (peerDevices.length === 0) {
          return;
        }

        // Deterministic stagger prevents two devices opening simultaneously from creating two different keys
        if (myCz > peerCz) {
          await new Promise((r) => window.setTimeout(r, 950));
          if (activeThreadIdRef.current !== threadId) return;
          if (getActiveKeyringKeyForThread(keyringRef.current, threadId, 'device')) {
            autoUpgradedThreadsRef.current.add(threadId);
            return;
          }
        }

        // Re-check Firestore right before creating so we never overwrite a key the peer just created
        const remoteExisting = await fetchChatThreadKeyOnce(threadId);
        if (
          remoteExisting &&
          remoteExisting.mode === 'device' &&
          remoteExisting.deliveryStatus !== 'received' &&
          remoteExisting.wrappedChatKeys &&
          Object.keys(remoteExisting.wrappedChatKeys).length > 0
        ) {
          autoUpgradedThreadsRef.current.add(threadId);
          return;
        }

        setSettingUpModeByThread((prev) => ({ ...prev, [threadId]: 'device' }));
        const res = await saveChatThreadKeySetup({
          threadId,
          threadType: 'dm',
          participants: [myCz, peerCz].sort(),
          mode: 'device',
          recipients: [
            {
              czDocId: myCz,
              deviceKeys: myDevices,
              devicePublicKeyJwk: pair.publicKeyJwk,
            },
            {
              czDocId: peerCz,
              deviceKeys: peerObj?.chatDeviceKeys,
              devicePublicKeyJwk: peerObj?.chatDevicePublicKeyJwk,
            },
          ],
          updatedByCz: myCz,
          senderDeviceId: myDeviceId,
          rotateKey: false,
        });
        if (res.ok) {
          const nextRing = upsertKeyringEntry(myCz, {
            keyId: res.unwrapped.keyId,
            threadId,
            scope: 'device',
            rawKeyB64: rawBytesToKeyB64(res.unwrapped.rawBytes),
            createdAtIso: res.record.createdAtIso,
            sharedVia: 'self',
            peerAcked: false,
          });
          setKeyring(nextRing);
          keyringRef.current = nextRing;
          setChatThreadKeyRecords((prev) => ({ ...prev, [res.record.id]: res.record }));
          setThreadEncMode(threadId, 'device');
          autoUpgradedThreadsRef.current.add(threadId);
          notifyRef.current(
            `Both open — shared Encryption+ key ${res.unwrapped.keyId} for "${threadTitle}". Plain text stays used until confirmed.`,
            'info'
          );
        }
      } catch {
        // non-fatal; chat continues as Plain Text
      } finally {
        setSettingUpModeByThread((prev) => ({ ...prev, [threadId]: null }));
        autoDeviceKeyInFlightRef.current = false;
      }
    })();
  }, [
    peerChatOpen,
    activeThread?.threadId,
    activeThread?.kind,
    activeThread?.peerCzDocId,
    activeThread?.title,
    deviceKeyPair,
    keyring,
    p2pOnlyKeys,
    chatThreadKeyRecords,
    citizenLookup,
    citizen.id,
    citizen.chatDeviceKeys,
    myCz,
    myDeviceId,
    buildDeviceEntry,
    setThreadEncMode,
    upsertDoc,
  ]);

  // Auto-backup: stores ONLY encryption keys + latest 100 encrypted messages, replaces old auto-backup
  const encryptedMsgCountForBackup = useMemo(
    () => mergedMyMessages.filter((m) => Boolean(m.encrypted && m.ciphertext && m.iv)).length,
    [mergedMyMessages]
  );
  useEffect(() => {
    if (!autoBackupConfig.enabled) return;
    if (autoBackupInFlightRef.current) return;
    if (keyring.length === 0 && encryptedMsgCountForBackup === 0) return;

    const kind = autoBackupConfig.encryptionKind;
    if (kind === 'device_hybrid' && !deviceKeyPair) return;
    if (kind === 'passphrase_aes_gcm' && autoBackupPassphraseRef.current.trim().length < 6) return;

    const now = Date.now();
    if (now - lastAutoBackupAtRef.current < 120_000) return;

    const lastCount = autoBackupConfig.lastMessageCount ?? -1;
    const msgDelta = encryptedMsgCountForBackup - lastCount;
    if (lastCount >= 0 && msgDelta < 10 && autoBackupConfig.lastBackupAtIso) {
      return;
    }

    autoBackupInFlightRef.current = true;
    const timer = window.setTimeout(() => {
      void createEncryptedCloudBackup({
        citizenDocId: myCz,
        label: 'Auto Backup',
        isAutoBackup: true,
        encryptionKind: kind,
        passphrase:
          kind === 'passphrase_aes_gcm' ? autoBackupPassphraseRef.current : undefined,
        includeDeviceKey: false,
        deviceKeyPair,
        messages: mergedMyMessages,
        keys: keyring,
      })
        .then((res) => {
          if (res.ok) {
            lastAutoBackupAtRef.current = Date.now();
            setAutoBackupConfig((prev) => {
              const next: ChatAutoBackupConfig = {
                ...prev,
                lastBackupAtIso: res.record.createdAtIso,
                lastMessageCount: encryptedMsgCountForBackup,
              };
              saveAutoBackupConfig(myCz, next);
              return next;
            });
          }
        })
        .finally(() => {
          autoBackupInFlightRef.current = false;
        });
    }, 3_000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    autoBackupConfig.enabled,
    autoBackupConfig.encryptionKind,
    autoBackupConfig.lastBackupAtIso,
    autoBackupConfig.lastMessageCount,
    keyring,
    encryptedMsgCountForBackup,
    deviceKeyPair,
    mergedMyMessages,
    myCz,
  ]);

  // Manage live WebRTC Direct Photo Session when user toggles Ready in a DM chat
  useEffect(() => {
    if (
      !directReady ||
      !activeThread ||
      activeThread.kind !== 'dm' ||
      !activeThread.peerCzDocId
    ) {
      if (p2pSessionRef.current) {
        void p2pSessionRef.current.stop();
        p2pSessionRef.current = null;
      }
      return;
    }

    const threadId = activeThread.threadId;
    const peerCz = activeThread.peerCzDocId;
    const peerName = activeThread.title;

    const session = new DirectPhotoSession({
      threadId,
      myCz,
      myName: citizen.username,
      peerCz,
      peerName,
      callbacks: {
        onStateChange: (state, detail) => {
          setDirectLinkState(state);
          setDirectLinkDetail(detail || '');
        },
        onPeerReadyChange: (ready) => setPeerDirectReady(ready),
        onTransferProgress: (info) => setTransferProgress(info),
        onPhotoReceived: (photo) => {
          objectUrlsRef.current.add(photo.objectUrl);
          setDirectPhotosByThread((prev) => ({
            ...prev,
            [threadId]: [...(prev[threadId] || []), photo],
          }));
          // Persist strictly locally on-device (IndexedDB) — NEVER uploaded to server
          void fetch(photo.objectUrl)
            .then((r) => r.blob())
            .then((blob) =>
              saveLocalDevicePhoto({
                id: photo.id,
                citizenDocId: myCz,
                threadId,
                senderCitizenDocId: photo.senderCitizenDocId,
                senderUsername: photo.senderUsername,
                fileName: photo.fileName,
                mimeType: photo.mimeType,
                sizeBytes: photo.sizeBytes,
                receivedAtIso: photo.receivedAtIso,
                isMine: false,
                blob,
              })
            )
            .catch(() => {});
          notifyRef.current(`Received direct photo "${photo.fileName}" (saved locally on device).`, 'success');
        },
        onDirectMessageReceived: (incoming) => {
          const localMsg: CivicMessage = {
            id: incoming.id,
            threadId,
            threadType: 'dm',
            participants: [myCz, peerCz].sort(),
            senderCitizenDocId: incoming.senderCitizenDocId,
            senderUsername: incoming.senderUsername,
            recipientCitizenDocId: myCz,
            recipientUsername: citizen.username,
            kind: incoming.photoInfo ? 'photo' : 'text',
            text: incoming.text,
            photoInfo: incoming.photoInfo,
            encrypted: false,
            encryptionMode: 'none',
            encryptionLabel: 'Plain Text',
            readByRecipient: true,
            readByCitizenDocIds: [incoming.senderCitizenDocId, myCz],
            p2pDirect: true,
            createdAtIso: incoming.createdAtIso,
          };
          setArchiveMessages((prev) => {
            const merged = mergeMessagesWithArchive([localMsg], prev);
            saveLocalMessageArchive(myCz, merged);
            return merged;
          });
        },
        onDirectTypingChange: (isTyping) => {
          const existingTimer = directTypingExpireTimersRef.current[threadId];
          if (existingTimer) {
            window.clearTimeout(existingTimer);
            delete directTypingExpireTimersRef.current[threadId];
          }
          setDirectTypingByThread((prev) =>
            prev[threadId] === isTyping ? prev : { ...prev, [threadId]: isTyping }
          );
          if (isTyping) {
            directTypingExpireTimersRef.current[threadId] = window.setTimeout(() => {
              delete directTypingExpireTimersRef.current[threadId];
              setDirectTypingByThread((prev) =>
                prev[threadId] ? { ...prev, [threadId]: false } : prev
              );
            }, 7_000);
          }
        },
        onDirectReactionReceived: ({ msgId, emoji, senderCitizenDocId }) => {
          const reactor = senderCitizenDocId.trim().toUpperCase();
          setArchiveMessages((prev) => {
            let changed = false;
            const next = prev.map((m) => {
              if (m.id !== msgId) return m;
              changed = true;
              const nextReactions = { ...(m.reactions || {}) };
              if (emoji) nextReactions[reactor] = emoji;
              else delete nextReactions[reactor];
              return { ...m, reactions: nextReactions };
            });
            if (changed) saveLocalMessageArchive(myCz, next);
            return changed ? next : prev;
          });
        },
        onDirectKeyReceived: (info) => {
          // Always accepted over P2P (even when "Only accept keys through P2P" is ON)
          const nextRing = upsertKeyringEntry(myCz, {
            keyId: info.keyId,
            threadId: info.threadId,
            scope: info.scope,
            rawKeyB64: info.rawKeyB64,
            createdAtIso: info.createdAtIso,
            sharedVia: 'p2p',
            peerAcked: true,
            ...(info.isSplitKey
              ? { isSplitKey: true, ownerCzDocId: info.ownerCzDocId || info.senderCitizenDocId }
              : {}),
          });
          setKeyring(nextRing);
          decCacheKeyRef.current = {};
          setDecryptedMap({});
          p2pSessionRef.current?.sendDirectChatKeyAck({
            keyId: info.keyId,
            threadId: info.threadId,
            deviceId: myDeviceId,
          });
          notifyRef.current(
            `Received ${info.scope === 'device' ? 'Encryption+' : 'Encryption'} key ${info.keyId} via P2P.`,
            'success'
          );
        },
        onDirectKeyAcked: (info) => {
          const nextRing = markKeyringEntryAcked(myCz, info.keyId);
          setKeyring(nextRing);
          notifyRef.current(
            `Peer confirmed key ${info.keyId} via P2P — future messages will encrypt.`,
            'success'
          );
        },
        onError: (msg) => notifyRef.current(msg, 'error'),
      },
    });
    p2pSessionRef.current = session;
    void session.start();

    return () => {
      void session.stop();
      if (p2pSessionRef.current === session) p2pSessionRef.current = null;
    };
  }, [directReady, activeThread?.threadId, activeThread?.kind, activeThread?.peerCzDocId, myCz, citizen.username]);

  const handleDirectPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeThread || activeThread.kind !== 'dm') return;
    if (!p2pSessionRef.current?.isConnected) {
      notify('Wait until both users are Ready and connected before sending a photo.', 'error');
      return;
    }
    if (!file.type.startsWith('image/')) {
      notify('Only image files are allowed for direct photo transfer.', 'error');
      return;
    }
    if (file.size > MAX_P2P_PHOTO_BYTES) {
      notify('Direct photos must be 5 MB or smaller.', 'error');
      return;
    }
    const sent = await p2pSessionRef.current.sendPhoto(file);
    if (sent) {
      objectUrlsRef.current.add(sent.objectUrl);
      setDirectPhotosByThread((prev) => ({
        ...prev,
        [activeThread.threadId]: [...(prev[activeThread.threadId] || []), sent],
      }));
      await saveLocalDevicePhoto({
        id: sent.id,
        citizenDocId: myCz,
        threadId: activeThread.threadId,
        senderCitizenDocId: sent.senderCitizenDocId,
        senderUsername: sent.senderUsername,
        fileName: sent.fileName,
        mimeType: file.type || sent.mimeType,
        sizeBytes: file.size,
        receivedAtIso: sent.receivedAtIso,
        isMine: true,
        blob: file,
      });
      const photoInfo: CivicMessagePhoto = {
        photoId: sent.id,
        fileName: sent.fileName.slice(0, 120),
        mimeType: (file.type || sent.mimeType || 'image/jpeg').slice(0, 80),
        sizeBytes: file.size,
        sentAtIso: sent.receivedAtIso,
      };
      if (directMessagesOnly && p2pSessionRef.current?.isConnected && activeThread.peerCzDocId) {
        const peerCz = activeThread.peerCzDocId.trim().toUpperCase();
        const directId = `p2pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        p2pSessionRef.current.sendDirectMessage({
          id: directId,
          photoInfo,
          createdAtIso: sent.receivedAtIso,
        });
        const localPhotoMsg: CivicMessage = {
          id: directId,
          threadId: activeThread.threadId,
          threadType: 'dm',
          participants: [myCz, peerCz].sort(),
          senderCitizenDocId: myCz,
          senderUsername: citizen.username,
          recipientCitizenDocId: peerCz,
          recipientUsername: activeThread.title,
          kind: 'photo',
          photoInfo,
          encrypted: false,
          encryptionMode: 'none',
          encryptionLabel: 'Plain Text',
          readByRecipient: true,
          readByCitizenDocIds: [myCz, peerCz],
          p2pDirect: true,
          createdAtIso: sent.receivedAtIso,
        };
        setArchiveMessages((prev) => {
          const merged = mergeMessagesWithArchive([localPhotoMsg], prev);
          saveLocalMessageArchive(myCz, merged);
          return merged;
        });
        notify(`Sent photo "${sent.fileName}" directly via P2P (skipped server).`, 'success');
        return;
      }
      // Record as a normal message containing ONLY the photo ID & metadata (zero image bytes in DB)
      try {
        await postMessage({
          kind: 'photo',
          photoInfo,
          createdAtIsoOverride: sent.receivedAtIso,
        });
      } catch {
        // local photo already saved & displayed
      }
      notify(`Sent photo "${sent.fileName}" (stored on device only).`, 'success');
    }
  };

  const handleClearThreadDirectPhotos = (threadId: string) => {
    const existing = directPhotosByThread[threadId] || [];
    for (const p of existing) {
      try {
        URL.revokeObjectURL(p.objectUrl);
      } catch {
        // ignore
      }
      objectUrlsRef.current.delete(p.objectUrl);
    }
    setDirectPhotosByThread((prev) => {
      const next = { ...prev };
      delete next[threadId];
      return next;
    });
    void deleteLocalDevicePhotosForThread(myCz, threadId);
  };

  // Sync Group Info edit inputs when opening modal
  useEffect(() => {
    if (showGroupInfo && activeGroup) {
      setEditGroupName(activeGroup.name);
      setEditGroupDesc(activeGroup.description || '');
      setAddMemberSearch('');
      setConfirmLeaveGroup(false);
      setConfirmDeleteGroup(false);
    }
  }, [showGroupInfo, activeGroup?.groupId]);

  // If user gets removed from currently open group, close it cleanly
  useEffect(() => {
    if (activeSelection?.kind === 'group' && !myGroupMap.has(activeSelection.groupId)) {
      setActiveSelection(null);
      setShowGroupInfo(false);
    }
  }, [activeSelection, myGroupMap]);

  // Mark unread incoming messages in active thread as read (skip archive-only msgs)
  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;
    const cloudIdSet = new Set(messages.map((m) => m.id));
    const unreadIncoming = activeThread.messages.filter(
      (m) =>
        cloudIdSet.has(m.id) &&
        isMessageUnreadForCitizen(m, myCz) &&
        !markedReadIdsRef.current.has(m.id)
    );
    if (unreadIncoming.length === 0) return;
    const readAt = new Date().toISOString();
    unreadIncoming.forEach((m) => {
      markedReadIdsRef.current.add(m.id);
      const nextReadBy = normalizeCzList([...(m.readByCitizenDocIds || []), myCz], 30);
      const patch =
        m.threadType === 'group'
          ? { readByCitizenDocIds: nextReadBy, readAt }
          : { readByRecipient: true, readByCitizenDocIds: nextReadBy, readAt };
      void upsertDoc('messages', m.id, patch, false).catch(() => {
        markedReadIdsRef.current.delete(m.id);
      });
    });
  }, [activeThread, messages, myCz, upsertDoc]);

  // Automatic unread-safe conversion: Normal (CZ) with upgradeToPlusPending -> Encryption+ (device-only)
  // Runs ONLY after the message is read AND every participant has >= 1 registered device key.
  useEffect(() => {
    if (!czPrivateKeyObj) return;
    const cloudIdSet = new Set(messages.map((m) => m.id));

    const candidates = mergedMyMessages.filter((m) => {
      if (!cloudIdSet.has(m.id)) return false;
      if (!m.encrypted || m.encryptionMode !== 'cz' || m.upgradeToPlusPending !== true) return false;
      if (convertingMsgIdsRef.current.has(m.id)) return false;
      const participants = normalizeCzList(m.participants || [], 30);
      if (participants.length === 0) return false;
      const isReadByAll =
        m.threadType === 'group'
          ? normalizeCzList(m.readByCitizenDocIds || [], 30).length >= participants.length
          : m.readByRecipient === true;
      if (!isReadByAll) return false;
      const allHaveDeviceKey = participants.every((czId) => {
        const c = citizenLookup.get(czId);
        const devs =
          czId === myCz && deviceKeyPair
            ? mergeCitizenDeviceKeyEntry(citizen.chatDeviceKeys, buildDeviceEntry(deviceKeyPair))
            : c?.chatDeviceKeys;
        return (
          getEffectiveDeviceKeys({
            deviceKeys: devs,
            devicePublicKeyJwk: czId === myCz ? deviceKeyPair?.publicKeyJwk || c?.chatDevicePublicKeyJwk : c?.chatDevicePublicKeyJwk,
          }).length > 0
        );
      });
      return allHaveDeviceKey;
    });

    if (candidates.length === 0) return;

    void (async () => {
      for (const m of candidates) {
        if (convertingMsgIdsRef.current.has(m.id)) continue;
        convertingMsgIdsRef.current.add(m.id);
        try {
          const dec = await decryptMessageEnvelope({
            message: m,
            myCzDocId: myCz,
            myDeviceId: deviceKeyPair?.deviceId || myDeviceId,
            myCzPrivateKey: czPrivateKeyObj,
            myDevicePrivateKey: devicePrivateKeyObj,
          });
          if (!dec.ok) {
            convertingMsgIdsRef.current.delete(m.id);
            continue;
          }
          const participants = normalizeCzList(m.participants || [], 30);
          const recipientInfos: RecipientKeyInfo[] = participants.map((czId) => {
            const found = citizenLookup.get(czId);
            if (czId === myCz && deviceKeyPair) {
              return {
                czDocId: czId,
                deviceKeys: mergeCitizenDeviceKeyEntry(
                  citizen.chatDeviceKeys,
                  buildDeviceEntry(deviceKeyPair)
                ),
                devicePublicKeyJwk: deviceKeyPair.publicKeyJwk,
                preferredMode: 'device',
              };
            }
            return {
              czDocId: czId,
              deviceKeys: found?.chatDeviceKeys,
              devicePublicKeyJwk: found?.chatDevicePublicKeyJwk,
              preferredMode: 'device',
            };
          });

          const upgraded = await encryptMessageEnvelope({
            payload: dec.payload,
            senderMode: 'device',
            recipients: recipientInfos,
            forceDeviceOnly: true,
          });
          if (!upgraded || upgraded.encryptionMode !== 'device') {
            convertingMsgIdsRef.current.delete(m.id);
            continue;
          }

          await updateDoc(doc(db, 'registries', 'main', 'messages', m.id), {
            encryptionMode: 'device',
            encryptionLabel: 'Using Encryption+',
            ciphertext: upgraded.ciphertext,
            iv: upgraded.iv,
            wrappedKeys: upgraded.wrappedKeys,
            upgradeToPlusPending: false,
            convertedToPlusAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Allow retry later (e.g., if another participant converted simultaneously)
          convertingMsgIdsRef.current.delete(m.id);
        }
      }
    })();
  }, [
    mergedMyMessages,
    messages,
    czPrivateKeyObj,
    devicePrivateKeyObj,
    deviceKeyPair,
    myCz,
    myDeviceId,
    citizenLookup,
    citizen.chatDeviceKeys,
    buildDeviceEntry,
  ]);

  const activeDirectPhotos = activeThread ? directPhotosByThread[activeThread.threadId] || [] : [];

  const localPhotoById = useMemo(() => {
    const map = new Map<string, ReceivedDirectPhoto>();
    for (const p of activeDirectPhotos) {
      map.set(p.id, p);
    }
    return map;
  }, [activeDirectPhotos]);

  // Unified chronologically sorted timeline mixing normal messages (including kind='photo')
  // and any legacy local photos that predate photo message records.
  const timelineEntries = useMemo(() => {
    if (!activeThread) return [];
    const referencedPhotoIds = new Set<string>();
    const entries: Array<
      | { kind: 'message'; key: string; ts: string; message: CivicMessage }
      | { kind: 'legacy_photo'; key: string; ts: string; photo: ReceivedDirectPhoto }
    > = [];

    for (const m of activeThread.messages) {
      const content = getMessageContent(m);
      const pid = m.photoInfo?.photoId || content.photoInfo?.photoId;
      if (pid) referencedPhotoIds.add(pid);
      entries.push({
        kind: 'message',
        key: `msg:${m.id}`,
        ts: m.createdAtIso || '',
        message: m,
      });
    }

    for (const p of activeDirectPhotos) {
      if (referencedPhotoIds.has(p.id)) continue;
      entries.push({
        kind: 'legacy_photo',
        key: `photo:${p.id}`,
        ts: p.receivedAtIso || '',
        photo: p,
      });
    }

    entries.sort((a, b) => {
      const cmp = a.ts.localeCompare(b.ts);
      if (cmp !== 0) return cmp;
      return a.key.localeCompare(b.key);
    });
    return entries;
  }, [activeThread, activeDirectPhotos, getMessageContent]);

  // Scroll to bottom when new message or direct photo arrives
  useEffect(() => {
    if (!activeThread) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.threadId, timelineEntries.length]);

  const copyId = async (value: string, key: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      notify(`Copied ${value}`, 'info');
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      notify('Could not copy to clipboard.', 'error');
    }
  };

  const postMessage = async (opts: {
    kind: 'text' | 'share' | 'photo';
    text?: string;
    sharedItem?: CivicMessageShare;
    photoInfo?: CivicMessagePhoto;
    createdAtIsoOverride?: string;
  }) => {
    if (!activeThread) return false;
    const nowIso = opts.createdAtIsoOverride || new Date().toISOString();
    const tid = activeThread.threadId;
    const isGroup = activeThread.kind === 'group';
    const splitCfg = !isGroup ? splitSettingsMap[tid] : undefined;
    const isSplit = Boolean(!isGroup && splitCfg?.splitEnabled);
    const desiredMode: ChatEncryptionMode = isSplit
      ? splitCfg!.myOutgoingMode
      : isGroup && activeEncMode === 'device'
        ? 'cz'
        : activeEncMode;

    // Requirement 2: Use Plain Text until an encryption key for this mode has been
    // received by at least ONE other device!
    const ackedKeyEntry =
      desiredMode === 'none'
        ? null
        : getActiveKeyringKeyForThread(keyring, tid, desiredMode, {
            requireAcked: true,
            isSplit,
            ownerCzDocId: isSplit ? myCz : undefined,
          });

    let isPlain = desiredMode === 'none';
    let encrypted: (Awaited<ReturnType<typeof encryptMessageEnvelope>> & { encryptionKeyId?: string }) | null = null;

    if (!isPlain && ackedKeyEntry) {
      const rawBytes = keyB64ToRawBytes(ackedKeyEntry.rawKeyB64);
      if (rawBytes) {
        const chatKey = await importChatCodeKey(rawBytes);
        const participantsCount = isGroup && activeGroup ? activeGroup.memberCitizenDocIds.length : 2;
        if (desiredMode === 'cz') {
          // Normal Encryption (CZ): ALSO attach CZ-wrapped key copy so ANY device signed into
          // either player's CZ account can read Player 1's Normal Encryption messages!
          const czWrapped = await encryptMessageEnvelope({
            payload: {
              text: opts.text,
              sharedItem: opts.sharedItem,
              photoInfo: opts.photoInfo,
            },
            senderMode: 'cz',
            recipients: activeParticipantKeyInfos,
          });
          if (czWrapped) {
            encrypted = {
              ...czWrapped,
              encryptionKeyId: ackedKeyEntry.keyId,
            };
          } else {
            encrypted = await encryptPayloadWithChatKey({
              payload: {
                text: opts.text,
                sharedItem: opts.sharedItem,
                photoInfo: opts.photoInfo,
              },
              chatKey,
              mode: 'cz',
              keyId: ackedKeyEntry.keyId,
              participantCount: participantsCount,
              includeWrappedKeys: false,
            });
          }
        } else {
          // Encryption+ (Device): strictly encrypt with the shared key ID — NO wrappedKeys stored in DB!
          encrypted = await encryptPayloadWithChatKey({
            payload: {
              text: opts.text,
              sharedItem: opts.sharedItem,
              photoInfo: opts.photoInfo,
            },
            chatKey,
            mode: 'device',
            keyId: ackedKeyEntry.keyId,
            participantCount: participantsCount,
            includeWrappedKeys: false,
          });
        }
      }
    }

    if (!isPlain && !encrypted) {
      // No acknowledged key yet — send as Plain Text per Rule 2
      isPlain = true;
      notify(
        `Sent as Plain Text — waiting for at least one device to receive the ${
          desiredMode === 'device' ? 'Encryption+' : 'Encryption'
        } key.`,
        'info'
      );
    }

    const commonEncFields = isPlain
      ? {
          text: opts.text,
          sharedItem: opts.sharedItem,
          photoInfo: opts.photoInfo,
          encrypted: false,
          encryptionMode: 'none' as const,
          encryptionLabel: 'Plain Text' as const,
        }
      : {
          encrypted: true,
          encryptionMode: encrypted!.encryptionMode,
          encryptionLabel: encrypted!.encryptionLabel,
          ...(encrypted!.encryptionKeyId ? { encryptionKeyId: encrypted!.encryptionKeyId } : {}),
          ciphertext: encrypted!.ciphertext,
          iv: encrypted!.iv,
          ...(encrypted!.wrappedKeys && Object.keys(encrypted!.wrappedKeys).length > 0
            ? { wrappedKeys: encrypted!.wrappedKeys }
            : {}),
          upgradeToPlusPending: false,
        };

    if (activeThread.kind === 'group' && activeGroup) {
      const members = normalizeCzList(activeGroup.memberCitizenDocIds, 30);
      if (!members.includes(myCz)) {
        notify('You are no longer a member of this group.', 'error');
        return false;
      }
      const payload = sanitizeMessageForFirestore({
        threadId: activeGroup.groupId,
        threadType: 'group',
        groupId: activeGroup.groupId,
        participants: members,
        senderCitizenDocId: myCz,
        senderUsername: citizen.username,
        recipientCitizenDocId: activeGroup.groupId,
        recipientUsername: activeGroup.name,
        kind: opts.kind,
        ...commonEncFields,
        readByRecipient: false,
        readByCitizenDocIds: [myCz],
        createdAtIso: nowIso,
      });
      await upsertDoc('messages', makeMessageDocId(), payload, true);
      const preview = isPlain
        ? `${citizen.username}: ${
            opts.kind === 'photo'
              ? `Photo: ${opts.photoInfo?.fileName || 'image'}`
              : opts.kind === 'share'
                ? `Shared ${opts.sharedItem?.docId || 'item'}`
                : opts.text || 'Message'
          }`.slice(0, 160)
        : `${citizen.username}: ${
            opts.kind === 'photo'
              ? 'Encrypted photo'
              : opts.kind === 'share'
                ? 'Encrypted item share'
                : 'Encrypted message'
          } (${encrypted!.encryptionLabel})`.slice(0, 160);
      void upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        { lastMessageAtIso: nowIso, lastMessagePreview: preview },
        false
      ).catch(() => {});
      return true;
    }

    const peerCz = (activeThread.peerCzDocId || '').trim().toUpperCase();
    const payload = sanitizeMessageForFirestore({
      threadId: activeThread.threadId,
      threadType: 'dm',
      participants: [myCz, peerCz].sort(),
      senderCitizenDocId: myCz,
      senderUsername: citizen.username,
      recipientCitizenDocId: peerCz,
      recipientUsername: activeThread.title,
      kind: opts.kind,
      ...commonEncFields,
      readByRecipient: false,
      readByCitizenDocIds: [myCz],
      createdAtIso: nowIso,
    });
    await upsertDoc('messages', makeMessageDocId(), payload, true);
    return true;
  };

  const handleDraftChange = (val: string) => {
    setDraftText(val);
    if (!activeThread) return;
    const threadId = activeThread.threadId;
    const hasText = val.trim().length > 0;

    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }

    if (!hasText) {
      if (p2pSessionRef.current?.isConnected) {
        p2pSessionRef.current.sendDirectTyping(false);
      }
      if (activeTypingThreadRef.current === threadId) {
        activeTypingThreadRef.current = null;
        void clearTypingSignal(threadId, myCz);
      }
      lastTypingSentAtRef.current = 0;
      return;
    }

    const now = Date.now();
    if (p2pSessionRef.current?.isConnected) {
      p2pSessionRef.current.sendDirectTyping(true);
    } else if (
      activeTypingThreadRef.current !== threadId ||
      now - lastTypingSentAtRef.current >= 3_500
    ) {
      lastTypingSentAtRef.current = now;
      activeTypingThreadRef.current = threadId;
      const participants =
        activeThread.kind === 'group' && activeGroup
          ? normalizeCzList(activeGroup.memberCitizenDocIds, 30)
          : [myCz, (activeThread.peerCzDocId || '').trim().toUpperCase()].sort();
      const recipientId =
        activeThread.kind === 'group' && activeGroup
          ? activeGroup.groupId
          : (activeThread.peerCzDocId || '').trim().toUpperCase();
      void writeTypingSignal({
        threadId,
        participants,
        myCz,
        myName: citizen.username,
        recipientId,
        typing: true,
      }).then((ok) => {
        if (!ok && activeTypingThreadRef.current === threadId) {
          activeTypingThreadRef.current = null;
          lastTypingSentAtRef.current = 0;
        }
      });
    }

    typingStopTimerRef.current = window.setTimeout(() => {
      if (p2pSessionRef.current?.isConnected) {
        p2pSessionRef.current.sendDirectTyping(false);
      }
      if (activeTypingThreadRef.current === threadId) {
        activeTypingThreadRef.current = null;
        void clearTypingSignal(threadId, myCz);
      }
      lastTypingSentAtRef.current = 0;
      typingStopTimerRef.current = null;
    }, 4_500);
  };

  const stopMyTypingNow = () => {
    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
    if (p2pSessionRef.current?.isConnected) {
      p2pSessionRef.current.sendDirectTyping(false);
    }
    if (activeTypingThreadRef.current) {
      const tid = activeTypingThreadRef.current;
      activeTypingThreadRef.current = null;
      void clearTypingSignal(tid, myCz);
    }
    lastTypingSentAtRef.current = 0;
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = draftText.trim();
    if (!trimmed) return;
    if (containsDisallowedMediaPayload(trimmed)) {
      notify('Use the Direct Photo button to share photos (never stored on the server).', 'error');
      return;
    }
    if (trimmed.length > 1500) {
      notify('Keep message text under 1,500 characters.', 'error');
      return;
    }

    // Direct P2P-only message mode: skip server completely & store locally on both devices
    if (activeThread.kind === 'dm' && directMessagesOnly) {
      if (!p2pSessionRef.current?.isConnected || !activeThread.peerCzDocId) {
        notify(`Waiting for ${activeThread.title} for P2P before sending direct messages.`, 'error');
        return;
      }
      const peerCz = activeThread.peerCzDocId.trim().toUpperCase();
      const createdAtIso = new Date().toISOString();
      const directId = `p2pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const ok = p2pSessionRef.current.sendDirectMessage({
        id: directId,
        text: trimmed,
        createdAtIso,
      });
      if (!ok) {
        notify('Direct P2P link dropped — message not sent.', 'error');
        return;
      }
      const localMsg: CivicMessage = {
        id: directId,
        threadId: activeThread.threadId,
        threadType: 'dm',
        participants: [myCz, peerCz].sort(),
        senderCitizenDocId: myCz,
        senderUsername: citizen.username,
        recipientCitizenDocId: peerCz,
        recipientUsername: activeThread.title,
        kind: 'text',
        text: trimmed,
        encrypted: false,
        encryptionMode: 'none',
        encryptionLabel: 'Plain Text',
        readByRecipient: true,
        readByCitizenDocIds: [myCz, peerCz],
        p2pDirect: true,
        createdAtIso,
      };
      setArchiveMessages((prev) => {
        const merged = mergeMessagesWithArchive([localMsg], prev);
        saveLocalMessageArchive(myCz, merged);
        return merged;
      });
      setDraftText('');
      stopMyTypingNow();
      return;
    }

    setSending(true);
    try {
      const ok = await postMessage({ kind: 'text', text: trimmed });
      if (ok) {
        setDraftText('');
        stopMyTypingNow();
      }
    } catch {
      // notify handled by upsertDoc
    } finally {
      setSending(false);
    }
  };

  const handleSendSharedItem = async (item: CivicMessageShare) => {
    if (!activeThread || sending) return;
    const caption = shareCaption.trim();
    if (caption && containsDisallowedMediaPayload(caption)) {
      notify('Captions are text only — use Direct Photo for images.', 'error');
      return;
    }
    setSending(true);
    try {
      const ok = await postMessage({
        kind: 'share',
        text: caption || undefined,
        sharedItem: item,
      });
      if (ok) {
        setShareCaption('');
        setCustomShareDocId('');
        setCustomShareTitle('');
        setCustomShareSubtitle('');
        setShowShareModal(false);
        notify(`Shared ${SHARE_TYPE_META[item.itemType].label} ${item.docId}`, 'success');
      }
    } catch {
      // handled by upsertDoc
    } finally {
      setSending(false);
    }
  };

  const getEffectiveReactions = (m: CivicMessage): Record<string, string> => {
    const base: Record<string, string> =
      m.reactions && typeof m.reactions === 'object' && !Array.isArray(m.reactions)
        ? { ...m.reactions }
        : {};
    if (Object.prototype.hasOwnProperty.call(pendingReactions, m.id)) {
      const pending = pendingReactions[m.id];
      if (pending) base[myCz] = pending;
      else delete base[myCz];
    }
    return base;
  };

  const handleToggleReaction = async (msg: CivicMessage, emoji: string) => {
    setReactionPickerMsgId(null);
    const effective = getEffectiveReactions(msg);
    const current = effective[myCz];
    const nextEmoji = current === emoji ? null : emoji;
    const nextReactions: Record<string, string> = { ...effective };
    if (nextEmoji) nextReactions[myCz] = nextEmoji;
    else delete nextReactions[myCz];

    // Direct P2P or locally archived message
    if (msg.p2pDirect || !messages.some((c) => c.id === msg.id)) {
      setArchiveMessages((prev) => {
        const next = prev.map((m) => (m.id === msg.id ? { ...m, reactions: nextReactions } : m));
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      if (msg.p2pDirect && p2pSessionRef.current?.isConnected) {
        p2pSessionRef.current.sendDirectReaction(msg.id, nextEmoji);
      }
      return;
    }

    // Optimistic UI update immediately
    setPendingReactions((prev) => ({ ...prev, [msg.id]: nextEmoji }));

    const msgRef = doc(db, 'registries', 'main', 'messages', msg.id);
    const hasValidReactionsMap =
      Boolean(msg.reactions) &&
      typeof msg.reactions === 'object' &&
      !Array.isArray(msg.reactions);

    try {
      if (!hasValidReactionsMap) {
        await updateDoc(msgRef, {
          reactions: nextEmoji ? { [myCz]: nextEmoji } : {},
          updatedAt: serverTimestamp(),
        });
      } else {
        // Atomic field-level update using FieldPath so concurrent reactions never collide
        await updateDoc(
          msgRef,
          new FieldPath('reactions', myCz),
          nextEmoji ?? deleteField(),
          'updatedAt',
          serverTimestamp()
        );
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      console.warn('Could not update reaction:', code || err);
      setPendingReactions((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      notify(
        code ? `Could not update reaction (${code}).` : 'Could not update reaction.',
        'error'
      );
    }
  };

  const handleDeleteMessageForEveryone = async (msg: CivicMessage) => {
    if (msg.senderCitizenDocId.trim().toUpperCase() !== myCz) return;
    try {
      if (messages.some((c) => c.id === msg.id)) {
        await removeDoc('messages', msg.id);
      }
      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.id !== msg.id);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      setConfirmDeleteMsgId(null);
      notify('Message deleted for everyone.', 'info');
    } catch {
      // handled by removeDoc
    }
  };

  const handleDeleteMessageForMe = async (msg: CivicMessage, silent = false) => {
    // Always remove from my own local archive immediately
    setArchiveMessages((prev) => {
      const next = prev.filter((m) => m.id !== msg.id);
      saveLocalMessageArchive(myCz, next);
      return next;
    });

    const cloudDoc = messages.find((c) => c.id === msg.id);
    if (!cloudDoc || msg.p2pDirect) {
      if (!silent) {
        setConfirmDeleteMsgId(null);
        notify('Message deleted from this device.', 'info');
      }
      return;
    }

    try {
      const prevDeleted = normalizeCzList(cloudDoc.deletedForCitizenDocIds || [], 30);
      const prevArchived = normalizeCzList(cloudDoc.archivedLocallyByCitizenDocIds || [], 30);
      const nextDeleted = normalizeCzList([...prevDeleted, myCz], 30);
      const msgRef = doc(db, 'registries', 'main', 'messages', cloudDoc.id);

      if (!prevDeleted.includes(myCz)) {
        await updateDoc(msgRef, {
          deletedForCitizenDocIds: nextDeleted,
          updatedAt: serverTimestamp(),
        });
      }

      const covered = new Set([...nextDeleted, ...prevArchived]);
      const participants = normalizeCzList(cloudDoc.participants || [], 30);
      if (participants.length > 0 && participants.every((p) => covered.has(p))) {
        await deleteDoc(msgRef);
        if (!silent) notify('Message deleted from database.', 'info');
      } else if (!silent) {
        notify('Deleted for you. Other person keeps it locally until they open the chat.', 'info');
      }
      if (!silent) setConfirmDeleteMsgId(null);
    } catch {
      if (!silent) notify('Could not delete message right now.', 'error');
    }
  };

  const handleDeleteChatInDatabase = async () => {
    if (!activeThread || deletingChat) return;
    setDeletingChat(true);
    try {
      const threadId = activeThread.threadId;
      const isGroup = activeThread.kind === 'group';
      const cloudInThread = messages.filter((m) => m.threadId === threadId);
      let deletedCount = 0;
      let failedCount = 0;

      for (const msg of cloudInThread) {
        try {
          await deleteDoc(doc(db, 'registries', 'main', 'messages', msg.id));
          deletedCount += 1;
        } catch {
          failedCount += 1;
        }
      }

      if (isGroup && activeGroup) {
        if (isActiveGroupCreator) {
          try {
            await deleteChatThreadKeyDoc(activeGroup.groupId);
            await removeDoc('messageGroups', activeGroup.groupId);
          } catch {
            // handled by removeDoc
          }
        } else if (isActiveGroupAdmin) {
          await upsertDoc(
            'messageGroups',
            activeGroup.groupId,
            { lastMessageAtIso: '', lastMessagePreview: '' },
            false
          ).catch(() => {});
        }
      } else {
        await deleteChatThreadKeyDoc(threadId);
      }

      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== threadId);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(threadId);
      clearThreadEncMode(threadId);
      autoUpgradedThreadsRef.current.delete(threadId);
      stopMyTypingNow();
      setConfirmDeleteChat(false);
      setActiveSelection(null);

      if (failedCount > 0) {
        notify(
          `Deleted ${deletedCount} message${deletedCount === 1 ? '' : 's'} from database (${failedCount} could not be removed).`,
          'error'
        );
      } else if (isGroup && isActiveGroupCreator) {
        notify(`Deleted group "${activeThread.title}" and ${deletedCount} message${deletedCount === 1 ? '' : 's'} from database.`, 'info');
      } else {
        notify(`Deleted chat (${deletedCount} message${deletedCount === 1 ? '' : 's'}) from database.`, 'info');
      }
    } finally {
      setDeletingChat(false);
    }
  };

  const handleDeleteLegacyPhoto = (threadId: string, photo: ReceivedDirectPhoto) => {
    try {
      URL.revokeObjectURL(photo.objectUrl);
    } catch {
      // ignore
    }
    objectUrlsRef.current.delete(photo.objectUrl);
    setDirectPhotosByThread((prev) => ({
      ...prev,
      [threadId]: (prev[threadId] || []).filter((p) => p.id !== photo.id),
    }));
    void deleteLocalDevicePhotoById(photo.id);
    notify('Deleted local photo from this device.', 'info');
  };

  const handleDeleteChat = async () => {
    if (!activeThread || deletingChat) return;
    setDeletingChat(true);
    try {
      const threadId = activeThread.threadId;
      const cloudInThread = messages.filter((m) => m.threadId === threadId);

      // Apply delete-for-me lifecycle to every cloud message in this thread
      for (const msg of cloudInThread) {
        await handleDeleteMessageForMe(msg, true);
      }

      // Remove local archive messages & local P2P photos for this thread
      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== threadId);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(threadId);
      clearThreadEncMode(threadId);
      autoUpgradedThreadsRef.current.delete(threadId);
      stopMyTypingNow();
      setConfirmDeleteChat(false);
      setActiveSelection(null);
      notify(
        activeThread.kind === 'group'
          ? 'Group chat cleared for you.'
          : 'Chat deleted for you. The other person keeps messages locally until they open the chat.',
        'info'
      );
    } finally {
      setDeletingChat(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newGroupName.trim();
    if (!name) {
      notify('Enter a group name.', 'error');
      return;
    }
    const members = normalizeCzList([myCz, ...newGroupSelectedCz], 30);
    if (members.length < 2) {
      notify('Select at least 1 other citizen to create a group chat.', 'error');
      return;
    }
    setCreatingGroup(true);
    try {
      // Rule 3: New group chats start as None (Plain Text) — no default encryption key creation
      const groupId = makeGroupDocId();
      const memberNames: Record<string, string> = {};
      for (const cz of members) {
        const found = citizenLookup.get(cz);
        memberNames[cz] = (cz === myCz ? citizen.username : found?.username || cz).slice(0, 80);
      }
      const nowIso = new Date().toISOString();
      const payload = sanitizeMessageGroupForFirestore({
        groupId,
        name,
        description: newGroupDesc.trim() || undefined,
        creatorCitizenDocId: myCz,
        adminCitizenDocIds: [myCz],
        memberCitizenDocIds: members,
        memberNames,
        lastMessageAtIso: nowIso,
        lastMessagePreview: `Group created by ${citizen.username}`,
        createdAtIso: nowIso,
      });
      await upsertDoc('messageGroups', groupId, payload, true);
      setShowCreateGroup(false);
      setNewGroupName('');
      setNewGroupDesc('');
      setNewGroupSearch('');
      setNewGroupSelectedCz([]);
      setThreadFilter('all');
      setActiveSelection({ kind: 'group', groupId });
      notify(`Created group "${name}"`, 'success');
    } catch {
      // handled by upsertDoc
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleSaveGroupDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !isActiveGroupAdmin || savingGroup) return;
    const name = editGroupName.trim();
    if (!name) {
      notify('Group name cannot be empty.', 'error');
      return;
    }
    setSavingGroup(true);
    try {
      await upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        {
          name: name.slice(0, 80),
          description: editGroupDesc.trim().slice(0, 240),
        },
        false
      );
      notify('Group details updated.', 'success');
    } catch {
      // handled by upsertDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const handleAddGroupMember = async (targetCz: Citizen) => {
    if (!activeGroup || !isActiveGroupAdmin || savingGroup) return;
    const targetId = targetCz.docId.trim().toUpperCase();
    const existingMembers = normalizeCzList(activeGroup.memberCitizenDocIds, 30);
    if (existingMembers.includes(targetId)) return;
    if (existingMembers.length >= 30) {
      notify('Groups support up to 30 members.', 'error');
      return;
    }
    setSavingGroup(true);
    try {
      const nextMembers = normalizeCzList([...existingMembers, targetId], 30);
      const nextNames: Record<string, string> = { ...(activeGroup.memberNames || {}) };
      nextNames[targetId] = targetCz.username.slice(0, 80);
      await upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        { memberCitizenDocIds: nextMembers, memberNames: nextNames },
        false
      );
      // Rule 1: Share the group's existing encryption code with the newly added member
      const grpKeyRec = chatThreadKeyRecords[activeGroup.groupId];
      if (grpKeyRec && grpKeyRec.mode === 'cz') {
        const cached = unwrappedChatKeys[`${activeGroup.groupId}::v${grpKeyRec.keyVersion || 1}::cz`];
        const recipients = await Promise.all(
          nextMembers.map(async (czId) => {
            const c = czId === myCz ? citizen : citizenLookup.get(czId);
            if (!c) return { czDocId: czId };
            let pub = c.chatCzPublicKeyJwk;
            if (!pub && czId !== myCz) {
              pub = (await preProvisionCzPublicKeyForRecipient({ targetCitizen: c, upsertDoc })) || undefined;
            }
            return { czDocId: czId, czPublicKeyJwk: pub };
          })
        );
        const shared = await saveChatThreadKeySetup({
          threadId: activeGroup.groupId,
          threadType: 'group',
          groupId: activeGroup.groupId,
          participants: nextMembers,
          mode: 'cz',
          recipients,
          updatedByCz: myCz,
          existingRecord: grpKeyRec,
          reuseRawKeyBytes: cached?.rawBytes || null,
          rotateKey: !cached,
        });
        if (shared.ok) {
          setChatThreadKeyRecords((prev) => ({ ...prev, [activeGroup.groupId]: shared.record }));
          setUnwrappedChatKeys((prev) => ({
            ...prev,
            [`${activeGroup.groupId}::v${shared.record.keyVersion}::cz`]: shared.unwrapped,
          }));
        }
      }
      setAddMemberSearch('');
      notify(`Added ${targetCz.username} to the group.`, 'success');
    } catch {
      // handled by upsertDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const handleToggleGroupAdmin = async (memberCz: string) => {
    if (!activeGroup || !isActiveGroupAdmin || savingGroup) return;
    const target = memberCz.trim().toUpperCase();
    const currentAdmins = normalizeCzList(activeGroup.adminCitizenDocIds, 30);
    const isAdmin = currentAdmins.includes(target);
    if (isAdmin) {
      if (target === activeGroup.creatorCitizenDocId.trim().toUpperCase()) {
        notify('The group creator stays an admin.', 'error');
        return;
      }
      if (currentAdmins.length <= 1) {
        notify('At least one admin must remain in the group.', 'error');
        return;
      }
    }
    setSavingGroup(true);
    try {
      const nextAdmins = isAdmin
        ? currentAdmins.filter((id) => id !== target)
        : normalizeCzList([...currentAdmins, target], 30);
      await upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        { adminCitizenDocIds: nextAdmins },
        false
      );
      notify(isAdmin ? 'Admin role removed.' : 'Member promoted to admin.', 'success');
    } catch {
      // handled by upsertDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const handleRemoveGroupMember = async (memberCz: string) => {
    if (!activeGroup || !isActiveGroupAdmin || savingGroup) return;
    const target = memberCz.trim().toUpperCase();
    if (target === myCz) return;
    if (target === activeGroup.creatorCitizenDocId.trim().toUpperCase()) {
      notify('Cannot remove the group creator.', 'error');
      return;
    }
    const nextMembers = activeGroup.memberCitizenDocIds
      .map((id) => id.trim().toUpperCase())
      .filter((id) => id !== target);
    const nextAdmins = activeGroup.adminCitizenDocIds
      .map((id) => id.trim().toUpperCase())
      .filter((id) => id !== target);
    if (nextAdmins.length === 0) {
      notify('At least one admin must remain in the group.', 'error');
      return;
    }
    const nextNames: Record<string, string> = { ...(activeGroup.memberNames || {}) };
    delete nextNames[target];
    setSavingGroup(true);
    try {
      await upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        {
          memberCitizenDocIds: nextMembers,
          adminCitizenDocIds: nextAdmins,
          memberNames: nextNames,
        },
        false
      );
      // Rotate group's encryption code when a member is removed so they no longer share the active code
      const grpKeyRec = chatThreadKeyRecords[activeGroup.groupId];
      if (grpKeyRec && grpKeyRec.mode === 'cz') {
        const recipients = nextMembers.map((czId) => {
          const c = czId === myCz ? citizen : citizenLookup.get(czId);
          return { czDocId: czId, czPublicKeyJwk: c?.chatCzPublicKeyJwk };
        });
        const rotated = await saveChatThreadKeySetup({
          threadId: activeGroup.groupId,
          threadType: 'group',
          groupId: activeGroup.groupId,
          participants: nextMembers,
          mode: 'cz',
          recipients,
          updatedByCz: myCz,
          existingRecord: grpKeyRec,
          rotateKey: true,
        });
        if (rotated.ok) {
          setChatThreadKeyRecords((prev) => ({ ...prev, [activeGroup.groupId]: rotated.record }));
          setUnwrappedChatKeys((prev) => ({
            ...prev,
            [`${activeGroup.groupId}::v${rotated.record.keyVersion}::cz`]: rotated.unwrapped,
          }));
        }
      }
      notify('Member removed from group.', 'info');
    } catch {
      // handled by upsertDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeGroup || savingGroup) return;
    const nextMembers = activeGroup.memberCitizenDocIds
      .map((id) => id.trim().toUpperCase())
      .filter((id) => id !== myCz);
    const nextAdmins = activeGroup.adminCitizenDocIds
      .map((id) => id.trim().toUpperCase())
      .filter((id) => id !== myCz);

    if (nextMembers.length === 0) {
      if (isActiveGroupCreator) {
        notify('You are the last member. Delete the group instead.', 'info');
        setConfirmLeaveGroup(false);
        setConfirmDeleteGroup(true);
      } else {
        notify('Cannot leave an empty group.', 'error');
      }
      return;
    }
    if (nextAdmins.length === 0) {
      notify('Promote another member to admin before leaving the group.', 'error');
      setConfirmLeaveGroup(false);
      return;
    }

    const nextNames: Record<string, string> = { ...(activeGroup.memberNames || {}) };
    delete nextNames[myCz];
    setSavingGroup(true);
    try {
      await upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        {
          memberCitizenDocIds: nextMembers,
          adminCitizenDocIds: nextAdmins,
          memberNames: nextNames,
        },
        false
      );
      setShowGroupInfo(false);
      setActiveSelection(null);
      setConfirmLeaveGroup(false);
      notify(`You left "${activeGroup.name}".`, 'info');
    } catch {
      // handled by upsertDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!activeGroup || !isActiveGroupCreator || savingGroup) return;
    setSavingGroup(true);
    try {
      const gid = activeGroup.groupId;
      const gName = activeGroup.name;
      const cloudInGroup = messages.filter((m) => m.threadId === gid);
      for (const msg of cloudInGroup) {
        await deleteDoc(doc(db, 'registries', 'main', 'messages', msg.id)).catch(() => {});
      }
      await deleteChatThreadKeyDoc(gid);
      await removeDoc('messageGroups', gid);
      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== gid);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(gid);
      clearThreadEncMode(gid);
      autoUpgradedThreadsRef.current.delete(gid);
      stopMyTypingNow();
      setShowGroupInfo(false);
      setActiveSelection(null);
      setConfirmDeleteGroup(false);
      notify(`Deleted group "${gName}" and its messages from database.`, 'info');
    } catch {
      // handled by removeDoc
    } finally {
      setSavingGroup(false);
    }
  };

  const shareCandidates = useMemo<ShareCandidate[]>(() => {
    const q = shareSearch.trim().toLowerCase();
    const match = (...parts: (string | undefined)[]) => {
      if (!q) return true;
      return parts.filter(Boolean).join(' ').toLowerCase().includes(q);
    };

    const list: ShareCandidate[] = [];
    if (shareTab === 'legal_doc') {
      for (const d of legalDocs) {
        if (!d.docId) continue;
        const involvesMe =
          d.creatorId.toUpperCase() === myCz ||
          d.requiredSigners.some((s) => s.citizenDocId.toUpperCase() === myCz) ||
          d.linkedDocs.some((l) => (l.ownerCitizenDocId || '').toUpperCase() === myCz);
        if (!involvesMe && !q) continue;
        if (!match(d.docId, d.title, d.status, d.signMode)) continue;
        list.push({
          id: d.id,
          item: {
            itemType: 'legal_doc',
            docId: d.docId,
            title: d.title,
            subtitle: `${d.signMode === 'physical' ? 'Physical Book' : 'E-Sign'} · ${d.status.replace(/_/g, ' ')}`,
            meta:
              d.validityMode === 'date' && d.validityValue
                ? `Valid till ${d.validityValue}`
                : d.validityMode === 'text' && d.validityValue
                  ? d.validityValue
                  : undefined,
          },
        });
      }
    } else if (shareTab === 'bill') {
      for (const b of bills) {
        const involvesMe =
          (b.buyerCitizenDocId || '').toUpperCase() === myCz ||
          (b.sellerCitizenDocId || '').toUpperCase() === myCz;
        if (!involvesMe && !q) continue;
        if (!match(b.docId, b.sellerName, b.buyerUsername, b.txId, b.status)) continue;
        list.push({
          id: b.id,
          item: {
            itemType: 'bill',
            docId: b.docId,
            title: `${b.sellerName || 'Bill'} · ${b.totalEmr.toLocaleString()} EMR`,
            subtitle: `Buyer: ${b.buyerUsername} · ${b.paymentMode}`,
            meta: b.status,
          },
        });
      }
    } else if (shareTab === 'plot') {
      for (const p of plots) {
        const ownerName =
          p.ownerBusinessName ||
          p.ownerGroupLabel ||
          citizenLookup.get((p.citizenDocId || '').toUpperCase())?.username ||
          p.citizenDocId;
        if (!match(p.docId, p.plotCode, p.areaCode, p.citizenDocId, ownerName)) continue;
        list.push({
          id: p.id,
          item: {
            itemType: 'plot',
            docId: p.docId,
            title: p.plotCode ? `Plot ${p.plotCode}` : p.docId,
            subtitle: `Area ${p.areaCode} · Owner: ${ownerName}`,
            meta: `X ${p.minX}..${p.maxX}, Z ${p.minZ}..${p.maxZ}`,
          },
        });
      }
    } else if (shareTab === 'pass') {
      for (const ps of passes) {
        const isMine = (ps.citizenDocId || '').toUpperCase() === myCz;
        if (!isMine && !q) continue;
        const holderName =
          citizenLookup.get((ps.citizenDocId || '').toUpperCase())?.username || ps.citizenDocId;
        if (!match(ps.docId, ps.kind, holderName, ps.tier, ps.status)) continue;
        list.push({
          id: ps.id,
          item: {
            itemType: 'pass',
            docId: ps.docId,
            title: `${ps.kind.toUpperCase()} Pass${ps.tier ? ` · ${ps.tier}` : ''}`,
            subtitle: `Holder: ${holderName}`,
            meta: ps.status,
          },
        });
      }
    } else if (shareTab === 'merchant') {
      for (const m of merchants) {
        if (!match(m.docId, m.businessName, m.businessCategory, m.businessUpiId)) continue;
        list.push({
          id: m.id,
          item: {
            itemType: 'merchant',
            docId: m.docId,
            title: m.businessName || m.docId,
            subtitle: m.businessCategory || 'Registered Business',
            meta: m.businessUpiId ? `UPI: ${m.businessUpiId}` : undefined,
          },
        });
      }
    } else if (shareTab === 'bank_account') {
      for (const bk of bankAccounts) {
        const isMine = (bk.citizenDocId || '').toUpperCase() === myCz;
        if (!isMine && !q) continue;
        if (!match(bk.docId, bk.accountLabel, bk.branchCode, bk.upiIds?.[0])) continue;
        list.push({
          id: bk.id,
          item: {
            itemType: 'bank_account',
            docId: bk.docId,
            title: bk.accountLabel || `${bk.accountType || 'Personal'} Account`,
            subtitle: `Branch ${bk.branchCode || 'Main'}${bk.upiIds?.[0] ? ` · UPI: ${bk.upiIds[0]}` : ''}`,
            meta: bk.accountType || 'Personal',
          },
        });
      }
    } else if (shareTab === 'citizen') {
      for (const cz of citizens) {
        if (!match(cz.docId, cz.username, cz.homeAreaCode)) continue;
        list.push({
          id: cz.id,
          item: {
            itemType: 'citizen',
            docId: cz.docId,
            title: cz.username,
            subtitle: `Home Area ${cz.homeAreaCode}`,
            meta: cz.standing,
          },
        });
      }
    } else if (shareTab === 'transaction') {
      const seen = new Set<string>();
      for (const bk of bankAccounts) {
        if ((bk.citizenDocId || '').toUpperCase() !== myCz) continue;
        for (const tx of bk.transactions || []) {
          if (!tx.txId || seen.has(tx.txId)) continue;
          seen.add(tx.txId);
          if (!match(tx.txId, tx.type, tx.counterparty, tx.note)) continue;
          const isMat = typeof tx.amountIon === 'number' && !tx.amountEmr;
          const amtText = isMat
            ? `${Math.abs(tx.amountIon ?? 0).toFixed(1)} ION`
            : `${Math.abs(tx.amountEmr ?? 0).toLocaleString()} EMR`;
          list.push({
            id: `${bk.id}_${tx.txId}`,
            item: {
              itemType: 'transaction',
              docId: tx.txId,
              title: `${tx.type} · ${amtText}`,
              subtitle: `With: ${tx.counterparty || 'Counterparty'}`,
              meta: tx.note?.slice(0, 80),
            },
          });
        }
      }
    } else if (shareTab === 'map_feature') {
      for (const mf of mapFeatures) {
        if (!match(mf.docId, mf.name, mf.kind, mf.areaCode, mf.districtName)) continue;
        list.push({
          id: mf.id,
          item: {
            itemType: 'map_feature',
            docId: mf.docId,
            title: mf.name,
            subtitle: `${mf.kind}${mf.areaCode ? ` · ${mf.areaCode}` : ''}`,
            meta: `X ${mf.minX}..${mf.maxX}, Z ${mf.minZ}..${mf.maxZ}`,
          },
        });
      }
    }
    return list.slice(0, 40);
  }, [
    shareTab,
    shareSearch,
    myCz,
    legalDocs,
    bills,
    plots,
    passes,
    merchants,
    bankAccounts,
    citizens,
    citizenLookup,
    mapFeatures,
  ]);

  const otherCitizensForDm = useMemo(() => {
    const q = newChatSearch.trim().toLowerCase();
    return citizens.filter((c) => {
      if (c.docId.trim().toUpperCase() === myCz) return false;
      if (!q) return true;
      return (
        c.username.toLowerCase().includes(q) ||
        c.docId.toLowerCase().includes(q) ||
        (c.homeAreaCode || '').toLowerCase().includes(q)
      );
    });
  }, [citizens, myCz, newChatSearch]);

  const otherCitizensForGroup = useMemo(() => {
    const q = newGroupSearch.trim().toLowerCase();
    return citizens.filter((c) => {
      if (c.docId.trim().toUpperCase() === myCz) return false;
      if (!q) return true;
      return (
        c.username.toLowerCase().includes(q) ||
        c.docId.toLowerCase().includes(q) ||
        (c.homeAreaCode || '').toLowerCase().includes(q)
      );
    });
  }, [citizens, myCz, newGroupSearch]);

  const addableGroupCitizens = useMemo(() => {
    if (!activeGroup) return [];
    const existing = new Set(
      activeGroup.memberCitizenDocIds.map((id) => id.trim().toUpperCase())
    );
    const q = addMemberSearch.trim().toLowerCase();
    return citizens.filter((c) => {
      const upper = c.docId.trim().toUpperCase();
      if (existing.has(upper)) return false;
      if (!q) return true;
      return (
        c.username.toLowerCase().includes(q) ||
        c.docId.toLowerCase().includes(q) ||
        (c.homeAreaCode || '').toLowerCase().includes(q)
      );
    });
  }, [activeGroup, citizens, addMemberSearch]);

  const renderThreadPreview = (t: ThreadSummary): string => {
    const msg = t.lastMessage;
    if (!msg) return t.group?.lastMessagePreview || 'No messages yet';
    const senderPrefix =
      t.kind === 'group'
        ? `${
            msg.senderCitizenDocId.trim().toUpperCase() === myCz
              ? 'You'
              : msg.senderUsername || msg.senderCitizenDocId
          }: `
        : '';
    const content = getMessageContent(msg);
    if (content.locked) {
      return `${senderPrefix}${
        msg.kind === 'photo'
          ? msg.encryptionLabel === 'Using Encryption+'
            ? 'Encrypted+ photo'
            : 'Encrypted photo'
          : msg.encryptionLabel === 'Using Encryption+'
            ? 'Encrypted+ message'
            : 'Encrypted message'
      }`;
    }
    if (msg.kind === 'tx_receipt' && content.txInfo) {
      const outgoing = msg.senderCitizenDocId.trim().toUpperCase() === myCz;
      const amtStr =
        content.txInfo.currency === 'MAT'
          ? `${(content.txInfo.amountIon ?? 0).toFixed(1)} ION`
          : `${(content.txInfo.amountEmr ?? 0).toLocaleString()} EMR`;
      return `${senderPrefix}${outgoing ? 'Paid' : 'Received'} ${amtStr}`;
    }
    if (msg.kind === 'photo' && content.photoInfo) {
      return `${senderPrefix}Photo: ${content.photoInfo.fileName || 'image'}`;
    }
    if (msg.kind === 'share' && content.sharedItem) {
      return `${senderPrefix}Shared ${SHARE_TYPE_META[content.sharedItem.itemType]?.label || 'item'}: ${content.sharedItem.docId}`;
    }
    return `${senderPrefix}${content.text || 'Message'}`;
  };

  const renderReadTicks = (m: CivicMessage) => {
    if (m.p2pDirect) return null;
    if (m.threadType === 'group') {
      const readCount = (m.readByCitizenDocIds || []).length;
      return readCount > 1 ? (
        <CheckCheck className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <Check className="w-3.5 h-3.5 shrink-0" />
      );
    }
    return m.readByRecipient ? (
      <CheckCheck className="w-3.5 h-3.5 shrink-0" />
    ) : (
      <Check className="w-3.5 h-3.5 shrink-0" />
    );
  };

  const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥'];

  const renderReactionControls = (m: CivicMessage, isMine: boolean) => {
    const reactions = getEffectiveReactions(m);
    const grouped = new Map<string, string[]>();
    for (const [cz, emoji] of Object.entries(reactions)) {
      if (!emoji) continue;
      const list = grouped.get(emoji) || [];
      list.push(cz.toUpperCase());
      grouped.set(emoji, list);
    }
    const pickerOpen = reactionPickerMsgId === m.id;
    if (grouped.size === 0 && !pickerOpen) return null;

    return (
      <div
        className={`flex flex-wrap items-center gap-1 mt-1 ${
          isMine ? 'justify-end' : 'justify-start'
        }`}
      >
        {Array.from(grouped.entries()).map(([emoji, users]) => {
          const reactedByMe = users.includes(myCz);
          const names = users
            .map((u) => (u === myCz ? 'You' : citizenLookup.get(u)?.username || u))
            .join(', ');
          return (
            <button
              key={emoji}
              type="button"
              onClick={() => void handleToggleReaction(m, emoji)}
              title={names}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] rounded-full border cursor-pointer transition-colors ${
                reactedByMe
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{emoji}</span>
              <span className="font-mono text-[10px]">{users.length}</span>
            </button>
          );
        })}
        {pickerOpen && (
          <div className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-white border border-slate-300 shadow-sm">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => void handleToggleReaction(m, emoji)}
                className={`w-6 h-6 rounded-full flex items-center justify-center text-sm hover:bg-slate-100 cursor-pointer ${
                  reactions[myCz] === emoji ? 'bg-emerald-100' : ''
                }`}
                aria-label={`React with ${emoji}`}
              >
                {emoji}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setReactionPickerMsgId(null)}
              className="w-5 h-5 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Close reactions"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderMessageFooter = (
    m: CivicMessage,
    isMine: boolean,
    encTag: string,
    timeStr: string,
    extraClass = ''
  ) => {
    const isConfirmingDelete = confirmDeleteMsgId === m.id;
    const isCloud = !m.p2pDirect && messages.some((c) => c.id === m.id);
    const canDeleteEveryone = isMine && isCloud;

    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono ${
          isMine ? 'text-emerald-100' : 'text-slate-400'
        } ${extraClass}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isConfirmingDelete ? (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleDeleteMessageForMe(m)}
                className={`underline font-bold cursor-pointer ${
                  isMine ? 'text-white' : 'text-red-700'
                }`}
              >
                For me
              </button>
              {canDeleteEveryone && (
                <button
                  type="button"
                  onClick={() => void handleDeleteMessageForEveryone(m)}
                  className="underline font-bold text-red-200 hover:text-white cursor-pointer"
                >
                  Everyone
                </button>
              )}
              <button
                type="button"
                onClick={() => setConfirmDeleteMsgId(null)}
                className="opacity-80 hover:opacity-100 cursor-pointer"
              >
                Cancel
              </button>
            </span>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  setReactionPickerMsgId((prev) => (prev === m.id ? null : m.id))
                }
                className="opacity-70 hover:opacity-100 cursor-pointer"
                title="React to message"
                aria-label="React to message"
              >
                <SmilePlus className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteMsgId(m.id)}
                className="opacity-70 hover:opacity-100 cursor-pointer"
                title="Delete message"
                aria-label="Delete message"
              >
                <Trash2 className="w-3 h-3" />
              </button>
              {m.p2pDirect ? (
                <span className="inline-flex items-center gap-0.5 truncate">
                  <Zap className="w-2.5 h-2.5 shrink-0" />
                  <span>P2P</span>
                </span>
              ) : m.savedLocallyAfterPeerDelete ? (
                <span className="inline-flex items-center gap-0.5 truncate">
                  <HardDrive className="w-2.5 h-2.5 shrink-0" />
                  <span>Local</span>
                </span>
              ) : (
                !isMine && <span className="truncate">{encTag}</span>
              )}
            </>
          )}
        </div>
        <span className="inline-flex items-center gap-1 shrink-0">
          {isMine && !m.p2pDirect && encTag && <span className="opacity-80">{encTag}</span>}
          <span>{timeStr}</span>
          {isMine && renderReadTicks(m)}
        </span>
      </div>
    );
  };

  const activeTypingUsers = useMemo(() => {
    if (!activeThread) return [] as Array<{ czDocId: string; name: string }>;
    const list: Array<{ czDocId: string; name: string }> = [
      ...(liveSignals.typingByThread[activeThread.threadId] || []).map((u) => ({
        czDocId: u.czDocId,
        name: u.name,
      })),
    ];
    if (
      activeThread.kind === 'dm' &&
      activeThread.peerCzDocId &&
      directTypingByThread[activeThread.threadId]
    ) {
      const peerUpper = activeThread.peerCzDocId.trim().toUpperCase();
      if (!list.some((u) => u.czDocId === peerUpper)) {
        list.push({ czDocId: peerUpper, name: activeThread.title });
      }
    }
    return list;
  }, [activeThread, liveSignals.typingByThread, directTypingByThread]);

  // Keep typing bubbles visible when someone starts typing
  useEffect(() => {
    if (!activeThread || activeTypingUsers.length === 0) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.threadId, activeTypingUsers.length]);

  // Clear optimistic reaction entries once Firestore snapshot matches them
  useEffect(() => {
    setPendingReactions((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        const cloud = messages.find((m) => m.id === id);
        if (!cloud) continue;
        const actual =
          cloud.reactions && typeof cloud.reactions === 'object'
            ? (cloud.reactions[myCz] ?? null)
            : null;
        if (actual === prev[id]) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [messages, myCz]);

  const activePeerWaitingP2p = useMemo(() => {
    if (!activeThread || activeThread.kind !== 'dm') return null;
    return liveSignals.waitingP2pByThread[activeThread.threadId] || null;
  }, [activeThread, liveSignals.waitingP2pByThread]);

  const resolveMemberLabel = (czId: string): string => {
    const upper = czId.trim().toUpperCase();
    return citizenLookup.get(upper)?.username || activeGroup?.memberNames?.[upper] || upper;
  };

  const groupUnreadTotal = threads.reduce(
    (sum, t) => (t.kind === 'group' ? sum + t.unreadCount : sum),
    0
  );
  const dmUnreadTotal = threads.reduce(
    (sum, t) => (t.kind === 'dm' ? sum + t.unreadCount : sum),
    0
  );

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col h-[calc(100vh-11rem)] min-h-[500px] max-h-[820px] max-w-full">
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Pane: Conversation List */}
        <section
          className={`${
            activeThread ? 'hidden md:flex' : 'flex'
          } flex-col w-full md:w-80 lg:w-92 shrink-0 border-r border-slate-200 bg-white min-w-0`}
        >
          <div className="px-3.5 py-3 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Messages</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowEncryptionModal(true)}
                className={`text-[11px] font-semibold truncate flex items-center gap-1 cursor-pointer hover:underline ${
                  activeThread
                    ? activeEncMode === 'device'
                      ? 'text-indigo-700'
                      : activeEncMode === 'none'
                        ? 'text-slate-600'
                        : 'text-emerald-800'
                    : 'text-emerald-800'
                }`}
              >
                {activeThread ? (
                  activeEncMode === 'device' ? (
                    <ShieldCheck className="w-3 h-3 shrink-0" />
                  ) : activeEncMode === 'none' ? (
                    <ShieldOff className="w-3 h-3 shrink-0" />
                  ) : (
                    <Lock className="w-3 h-3 shrink-0" />
                  )
                ) : (
                  <Lock className="w-3 h-3 shrink-0" />
                )}
                <span className="truncate">
                  {activeThread
                    ? activeEncMode === 'device'
                      ? 'This chat · Encryption+'
                      : activeEncMode === 'none'
                        ? 'This chat · Plain Text'
                        : 'This chat · Encrypted'
                    : 'Per-chat · Starts as None'}
                </span>
              </button>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={refreshingMessages}
                onClick={() => {
                  setRefreshingMessages(true);
                  void refreshMessagesNow().finally(() => {
                    window.setTimeout(() => setRefreshingMessages(false), 300);
                  });
                }}
                className="p-1.5 text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer disabled:opacity-60"
                title="Refresh messages now"
                aria-label="Refresh messages"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingMessages ? 'animate-spin text-emerald-700' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowEncryptionModal(true)}
                className="p-1.5 text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
                title="Encryption & Key Transfer"
                aria-label="Encryption and key transfer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap"
                title="Create Group Chat"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Group</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNewChat(true)}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap"
                title="Start Direct Message"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
            </div>
          </div>

          <div className="p-2.5 border-b border-slate-100 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search chats, groups, IDs..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
              />
            </div>
            <div className="grid grid-cols-3 gap-1 bg-slate-100 p-0.5 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All', count: dmUnreadTotal + groupUnreadTotal },
                  { id: 'dm', label: 'Direct', count: dmUnreadTotal },
                  { id: 'group', label: 'Groups', count: groupUnreadTotal },
                ] as { id: ThreadFilter; label: string; count: number }[]
              ).map((tab) => {
                const active = threadFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setThreadFilter(tab.id)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    {tab.count > 0 && (
                      <span className="text-[10px] font-mono font-bold text-emerald-700">
                        ({tab.count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <div className="w-10 h-10 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                  {threadFilter === 'group' ? (
                    <Users className="w-5 h-5" />
                  ) : (
                    <MessageSquare className="w-5 h-5" />
                  )}
                </div>
                <p className="text-xs font-semibold text-slate-700">
                  {threadFilter === 'group' ? 'No group chats yet' : 'No conversations yet'}
                </p>
                <p className="text-[11px] text-slate-500">
                  <strong>Encryption</strong> hides chats from anyone without the key. <strong>Encryption+</strong> hides chats from anyone — even with full database access.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowNewChat(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" />
                    <span>New Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateGroup(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>New Group</span>
                  </button>
                </div>
              </div>
            ) : (
              filteredThreads.map((t) => {
                const selected = activeThread?.key === t.key;
                const initial = (t.title || '?').slice(0, 1).toUpperCase();
                const threadTyping =
                  (liveSignals.typingByThread[t.threadId] || []).length > 0 ||
                  Boolean(directTypingByThread[t.threadId]);
                const peerWaiting =
                  t.kind === 'dm' && Boolean(liveSignals.waitingP2pByThread[t.threadId]);
                const threadMode = getThreadEncMode(t.threadId, t.messages, t.kind === 'group');
                const threadSettingUp = settingUpModeByThread[t.threadId];
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      if (t.kind === 'group' && t.group) {
                        setActiveSelection({ kind: 'group', groupId: t.group.groupId });
                      } else if (t.peerCzDocId) {
                        setActiveSelection({ kind: 'dm', peerCzDocId: t.peerCzDocId });
                      }
                    }}
                    className={`w-full px-3.5 py-3 flex items-start gap-3 text-left transition-colors cursor-pointer ${
                      selected ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0 ${
                        t.kind === 'group' ? 'bg-indigo-700' : 'bg-slate-800'
                      }`}
                    >
                      {t.kind === 'group' ? <Users className="w-4 h-4" /> : initial}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900 truncate">{t.title}</p>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {formatMessageDayOrTime(t.lastTimestampIso)}
                        </span>
                      </div>
                      <p className="text-[10px] font-mono text-slate-400 truncate flex items-center gap-1">
                        <span className="truncate">{t.subtitle}</span>
                        {threadSettingUp ? (
                          <span className="inline-flex items-center gap-0.5 text-amber-700 shrink-0" title="Setting up encryption...">
                            <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                          </span>
                        ) : threadMode === 'device' ? (
                          <span className="inline-flex items-center gap-0.5 text-indigo-700 shrink-0" title="Encryption+ — cannot be read even with full database access">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            <span className="text-[9px] font-sans font-semibold">+</span>
                          </span>
                        ) : threadMode === 'none' ? (
                          <span className="inline-flex items-center gap-0.5 text-slate-500 shrink-0" title="None (Plain Text)">
                            <ShieldOff className="w-2.5 h-2.5" />
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-emerald-700 shrink-0" title="Encryption — cannot be read without the key">
                            <Lock className="w-2.5 h-2.5" />
                          </span>
                        )}
                        {peerWaiting && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-sans font-semibold rounded bg-amber-100 text-amber-900 border border-amber-300 shrink-0">
                            <Radio className="w-2.5 h-2.5" />
                            <span>Waiting for P2P</span>
                          </span>
                        )}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p
                          className={`text-[11px] truncate ${
                            threadTyping ? 'text-emerald-700 font-semibold italic' : 'text-slate-600'
                          }`}
                        >
                          {threadTyping ? 'Typing…' : renderThreadPreview(t)}
                        </p>
                        {t.unreadCount > 0 && (
                          <span className="min-w-4 h-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-mono font-bold flex items-center justify-center shrink-0">
                            {t.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Pane: Active Thread */}
        <section
          className={`${
            activeThread ? 'flex' : 'hidden md:flex'
          } flex-col flex-1 min-w-0 bg-slate-50/60`}
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-2.5">
              <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 text-emerald-700 flex items-center justify-center shadow-xs">
                <ShieldCheck className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">Encrypted Messaging &amp; Direct Photos</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Choose <strong>Encryption</strong> (cannot be read by anyone without the key; works across your CZ ID devices) or <strong>Encryption+</strong> (cannot be read by anyone — even with full database access; keys stay strictly on devices). Share photos directly peer-to-peer with zero server storage.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowNewChat(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl cursor-pointer"
                >
                  <MessageSquarePlus className="w-4 h-4" />
                  <span>New Direct Chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowEncryptionModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Encryption &amp; Keys</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveSelection(null)}
                    className="md:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div
                    className={`w-9 h-9 rounded-full text-white text-sm font-bold flex items-center justify-center shrink-0 ${
                      activeThread.kind === 'group' ? 'bg-indigo-700' : 'bg-emerald-700'
                    }`}
                  >
                    {activeThread.kind === 'group' ? (
                      <Users className="w-4 h-4" />
                    ) : (
                      (activeThread.title || '?').slice(0, 1).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {activeThread.title}
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowEncryptionModal(true)}
                      title={encryptionPreview.detail}
                      className={`text-[10px] font-semibold truncate flex items-center gap-1 cursor-pointer hover:underline ${
                        encryptionPreview.tier === 'device'
                          ? 'text-indigo-700'
                          : encryptionPreview.tier === 'none'
                            ? 'text-slate-600'
                            : 'text-emerald-700'
                      }`}
                    >
                      {encryptionPreview.tier === 'device' ? (
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                      ) : encryptionPreview.tier === 'none' ? (
                        <ShieldOff className="w-3 h-3 shrink-0" />
                      ) : (
                        <Lock className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{encryptionPreview.label}</span>
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeThread.kind === 'group' && activeGroup && (
                    <button
                      type="button"
                      onClick={() => setShowGroupInfo(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Group Info</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowShareModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Share</span>
                  </button>
                  {activeThread.kind === 'dm' && onOpenPay && (
                    <button
                      type="button"
                      onClick={onOpenPay}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Landmark className="w-3.5 h-3.5" />
                      <span>Pay</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteChat((v) => !v)}
                    className={`p-1.5 rounded-lg border cursor-pointer shrink-0 transition-colors ${
                      confirmDeleteChat
                        ? 'bg-red-600 text-white border-red-700'
                        : 'text-slate-500 bg-white border-slate-200 hover:text-red-700 hover:border-red-200 hover:bg-red-50'
                    }`}
                    title={activeThread.kind === 'group' ? 'Clear chat' : 'Delete chat'}
                    aria-label="Delete chat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {confirmDeleteChat && (
                <div className="px-4 py-2 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-red-900">
                  <p className="min-w-0">
                    {activeThread.kind === 'group'
                      ? isActiveGroupCreator || isActiveGroupAdmin
                        ? 'Clear for you only, or permanently delete this group chat from the database?'
                        : 'Clear this group chat for you? Other members keep messages locally until they open the chat.'
                      : 'Delete for you (other person keeps a local copy), or delete the entire chat permanently from the database?'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={deletingChat}
                      onClick={() => void handleDeleteChat()}
                      className="px-2.5 py-1 rounded-md bg-white border border-red-300 text-red-800 font-semibold hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                    >
                      {deletingChat ? 'Deleting…' : 'Delete for me'}
                    </button>
                    {(activeThread.kind === 'dm' || isActiveGroupCreator || isActiveGroupAdmin) && (
                      <button
                        type="button"
                        disabled={deletingChat}
                        onClick={() => void handleDeleteChatInDatabase()}
                        className="px-2.5 py-1 rounded-md bg-red-700 text-white font-semibold hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                      >
                        {deletingChat ? 'Deleting…' : 'Delete in database'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteChat(false)}
                      className="px-2 py-1 rounded-md bg-white border border-slate-200 text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Per-Chat Encryption Mode Toggle Bar (Groups: None / Encryption only; DMs: None / Encryption / Plus) */}
              <div className="px-3 sm:px-4 py-1.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div
                  className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5"
                  role="group"
                  aria-label="Encryption mode"
                >
                  {(
                    activeThread.kind === 'group'
                      ? ([
                          { id: 'none', label: 'None', icon: ShieldOff, activeClass: 'bg-slate-800 text-white' },
                          { id: 'cz', label: 'Encryption', icon: Lock, activeClass: 'bg-emerald-700 text-white' },
                        ] as const)
                      : ([
                          { id: 'none', label: 'None', icon: ShieldOff, activeClass: 'bg-slate-800 text-white' },
                          { id: 'cz', label: 'Encryption', icon: Lock, activeClass: 'bg-emerald-700 text-white' },
                          { id: 'device', label: 'Plus', icon: ShieldCheck, activeClass: 'bg-indigo-700 text-white' },
                        ] as const)
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = activeEncMode === opt.id;
                    const settingThis = activeSettingUpMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={keyBusy || settingThis}
                        onClick={() => void handleSelectEncMode(opt.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-60 ${
                          active ? opt.activeClass : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        {settingThis ? (
                          <RefreshCw className="w-3 h-3 shrink-0 animate-spin" />
                        ) : (
                          <Icon className="w-3 h-3 shrink-0" />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => setShowEncryptionModal(true)}
                  className="text-[10px] font-medium text-slate-600 hover:text-slate-900 truncate cursor-pointer text-left"
                >
                  {activeSettingUpMode === 'device'
                    ? `Setting up Encryption+… using ${activeEncMode === 'cz' ? 'Encryption' : 'None'} until ready`
                    : activeSettingUpMode === 'cz'
                      ? 'Setting up Encryption… using None until ready'
                      : activeEncMode === 'none'
                        ? activeThread.kind === 'group'
                          ? 'Group chat: None (Encryption+ not supported in groups)'
                          : 'This chat: None (plain text)'
                        : activeEncMode === 'cz'
                          ? `Cannot be read without the key${activeChatKeyRecord?.codeFingerprint ? ` · Code ${activeChatKeyRecord.codeFingerprint}` : ''}`
                          : `Cannot be read even with full DB access${activeChatKeyRecord?.codeFingerprint ? ` · Code ${activeChatKeyRecord.codeFingerprint}` : ''}`}
                </button>
              </div>

              {/* Message Timeline */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3">
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowEncryptionModal(true)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-[10px] font-medium rounded-lg border text-center cursor-pointer ${
                      encryptionPreview.tier === 'device'
                        ? 'text-indigo-800 bg-indigo-50 border-indigo-200'
                        : encryptionPreview.tier === 'none'
                          ? 'text-slate-700 bg-slate-100 border-slate-300'
                          : 'text-emerald-800 bg-emerald-50 border-emerald-200'
                    }`}
                  >
                    {encryptionPreview.tier === 'device' ? (
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                    ) : encryptionPreview.tier === 'none' ? (
                      <ShieldOff className="w-3 h-3 shrink-0" />
                    ) : (
                      <Lock className="w-3 h-3 shrink-0" />
                    )}
                    <span>
                      {encryptionPreview.label} · {encryptionPreview.detail}
                    </span>
                  </button>
                </div>

                {timelineEntries.length === 0 ? (
                  <div className="py-12 flex items-center justify-center text-center px-6">
                    <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-3 max-w-xs">
                      No messages in <strong>{activeThread.title}</strong> yet. Send an encrypted message, share a doc ID, or turn on Ready for direct photo transfer below.
                    </p>
                  </div>
                ) : (
                  <>
                    {timelineEntries.map((entry) => {
                      if (entry.kind === 'legacy_photo') {
                        const photo = entry.photo;
                        return (
                          <div
                            key={entry.key}
                            className={`flex ${photo.isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`w-full max-w-[290px] sm:max-w-[320px] rounded-2xl p-2 shadow-xs border space-y-1.5 overflow-hidden ${
                                photo.isMine
                                  ? 'bg-emerald-700 text-white border-emerald-800'
                                  : 'bg-white text-slate-900 border-slate-200'
                              }`}
                            >
                              <img
                                src={photo.objectUrl}
                                alt={photo.fileName}
                                className="block w-full max-h-64 object-cover rounded-xl bg-slate-900/10"
                              />
                              <div className="px-1 flex items-center justify-between gap-2 text-[10px]">
                                <div className="min-w-0">
                                  <p className="font-semibold truncate">{photo.fileName}</p>
                                  <p
                                    className={`font-mono truncate ${
                                      photo.isMine ? 'text-emerald-100' : 'text-slate-500'
                                    }`}
                                  >
                                    {formatFileSize(photo.sizeBytes)} · Stored on device · {formatMessageTime(photo.receivedAtIso)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteLegacyPhoto(activeThread.threadId, photo)}
                                    className={`p-1 rounded-md cursor-pointer ${
                                      photo.isMine
                                        ? 'text-emerald-100 hover:bg-emerald-800'
                                        : 'text-slate-500 hover:text-red-700 hover:bg-red-50'
                                    }`}
                                    title="Delete local photo"
                                    aria-label="Delete local photo"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                  <a
                                    href={photo.objectUrl}
                                    download={photo.fileName}
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold shrink-0 ${
                                      photo.isMine
                                        ? 'bg-emerald-800 text-white hover:bg-emerald-900'
                                        : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                                    }`}
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>Save</span>
                                  </a>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const m = entry.message;
                      const isMine = m.senderCitizenDocId.trim().toUpperCase() === myCz;
                      const timeStr = formatMessageTime(m.createdAtIso);
                      const isGroupMsg = activeThread.kind === 'group';
                      const decoded = getMessageContent(m);
                      const encTag = m.p2pDirect
                        ? 'P2P'
                        : !m.encrypted
                          ? 'Plain'
                          : m.encryptionKeyId
                            ? `Key: ${m.encryptionKeyId}`
                            : m.encryptionLabel === 'Using Encryption+'
                              ? 'Encryption+'
                              : 'Encrypted';

                      // Locked / undecryptable message card (e.g. Device Encryption+ key not yet transferred)
                      if (decoded.locked) {
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div className="max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 bg-slate-100 border border-slate-300 text-slate-700 space-y-1">
                              <p className="text-[11px] font-semibold flex items-center gap-1.5">
                                <KeyRound className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                                <span>
                                  {m.encryptionLabel ||
                                    (m.kind === 'photo' ? 'Encrypted Photo' : 'Encrypted Message')}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-600 break-words">
                                {decoded.lockMessage}
                              </p>
                              <div className="flex items-center justify-between gap-3 pt-0.5 text-[10px]">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setShowEncryptionModal(true)}
                                    className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                                  >
                                    Import / Manage Keys
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMsgId(m.id)}
                                    className="text-slate-500 hover:text-red-700 cursor-pointer"
                                    title="Delete message"
                                    aria-label="Delete message"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                                <span className="font-mono text-slate-400">{timeStr}</span>
                              </div>
                              {confirmDeleteMsgId === m.id && (
                                <div className="flex items-center gap-2 pt-0.5 text-[10px] font-mono">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteMessageForMe(m)}
                                    className="underline font-bold text-red-700 cursor-pointer"
                                  >
                                    For me
                                  </button>
                                  {isMine && !m.p2pDirect && messages.some((c) => c.id === m.id) && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMessageForEveryone(m)}
                                      className="underline font-bold text-red-900 cursor-pointer"
                                    >
                                      Everyone
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMsgId(null)}
                                    className="text-slate-500 hover:text-slate-800 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }

                      // Direct Photo Message Bubble (metadata-only record; image bytes live strictly on device)
                      if (m.kind === 'photo' && decoded.photoInfo) {
                        const info = decoded.photoInfo;
                        const localPhoto = localPhotoById.get(info.photoId);
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`w-full max-w-[290px] sm:max-w-[320px] rounded-2xl p-2 shadow-xs border space-y-1.5 overflow-hidden ${
                                isMine
                                  ? 'bg-emerald-700 text-white border-emerald-800 rounded-br-sm'
                                  : 'bg-white text-slate-900 border-slate-200 rounded-bl-sm'
                              }`}
                            >
                              {isGroupMsg && !isMine && (
                                <p
                                  className={`px-1 text-[11px] font-bold truncate ${getSenderColorClass(
                                    m.senderCitizenDocId
                                  )}`}
                                >
                                  {m.senderUsername || m.senderCitizenDocId}
                                </p>
                              )}
                              {localPhoto ? (
                                <>
                                  <img
                                    src={localPhoto.objectUrl}
                                    alt={info.fileName}
                                    className="block w-full max-h-64 object-cover rounded-xl bg-slate-900/10"
                                  />
                                  <div className="px-1 flex items-center justify-between gap-2 text-[10px]">
                                    <div className="min-w-0">
                                      <p className="font-semibold truncate">{info.fileName}</p>
                                      <p
                                        className={`font-mono truncate ${
                                          isMine ? 'text-emerald-100' : 'text-slate-500'
                                        }`}
                                      >
                                        {formatFileSize(info.sizeBytes)} · Stored on device
                                      </p>
                                    </div>
                                    <a
                                      href={localPhoto.objectUrl}
                                      download={info.fileName}
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold shrink-0 ${
                                        isMine
                                          ? 'bg-emerald-800 text-white hover:bg-emerald-900'
                                          : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                                      }`}
                                    >
                                      <Download className="w-3 h-3" />
                                      <span>Save</span>
                                    </a>
                                  </div>
                                </>
                              ) : (
                                <div
                                  className={`rounded-xl px-3 py-3 border space-y-1.5 ${
                                    isMine
                                      ? 'bg-emerald-800/70 border-emerald-600/70 text-white'
                                      : 'bg-slate-50 border-slate-200 text-slate-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-2">
                                    <div
                                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                        isMine
                                          ? 'bg-emerald-900/80 text-emerald-100'
                                          : 'bg-slate-200 text-slate-600'
                                      }`}
                                    >
                                      <ImageIcon className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold">
                                        Image not found on device
                                      </p>
                                      <p
                                        className={`text-[10px] truncate ${
                                          isMine ? 'text-emerald-100' : 'text-slate-500'
                                        }`}
                                      >
                                        {info.fileName} · {formatFileSize(info.sizeBytes)}
                                      </p>
                                    </div>
                                  </div>
                                  <p
                                    className={`text-[10px] font-mono break-all ${
                                      isMine ? 'text-emerald-100/85' : 'text-slate-500'
                                    }`}
                                  >
                                    ID: {info.photoId}
                                  </p>
                                  <p
                                    className={`text-[10px] leading-snug ${
                                      isMine ? 'text-emerald-100/90' : 'text-slate-500'
                                    }`}
                                  >
                                    Photos stay on your device only. Import Device Data to restore it here.
                                  </p>
                                </div>
                              )}
                              {renderMessageFooter(m, isMine, encTag, timeStr, 'px-1')}
                              {renderReactionControls(m, isMine)}
                            </div>
                          </div>
                        );
                      }

                      // GPay-style Personal-to-Personal Transaction Receipt Bubble
                      if (m.kind === 'tx_receipt' && decoded.txInfo) {
                        const tx = decoded.txInfo;
                        const amtDisplay =
                          tx.currency === 'MAT'
                            ? `${(tx.amountIon ?? 0).toFixed(1)} ION`
                            : `${(tx.amountEmr ?? 0).toLocaleString()} EMR`;
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div className="w-full max-w-[290px] sm:max-w-[310px] rounded-2xl bg-white border border-slate-200 shadow-xs overflow-hidden">
                              <div
                                className={`px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold ${
                                  isMine ? 'bg-emerald-700 text-white' : 'bg-blue-700 text-white'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0 truncate">
                                  {isMine ? (
                                    <ArrowUpRight className="w-4 h-4 shrink-0" />
                                  ) : (
                                    <ArrowDownLeft className="w-4 h-4 shrink-0" />
                                  )}
                                  <span className="truncate">
                                    {isMine
                                      ? `Payment to ${m.recipientUsername}`
                                      : `Payment from ${m.senderUsername}`}
                                  </span>
                                </span>
                                {m.encrypted && (
                                  <Lock className="w-3 h-3 opacity-85 shrink-0" />
                                )}
                              </div>
                              <div className="p-4 space-y-2.5">
                                <div className="flex items-baseline justify-between gap-2">
                                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                                    {amtDisplay}
                                  </p>
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                                    <Check className="w-3 h-3" />
                                    {tx.status}
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-600 break-words">
                                  {tx.methodLabel}
                                  {tx.fromBankDocId && tx.toBankDocId
                                    ? ` · ${tx.fromBankDocId} → ${tx.toBankDocId}`
                                    : ''}
                                </p>
                                {tx.note && (
                                  <p className="text-xs text-slate-800 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 break-words">
                                    {tx.note}
                                  </p>
                                )}
                                {tx.billDocId && (
                                  <p className="text-[11px] font-mono text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 break-all">
                                    Bill: {tx.billDocId}
                                  </p>
                                )}
                                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void copyId(tx.txId, `${m.id}_tx`)}
                                    className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-600 hover:text-slate-900 cursor-pointer truncate"
                                  >
                                    <Copy className="w-3 h-3 shrink-0" />
                                    <span className="truncate">
                                      {copiedKey === `${m.id}_tx` ? 'Copied!' : tx.txId}
                                    </span>
                                  </button>
                                  <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReactionPickerMsgId((prev) => (prev === m.id ? null : m.id))
                                      }
                                      className="hover:text-slate-700 cursor-pointer"
                                      aria-label="React to message"
                                    >
                                      <SmilePlus className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMsgId(m.id)}
                                      className="hover:text-red-700 cursor-pointer"
                                      aria-label="Delete message"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                    <span>{timeStr}</span>
                                  </span>
                                </div>
                                {confirmDeleteMsgId === m.id && (
                                  <div className="pt-1 flex items-center justify-end gap-2 text-[10px] font-mono">
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMessageForMe(m)}
                                      className="underline font-bold text-red-700 cursor-pointer"
                                    >
                                      Delete for me
                                    </button>
                                    {isMine && !m.p2pDirect && messages.some((c) => c.id === m.id) && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteMessageForEveryone(m)}
                                        className="underline font-bold text-red-900 cursor-pointer"
                                      >
                                        Everyone
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMsgId(null)}
                                      className="text-slate-500 hover:text-slate-800 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                )}
                                {renderReactionControls(m, false)}
                              </div>
                            </div>
                          </div>
                        );
                      }

                      // Shared Website Item Card Bubble
                      if (m.kind === 'share' && decoded.sharedItem) {
                        const sh = decoded.sharedItem;
                        const meta = SHARE_TYPE_META[sh.itemType] || SHARE_TYPE_META.other;
                        const Icon = getShareIcon(sh.itemType);
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`w-full max-w-[300px] sm:max-w-[340px] rounded-2xl p-2.5 shadow-xs space-y-2 border ${
                                isMine
                                  ? 'bg-emerald-700 text-white border-emerald-800'
                                  : 'bg-white text-slate-900 border-slate-200'
                              }`}
                            >
                              {isGroupMsg && !isMine && (
                                <p
                                  className={`px-1 text-[11px] font-bold truncate ${getSenderColorClass(
                                    m.senderCitizenDocId
                                  )}`}
                                >
                                  {m.senderUsername || m.senderCitizenDocId}
                                </p>
                              )}
                              <div className="bg-white text-slate-900 rounded-xl p-3 border border-slate-200 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${meta.badgeClass}`}
                                  >
                                    <Icon className="w-3 h-3 shrink-0" />
                                    <span>{meta.label}</span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void copyId(sh.docId, `${m.id}_sh`)}
                                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer shrink-0"
                                  >
                                    <Copy className="w-3 h-3" />
                                    <span>{copiedKey === `${m.id}_sh` ? 'Copied' : 'Copy ID'}</span>
                                  </button>
                                </div>
                                <p className="text-[11px] font-mono font-semibold text-slate-700 break-all">
                                  {sh.docId}
                                </p>
                                <p className="text-xs font-bold text-slate-900 break-words">
                                  {sh.title}
                                </p>
                                {sh.subtitle && (
                                  <p className="text-[11px] text-slate-600 break-words">
                                    {sh.subtitle}
                                  </p>
                                )}
                                {sh.meta && (
                                  <p className="text-[10px] font-mono text-slate-500 break-words">
                                    {sh.meta}
                                  </p>
                                )}
                              </div>
                              {decoded.text && (
                                <p className="px-1 text-xs leading-relaxed whitespace-pre-wrap break-words">
                                  {decoded.text}
                                </p>
                              )}
                              {renderMessageFooter(m, isMine, encTag, timeStr, 'px-1')}
                              {renderReactionControls(m, isMine)}
                            </div>
                          </div>
                        );
                      }

                      // Plain Text Message Bubble
                      return (
                        <div
                          key={m.id}
                          className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2 shadow-xs border ${
                              isMine
                                ? 'bg-emerald-700 text-white border-emerald-800 rounded-br-sm'
                                : 'bg-white text-slate-900 border-slate-200 rounded-bl-sm'
                            }`}
                          >
                            {isGroupMsg && !isMine && (
                              <p
                                className={`text-[11px] font-bold mb-0.5 truncate ${getSenderColorClass(
                                  m.senderCitizenDocId
                                )}`}
                              >
                                {m.senderUsername || m.senderCitizenDocId}
                              </p>
                            )}
                            <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                              {decoded.text}
                            </p>
                            {renderMessageFooter(m, isMine, encTag, timeStr, 'mt-1 gap-3')}
                            {renderReactionControls(m, isMine)}
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}

                {/* Animated Typing Bubbles */}
                {activeTypingUsers.length > 0 && (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm px-3.5 py-2 bg-white border border-slate-200 shadow-xs text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-bounce [animation-delay:0ms]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-bounce [animation-delay:150ms]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-bounce [animation-delay:300ms]" />
                      </span>
                      <span className="font-medium truncate max-w-[220px]">
                        {activeTypingUsers.length === 1
                          ? `${activeTypingUsers[0].name} is typing…`
                          : `${activeTypingUsers.map((u) => u.name).slice(0, 2).join(', ')} ${
                              activeTypingUsers.length > 2
                                ? `+${activeTypingUsers.length - 2} `
                                : ''
                            }typing…`}
                      </span>
                    </div>
                  </div>
                )}

                <div ref={endRef} />
              </div>

              {/* Peer Waiting for P2P Banner (shown automatically when peer has P2P open) */}
              {activeThread.kind === 'dm' && activePeerWaitingP2p && !directReady && (
                <div className="px-3 py-2 bg-amber-50 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] text-amber-900 min-w-0">
                    <Radio className="w-3.5 h-3.5 text-amber-700 animate-pulse shrink-0" />
                    <span className="font-semibold truncate">
                      {activeThread.title} is waiting for P2P connection
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDirectReady(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-amber-700 text-white hover:bg-amber-800 cursor-pointer shrink-0"
                  >
                    <Radio className="w-3 h-3" />
                    <span>Join P2P</span>
                  </button>
                </div>
              )}

              {/* Direct P2P Transfer Status & Direct-Message Toggle Bar (DM chats only — zero server storage) */}
              {activeThread.kind === 'dm' && (
                <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        setDirectReady((v) => {
                          if (v) setDirectMessagesOnly(false);
                          return !v;
                        });
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer shrink-0 transition-colors ${
                        directReady
                          ? directLinkState === 'connected'
                            ? 'bg-emerald-700 text-white border-emerald-800'
                            : 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      <Radio className="w-3 h-3 shrink-0" />
                      <span>
                        {directReady
                          ? directLinkState === 'connected'
                            ? 'P2P Connected'
                            : peerDirectReady
                              ? 'Connecting…'
                              : `Waiting for ${activeThread.title}`
                          : 'Start P2P'}
                      </span>
                    </button>
                    {directReady && (
                      <button
                        type="button"
                        onClick={() => setDirectMessagesOnly((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer shrink-0 transition-colors ${
                          directMessagesOnly
                            ? 'bg-indigo-700 text-white border-indigo-800'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                        title="When enabled, messages and photos go directly over P2P and skip the server completely"
                      >
                        <Zap className="w-3 h-3 shrink-0" />
                        <span>Direct messages {directMessagesOnly ? 'ON' : 'OFF'}</span>
                      </button>
                    )}
                    {directReady && directLinkState !== 'connected' && (directLinkState === 'failed' || peerDirectReady) && (
                      <button
                        type="button"
                        onClick={() => p2pSessionRef.current?.retry()}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg border border-amber-300 bg-white text-amber-900 hover:bg-amber-50 cursor-pointer shrink-0"
                        title="Restart the direct P2P handshake"
                      >
                        <RefreshCw className="w-3 h-3 shrink-0" />
                        <span>Retry</span>
                      </button>
                    )}
                    <p className="text-[10px] text-slate-600 truncate">
                      {directReady
                        ? directMessagesOnly
                          ? directLinkState === 'connected'
                            ? 'Skipping server · messages & photos go P2P only'
                            : `Waiting for ${activeThread.title} for P2P…`
                          : directLinkDetail || 'Waiting for peer…'
                        : activePeerWaitingP2p
                          ? `${activeThread.title} is waiting for P2P`
                          : 'Direct P2P (photos & optional server-free messages)'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {transferProgress && (
                      <span className="text-[10px] font-mono font-semibold text-indigo-700">
                        {transferProgress.direction === 'send' ? 'Sending' : 'Receiving'}{' '}
                        {transferProgress.pct}%
                      </span>
                    )}
                    {activeDirectPhotos.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleClearThreadDirectPhotos(activeThread.threadId)}
                        className="text-[10px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer"
                      >
                        Clear photos ({activeDirectPhotos.length})
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Composer */}
              <form
                onSubmit={(e) => void handleSendText(e)}
                className="p-2.5 sm:p-3 bg-white border-t border-slate-200 flex items-end gap-2"
              >
                {activeThread.kind === 'dm' && (
                  <>
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleDirectPhotoFile(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={directLinkState !== 'connected'}
                      onClick={() => photoInputRef.current?.click()}
                      title={
                        directLinkState === 'connected'
                          ? 'Send photo directly to peer (max 5 MB, never stored on server)'
                          : 'Both users must open this chat and turn on P2P first'
                      }
                      aria-label="Send direct photo"
                      className={`p-2.5 rounded-xl shrink-0 border transition-colors ${
                        directLinkState === 'connected'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-300 hover:bg-emerald-100 cursor-pointer'
                          : 'text-slate-400 bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setShowShareModal(true)}
                  title="Share a doc, bill, plot, pass, business, or ID"
                  aria-label="Share website item"
                  className="p-2.5 text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer shrink-0"
                >
                  <Share2 className="w-4 h-4" />
                </button>
                <textarea
                  rows={1}
                  maxLength={1500}
                  value={draftText}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendText(e);
                    }
                  }}
                  placeholder={
                    activeThread.kind === 'dm' && directMessagesOnly
                      ? directLinkState === 'connected'
                        ? `Direct P2P message to ${activeThread.title} (skips server)…`
                        : `Waiting for ${activeThread.title} for P2P…`
                      : `Message ${activeThread.title} (${encryptionPreview.label})...`
                  }
                  className="flex-1 min-w-0 max-h-28 resize-none px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
                <button
                  type="submit"
                  disabled={
                    sending ||
                    !draftText.trim() ||
                    (activeThread.kind === 'dm' &&
                      directMessagesOnly &&
                      directLinkState !== 'connected')
                  }
                  className="p-2.5 text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-45 cursor-pointer shrink-0"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </section>
      </div>

      {/* Encryption Mode, Multi-Device & Transfer Modal */}
      {showEncryptionModal && (() => {
        const tid = activeThread?.threadId || '';
        const isGroup = activeThread?.kind === 'group';
        const splitCfg = !isGroup && tid ? splitSettingsMap[tid] : undefined;
        const activeDeviceKey = tid
          ? getActiveKeyringKeyForThread(keyring, tid, 'device', {
              isSplit: Boolean(splitCfg?.splitEnabled),
              ownerCzDocId: splitCfg?.splitEnabled ? myCz : undefined,
            })
          : null;
        const canUseEncryptionPlus = Boolean(
          !isGroup &&
            (peerChatOpen ||
              directLinkState === 'connected' ||
              Boolean(activeDeviceKey))
        );
        return (
          <ChatEncryptionModal
            citizenDocId={myCz}
            citizenUsername={citizen.username}
            activeMode={splitCfg?.splitEnabled ? splitCfg.myOutgoingMode : activeEncMode}
            isGroup={isGroup}
            settingUpMode={activeSettingUpMode}
            canUseEncryptionPlus={canUseEncryptionPlus}
            peerChatOpen={peerChatOpen}
            p2pConnected={directLinkState === 'connected'}
            p2pOnlyKeys={p2pOnlyKeys}
            splitEnabled={Boolean(splitCfg?.splitEnabled)}
            activeThreadId={tid}
            keyring={keyring}
            autoBackupConfig={autoBackupConfig}
            chatCodeFingerprint={activeChatKeyRecord?.codeFingerprint || ''}
            chatCodeVersion={activeChatKeyRecord?.keyVersion || 0}
            chatCodeValue={activeUnwrappedChatKey ? formatChatCodeForDisplay(activeUnwrappedChatKey.rawBytes) : ''}
            currentDeviceId={myDeviceId}
            registeredDevices={registeredDevices}
            czKeyReady={Boolean(czKeyPair)}
            czFingerprint={czKeyPair?.fingerprint || ''}
            deviceKeyPair={deviceKeyPair}
            devicePrivateKey={devicePrivateKeyObj}
            allMessages={mergedMyMessages}
            archiveCount={archiveMessages.length}
            localPhotoCount={localPhotoCount}
            busy={keyBusy}
            onClose={() => setShowEncryptionModal(false)}
            onSelectMode={handleSelectEncMode}
            onToggleP2pOnlyKeys={handleToggleP2pOnlyKeys}
            onToggleSplitEncryption={handleToggleSplitEncryption}
            onSendKeyViaP2p={handleSendKeyViaP2p}
            onRedoEncryptionPlus={handleRedoEncryptionPlus}
            onRemoveEncryptionPlus={handleRemoveEncryptionPlus}
            onConvertAllPlusToCz={handleConvertAllPlusToCz}
            onUpdateAutoBackupConfig={handleUpdateAutoBackupConfig}
            onGenerateDeviceKey={handleGenerateDeviceKey}
            onRenameDevice={handleRenameDevice}
            onRemoveDevice={handleRemoveDevice}
            onImportBundle={handleImportBundle}
            onRestoreCloudBackup={handleRestoreCloudBackup}
            onClearArchive={handleClearArchive}
            onDeleteAllData={handleDeleteAllLocalData}
            notify={notify}
          />
        );
      })()}

      {/* New Direct Chat Modal */}
      {showNewChat && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setShowNewChat(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[80vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Start Private Chat</h3>
                <p className="text-[11px] text-slate-500">
                  Starts as None (Plain Text) · Set up Encryption or Encryption+ inside the chat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewChat(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-100">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={newChatSearch}
                  onChange={(e) => setNewChatSearch(e.target.value)}
                  placeholder="Search citizen username or CZ ID..."
                  className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {otherCitizensForDm.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No matching citizens found.
                </p>
              ) : (
                otherCitizensForDm.map((c) => {
                  const hasDev = Boolean(c.chatDevicePublicKeyJwk);
                  const hasCz = Boolean(c.chatCzPublicKeyJwk);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setActiveSelection({ kind: 'dm', peerCzDocId: c.docId.trim().toUpperCase() });
                        setShowNewChat(false);
                        setNewChatSearch('');
                      }}
                      className="w-full px-4 py-3 flex items-center gap-3 hover:bg-slate-50 text-left cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-full bg-slate-800 text-white text-xs font-bold flex items-center justify-center shrink-0">
                        {c.username.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{c.username}</span>
                          {hasDev && activeEncMode === 'device' ? (
                            <span className="text-[9px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-1.5 py-0.5 shrink-0">
                              Encryption+
                            </span>
                          ) : hasCz ? (
                            <span className="text-[9px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0">
                              Encrypted
                            </span>
                          ) : null}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {c.docId} · Area {c.homeAreaCode}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create Group Chat Modal */}
      {showCreateGroup && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setShowCreateGroup(false)}
        >
          <form
            onSubmit={(e) => void handleCreateGroup(e)}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>Create Group Chat</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Up to 30 members · Starts as None · Encryption+ not supported in groups
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Group Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. City Builders Guild, Market Owners..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="What is this group for?"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700">
                  Add Members ({newGroupSelectedCz.length}/29 selected)
                </label>
                {newGroupSelectedCz.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNewGroupSelectedCz([])}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={newGroupSearch}
                  onChange={(e) => setNewGroupSearch(e.target.value)}
                  placeholder="Search citizens to add..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {otherCitizensForGroup.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No matching citizens found.
                </p>
              ) : (
                otherCitizensForGroup.map((c) => {
                  const upper = c.docId.trim().toUpperCase();
                  const checked = newGroupSelectedCz.includes(upper);
                  return (
                    <label
                      key={c.id}
                      className="px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setNewGroupSelectedCz((prev) => {
                            if (prev.includes(upper)) return prev.filter((id) => id !== upper);
                            if (prev.length >= 29) {
                              notify('Groups support up to 30 members including you.', 'error');
                              return prev;
                            }
                            return [...prev, upper];
                          });
                        }}
                        className="w-4 h-4 accent-indigo-700 rounded cursor-pointer shrink-0"
                      />
                      <div className="w-8 h-8 rounded-full bg-slate-800 text-white text-xs font-bold flex items-center justify-center shrink-0">
                        {c.username.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">{c.username}</p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {c.docId} · Area {c.homeAreaCode}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingGroup || !newGroupName.trim() || newGroupSelectedCz.length < 1}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{creatingGroup ? 'Creating...' : 'Create Group'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Info & Member Management Modal */}
      {showGroupInfo && activeGroup && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setShowGroupInfo(false)}
        >
          <div
            className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[86vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">{activeGroup.name}</h3>
                <p className="text-[10px] font-mono text-slate-500 truncate">
                  {activeGroup.groupId} · {activeGroup.memberCitizenDocIds.length}/30 members
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGroupInfo(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <p className="flex items-start gap-2 text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                <Lock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  This group is private and encrypted ({encryptionPreview.label}). Only current members can read messages or send updates.
                </span>
              </p>

              {isActiveGroupAdmin ? (
                <form
                  onSubmit={(e) => void handleSaveGroupDetails(e)}
                  className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-3"
                >
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Group Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={editGroupName}
                      onChange={(e) => setEditGroupName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Description
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={editGroupDesc}
                      onChange={(e) => setEditGroupDesc(e.target.value)}
                      placeholder="Optional group description..."
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingGroup || !editGroupName.trim()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      Save Details
                    </button>
                  </div>
                </form>
              ) : (
                activeGroup.description && (
                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3 break-words">
                    {activeGroup.description}
                  </p>
                )
              )}

              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-900">
                  Members ({activeGroup.memberCitizenDocIds.length})
                </h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                  {activeGroup.memberCitizenDocIds.map((czId) => {
                    const upper = czId.trim().toUpperCase();
                    const label = resolveMemberLabel(upper);
                    const isMemberCreator =
                      upper === activeGroup.creatorCitizenDocId.trim().toUpperCase();
                    const isMemberAdmin = activeGroup.adminCitizenDocIds
                      .map((id) => id.trim().toUpperCase())
                      .includes(upper);
                    const isMe = upper === myCz;
                    return (
                      <div
                        key={upper}
                        className="px-3 py-2.5 flex items-center justify-between gap-2 bg-white"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                            <span className="truncate">
                              {label}
                              {isMe ? ' (You)' : ''}
                            </span>
                            {isMemberCreator && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-semibold rounded bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                                <Crown className="w-2.5 h-2.5" />
                                Creator
                              </span>
                            )}
                            {!isMemberCreator && isMemberAdmin && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
                                <Shield className="w-2.5 h-2.5" />
                                Admin
                              </span>
                            )}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 truncate">{upper}</p>
                        </div>
                        {isActiveGroupAdmin && !isMe && !isMemberCreator && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={savingGroup}
                              onClick={() => void handleToggleGroupAdmin(upper)}
                              className="px-2 py-1 text-[10px] font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md cursor-pointer"
                            >
                              {isMemberAdmin ? 'Remove Admin' : 'Make Admin'}
                            </button>
                            <button
                              type="button"
                              disabled={savingGroup}
                              onClick={() => void handleRemoveGroupMember(upper)}
                              className="p-1 text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                              title="Remove from group"
                              aria-label={`Remove ${label}`}
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {isActiveGroupAdmin && activeGroup.memberCitizenDocIds.length < 30 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-indigo-700" />
                    <span>Add Member</span>
                  </h4>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={addMemberSearch}
                      onChange={(e) => setAddMemberSearch(e.target.value)}
                      placeholder="Search citizen username or CZ ID..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    />
                  </div>
                  {addableGroupCitizens.slice(0, 6).map((c) => (
                    <div
                      key={c.id}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {c.username}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">{c.docId}</p>
                      </div>
                      <button
                        type="button"
                        disabled={savingGroup}
                        onClick={() => void handleAddGroupMember(c)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md cursor-pointer shrink-0"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                  {addableGroupCitizens.length === 0 && (
                    <p className="text-[11px] text-slate-500">
                      No additional citizens match your search.
                    </p>
                  )}
                </div>
              )}

              <div className="pt-2 border-t border-slate-200 space-y-2">
                {!confirmLeaveGroup ? (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmLeaveGroup(true);
                      setConfirmDeleteGroup(false);
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Leave Group</span>
                  </button>
                ) : (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl space-y-2">
                    <p className="text-xs font-semibold text-red-900">
                      Leave &ldquo;{activeGroup.name}&rdquo;? You will lose access to messages in this group.
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmLeaveGroup(false)}
                        className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={savingGroup}
                        onClick={() => void handleLeaveGroup()}
                        className="px-3 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        Confirm Leave
                      </button>
                    </div>
                  </div>
                )}

                {isActiveGroupCreator &&
                  (!confirmDeleteGroup ? (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteGroup(true);
                        setConfirmLeaveGroup(false);
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-red-50 hover:text-red-700 border border-slate-200 rounded-xl cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Group (Creator Only)</span>
                    </button>
                  ) : (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-xl space-y-2">
                      <p className="text-xs font-semibold text-red-900">
                        Permanently delete &ldquo;{activeGroup.name}&rdquo; for all members?
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGroup(false)}
                          className="px-3 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={savingGroup}
                          onClick={() => void handleDeleteGroup()}
                          className="px-3 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Delete Group
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Share Website Item Modal */}
      {showShareModal && activeThread && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setShowShareModal(false)}
        >
          <div
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Share Website Item in {activeThread.title}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Docs, bills, plots, passes, businesses, bank IDs, transactions &amp; places (encrypted — for photos use Direct Photo)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
                aria-label="Close share picker"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-3 pt-2.5 pb-2 border-b border-slate-100 flex gap-1.5 overflow-x-auto">
              {SHARE_TABS.map((t) => {
                const Icon = t.icon;
                const active = shareTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setShareTab(t.id);
                      setShareSearch('');
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg whitespace-nowrap cursor-pointer shrink-0 border ${
                      active
                        ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-3 border-b border-slate-100 space-y-2">
              <input
                type="text"
                maxLength={250}
                value={shareCaption}
                onChange={(e) => setShareCaption(e.target.value)}
                placeholder="Optional note/caption to send with the shared item..."
                className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
              {shareTab !== 'other' && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={shareSearch}
                    onChange={(e) => setShareSearch(e.target.value)}
                    placeholder={`Search ${SHARE_TABS.find((t) => t.id === shareTab)?.label || 'items'} by ID, name, or keyword...`}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                  />
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {shareTab === 'other' ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!customShareDocId.trim() || !customShareTitle.trim()) return;
                    void handleSendSharedItem({
                      itemType: 'other',
                      docId: customShareDocId.trim(),
                      title: customShareTitle.trim(),
                      subtitle: customShareSubtitle.trim() || undefined,
                    });
                  }}
                  className="space-y-3 max-w-md"
                >
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Website Doc / Reference ID *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={64}
                      value={customShareDocId}
                      onChange={(e) => setCustomShareDocId(e.target.value)}
                      placeholder="e.g. LG-ESN-0123, TX-MC01-9988, GO-MAIN-01"
                      className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Title *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={140}
                      value={customShareTitle}
                      onChange={(e) => setCustomShareTitle(e.target.value)}
                      placeholder="e.g. Shop Permit Agreement"
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Details (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={180}
                      value={customShareSubtitle}
                      onChange={(e) => setCustomShareSubtitle(e.target.value)}
                      placeholder="Short context or location..."
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sending || !customShareDocId.trim() || !customShareTitle.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Share Encrypted Reference</span>
                  </button>
                </form>
              ) : shareCandidates.length === 0 ? (
                <div className="p-8 text-center space-y-1.5">
                  <Building2 className="w-6 h-6 mx-auto text-slate-300" />
                  <p className="text-xs font-medium text-slate-600">No matching items found.</p>
                  <p className="text-[11px] text-slate-400">
                    Try searching by full Doc ID or switch to &ldquo;Custom ID&rdquo;.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {shareCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSendSharedItem(cand.item)}
                      className="text-left bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 rounded-xl p-3 space-y-1 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono font-semibold text-slate-500 break-all">
                          {cand.item.docId}
                        </span>
                        <span className="text-[10px] font-semibold text-emerald-700 shrink-0">
                          Share →
                        </span>
                      </div>
                      <p className="text-xs font-bold text-slate-900 break-words">
                        {cand.item.title}
                      </p>
                      {cand.item.subtitle && (
                        <p className="text-[11px] text-slate-600 break-words">
                          {cand.item.subtitle}
                        </p>
                      )}
                      {cand.item.meta && (
                        <p className="text-[10px] font-mono text-slate-400 break-words">
                          {cand.item.meta}
                        </p>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
