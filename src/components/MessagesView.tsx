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
  Landmark,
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
  Citizen,
  CivicMessage,
  CivicMessageGroup,
  CivicMessagePhoto,
  CivicMessageShare,
  CivicMessageShareType,
} from '../types/civic';
import {
  clearLocalMessageArchive,
  EncryptionCleanupResult,
  hasCitizenEncryptionFields,
  hasLocalEncryptionKeys,
  isEncryptionCleanupDone,
  loadLocalMessageArchive,
  mergeMessagesWithArchive,
  runEncryptionRemovalAndMigration,
  saveLocalMessageArchive,
} from '../lib/encryptionCleanup';
import {
  clearLocalDevicePhotosForCitizen,
  deleteLocalDevicePhotoById,
  deleteLocalDevicePhotosForThread,
  loadLocalDevicePhotosForCitizen,
  saveLocalDevicePhoto,
} from '../lib/devicePhotoStore';
import {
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

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥'];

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

  // Local archive & direct photos
  const [archiveMessages, setArchiveMessages] = useState<CivicMessage[]>(() =>
    loadLocalMessageArchive(citizen.docId)
  );
  const [showDataModal, setShowDataModal] = useState(false);
  const [clearingData, setClearingData] = useState(false);

  // One-time encryption removal & plain-text migration state
  const [cleanupRunning, setCleanupRunning] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<EncryptionCleanupResult | null>(null);
  const cleanupStartedForRef = useRef<string | null>(null);

  // Direct P2P transfer & live signals state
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

  // Modals
  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupSearch, setNewGroupSearch] = useState('');
  const [newGroupSelectedCz, setNewGroupSelectedCz] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [addMemberSearch, setAddMemberSearch] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [confirmLeaveGroup, setConfirmLeaveGroup] = useState(false);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [confirmDeleteMsgId, setConfirmDeleteMsgId] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareTab, setShareTab] = useState<CivicMessageShareType>('legal_doc');
  const [shareSearch, setShareSearch] = useState('');
  const [shareCaption, setShareCaption] = useState('');
  const [customShareDocId, setCustomShareDocId] = useState('');
  const [customShareTitle, setCustomShareTitle] = useState('');
  const [customShareSubtitle, setCustomShareSubtitle] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
  const endRef = useRef<HTMLDivElement | null>(null);
  const markedReadIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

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
    objectUrlsRef.current.forEach((old) => {
      try {
        URL.revokeObjectURL(old);
      } catch {
        // ignore
      }
    });
    objectUrlsRef.current = nextUrls;
    setDirectPhotosByThread(grouped);
  }, []);

  const handleClearThreadDirectPhotos = useCallback(
    (threadId: string) => {
      setDirectPhotosByThread((prev) => {
        const list = prev[threadId] || [];
        list.forEach((p) => {
          try {
            URL.revokeObjectURL(p.objectUrl);
          } catch {
            // ignore
          }
          objectUrlsRef.current.delete(p.objectUrl);
        });
        const next = { ...prev };
        delete next[threadId];
        return next;
      });
      void deleteLocalDevicePhotosForThread(myCz, threadId);
    },
    [myCz]
  );

  // Reload per-citizen local state when signed-in citizen changes
  useEffect(() => {
    setActiveSelection(null);
    setDirectReady(false);
    setDirectMessagesOnly(false);
    setShowGroupInfo(false);
    setShowCreateGroup(false);
    setShowShareModal(false);
    setShowDataModal(false);
    setReactionPickerMsgId(null);
    setConfirmDeleteChat(false);
    setCleanupResult(null);
    cleanupStartedForRef.current = null;
    setArchiveMessages(loadLocalMessageArchive(myCz));
    void loadLocalPhotosFresh(myCz);
  }, [myCz, loadLocalPhotosFresh]);

  // Run one-time automatic conversion of encrypted messages -> plain text and delete all encryption keys from DB + localStorage
  const runCleanup = useCallback(
    async (force = false) => {
      if (!myCz || cleanupRunning) return;
      if (
        !force &&
        isEncryptionCleanupDone(myCz) &&
        !hasLocalEncryptionKeys(myCz) &&
        !hasCitizenEncryptionFields(citizen)
      ) {
        return;
      }
      setCleanupRunning(true);
      try {
        const res = await runEncryptionRemovalAndMigration({
          citizen,
          knownMessages: messagesRef.current,
        });
        setCleanupResult(res);
        setArchiveMessages(loadLocalMessageArchive(myCz));
        await refreshMessagesNow();
        if (
          res.convertedCloudCount > 0 ||
          res.convertedArchiveCount > 0 ||
          res.deletedDbDocs > 0 ||
          res.clearedLocalKeys > 0
        ) {
          notifyRef.current(
            `Encryption removed: converted ${res.convertedCloudCount + res.convertedArchiveCount} message(s) to plain text, deleted ${res.deletedDbDocs} database key doc(s), and cleared ${res.clearedLocalKeys} local key(s).`,
            res.hadWriteError ? 'error' : 'success'
          );
        }
      } catch {
        notifyRef.current('Could not finish encryption cleanup. Tap Retry to try again.', 'error');
      } finally {
        setCleanupRunning(false);
      }
    },
    [citizen, myCz, cleanupRunning, refreshMessagesNow]
  );

  useEffect(() => {
    if (!myCz || cleanupStartedForRef.current === myCz) return;
    const needsRun =
      !isEncryptionCleanupDone(myCz) ||
      hasLocalEncryptionKeys(myCz) ||
      hasCitizenEncryptionFields(citizen);
    if (!needsRun) return;
    cleanupStartedForRef.current = myCz;
    void runCleanup(false);
  }, [myCz, citizen, runCleanup]);

  const citizenLookup = useMemo(() => {
    const map = new Map<string, Citizen>();
    citizens.forEach((c) => {
      map.set(c.docId.trim().toUpperCase(), c);
    });
    return map;
  }, [citizens]);

  const myGroups = useMemo(() => {
    return messageGroups.filter((g) =>
      (g.memberCitizenDocIds || []).map((id) => (id || '').trim().toUpperCase()).includes(myCz)
    );
  }, [messageGroups, myCz]);

  const myGroupMap = useMemo(() => {
    const map = new Map<string, CivicMessageGroup>();
    myGroups.forEach((g) => map.set(g.groupId, g));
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

  // Subscribe once to ephemeral live signals (typing bubbles + peers waiting for P2P)
  useEffect(() => {
    if (!myCz) return;
    return subscribeLiveChatSignals(myCz, (snap) => {
      setLiveSignals(snap);
    });
  }, [myCz]);

  const threads = useMemo<ThreadSummary[]>(() => {
    const dmMap = new Map<string, { peerCz: string; msgs: CivicMessage[] }>();
    const groupMsgsMap = new Map<string, CivicMessage[]>();

    for (const m of mergedMyMessages) {
      if (m.threadType === 'group' && m.groupId) {
        if (!myGroupMap.has(m.groupId)) continue;
        const arr = groupMsgsMap.get(m.groupId) || [];
        arr.push(m);
        groupMsgsMap.set(m.groupId, arr);
        continue;
      }

      const sender = (m.senderCitizenDocId || '').trim().toUpperCase();
      const recipient = (m.recipientCitizenDocId || '').trim().toUpperCase();
      const peerCz = sender === myCz ? recipient : sender;
      if (!peerCz || peerCz === myCz) continue;
      const existing = dmMap.get(peerCz) || { peerCz, msgs: [] };
      existing.msgs.push(m);
      dmMap.set(peerCz, existing);
    }

    const result: ThreadSummary[] = [];

    dmMap.forEach(({ peerCz, msgs }) => {
      const sorted = sortMessagesAsc(msgs);
      const lastMessage = sorted[sorted.length - 1] || null;
      const found = citizenLookup.get(peerCz);
      const lastFromPeer = lastMessage && lastMessage.senderCitizenDocId.toUpperCase() === peerCz;
      const fallbackName = lastFromPeer
        ? lastMessage.senderUsername
        : lastMessage?.recipientUsername || peerCz;
      const unreadCount = sorted.filter((m) => isMessageUnreadForCitizen(m, myCz)).length;
      result.push({
        key: `dm:${peerCz}`,
        kind: 'dm',
        threadId: makeMessageThreadId(myCz, peerCz),
        title: found?.username || fallbackName,
        subtitle: found ? `${peerCz} · Area ${found.homeAreaCode}` : peerCz,
        peerCzDocId: peerCz,
        lastMessage,
        lastTimestampIso: lastMessage?.createdAtIso || '',
        unreadCount,
        messages: sorted,
      });
    });

    myGroups.forEach((group) => {
      const sorted = sortMessagesAsc(groupMsgsMap.get(group.groupId) || []);
      const lastMessage = sorted[sorted.length - 1] || null;
      const unreadCount = sorted.filter((m) => isMessageUnreadForCitizen(m, myCz)).length;
      const count = group.memberCitizenDocIds.length;
      result.push({
        key: `group:${group.groupId}`,
        kind: 'group',
        threadId: group.groupId,
        title: group.name,
        subtitle: `${count} member${count === 1 ? '' : 's'} · ${group.groupId}`,
        group,
        lastMessage,
        lastTimestampIso:
          lastMessage?.createdAtIso || group.lastMessageAtIso || group.createdAtIso || '',
        unreadCount,
        messages: sorted,
      });
    });

    result.sort((a, b) => b.lastTimestampIso.localeCompare(a.lastTimestampIso));
    return result;
  }, [mergedMyMessages, myCz, myGroups, myGroupMap, citizenLookup]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return threads.filter((t) => {
      if (threadFilter !== 'all' && t.kind !== threadFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        t.threadId.toLowerCase().includes(q)
      );
    });
  }, [threads, threadSearch, threadFilter]);

  const activeThread = useMemo<ThreadSummary | null>(() => {
    if (!activeSelection) return null;
    const key =
      activeSelection.kind === 'group'
        ? `group:${activeSelection.groupId}`
        : `dm:${activeSelection.peerCzDocId.trim().toUpperCase()}`;
    const existing = threads.find((t) => t.key === key);
    if (existing) return existing;

    if (activeSelection.kind === 'group') return null;

    const peerCz = activeSelection.peerCzDocId.trim().toUpperCase();
    const found = citizenLookup.get(peerCz);
    return {
      key: `dm:${peerCz}`,
      kind: 'dm',
      threadId: makeMessageThreadId(citizen.docId, peerCz),
      title: found?.username || peerCz,
      subtitle: found ? `${peerCz} · Area ${found.homeAreaCode}` : peerCz,
      peerCzDocId: peerCz,
      lastMessage: null,
      lastTimestampIso: '',
      unreadCount: 0,
      messages: [],
    };
  }, [activeSelection, citizen.docId, threads, citizenLookup]);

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

  // Stop active P2P session when switching threads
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

  // Cooperative "Delete for me": save local copy when peer deletes, then delete cloud doc once covered
  useEffect(() => {
    if (!activeThread) return;
    const candidates = messages.filter((m) => {
      if (m.threadId !== activeThread.threadId) return false;
      const deletedFor = (m.deletedForCitizenDocIds || []).map((x) => (x || '').trim().toUpperCase());
      if (deletedFor.length === 0 || deletedFor.includes(myCz)) return false;
      const archivedBy = (m.archivedLocallyByCitizenDocIds || []).map((x) =>
        (x || '').trim().toUpperCase()
      );
      const participants = (m.participants || []).map((x) => (x || '').trim().toUpperCase());
      const needsArchiveAck = !archivedBy.includes(myCz);
      const allCoveredNow =
        participants.length > 0 &&
        participants.every((p) => deletedFor.includes(p) || archivedBy.includes(p));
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
        saveLocalMessageArchive(myCz, merged);
        return merged;
      });

      void (async () => {
        try {
          const msgRef = doc(db, 'registries', 'main', 'messages', msg.id);
          const prevDeleted = normalizeCzList(msg.deletedForCitizenDocIds || [], 30);
          const prevArchived = normalizeCzList(msg.archivedLocallyByCitizenDocIds || [], 30);
          const nextArchived = normalizeCzList([...prevArchived, myCz], 30);
          if (!prevArchived.includes(myCz)) {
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
          archivingPendingIdsRef.current.delete(msg.id);
        }
      })();
    }
  }, [activeThread, messages, myCz]);

  // Direct P2P session lifecycle (DM chats only — zero server storage for photos & direct messages)
  useEffect(() => {
    if (!directReady || !activeThread || activeThread.kind !== 'dm' || !activeThread.peerCzDocId) {
      void p2pSessionRef.current?.stop();
      p2pSessionRef.current = null;
      setPeerDirectReady(false);
      setDirectLinkState('off');
      setDirectLinkDetail('');
      setTransferProgress(null);
      return;
    }

    const peerCz = activeThread.peerCzDocId.trim().toUpperCase();
    const threadId = activeThread.threadId;
    const session = new DirectPhotoSession({
      threadId,
      myCz,
      myName: citizen.username,
      peerCz,
      peerName: activeThread.title,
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
          notifyRef.current(
            `Received direct photo "${photo.fileName}" (saved locally on device).`,
            'success'
          );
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
        onError: (msg) => notifyRef.current(msg, 'error'),
      },
    });
    p2pSessionRef.current = session;
    session.start();

    return () => {
      void session.stop();
      if (p2pSessionRef.current === session) p2pSessionRef.current = null;
    };
  }, [
    directReady,
    activeThread?.threadId,
    activeThread?.kind,
    activeThread?.peerCzDocId,
    activeThread?.title,
    myCz,
    citizen.username,
  ]);

  useEffect(() => {
    if (showGroupInfo && activeGroup) {
      setEditGroupName(activeGroup.name);
      setEditGroupDesc(activeGroup.description || '');
      setAddMemberSearch('');
      setConfirmLeaveGroup(false);
      setConfirmDeleteGroup(false);
    }
  }, [showGroupInfo, activeGroup?.groupId]);

  useEffect(() => {
    if (activeSelection?.kind === 'group' && !myGroupMap.has(activeSelection.groupId)) {
      setActiveSelection(null);
      setShowGroupInfo(false);
    }
  }, [activeSelection, myGroupMap]);

  // Mark unread incoming messages in active thread as read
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

  const activeDirectPhotos = activeThread ? directPhotosByThread[activeThread.threadId] || [] : [];

  const localPhotoById = useMemo(() => {
    const map = new Map<string, ReceivedDirectPhoto>();
    for (const p of activeDirectPhotos) map.set(p.id, p);
    return map;
  }, [activeDirectPhotos]);

  const timelineEntries = useMemo(() => {
    if (!activeThread) return [] as Array<
      | { kind: 'msg'; key: string; ts: string; message: CivicMessage }
      | { kind: 'legacy_photo'; key: string; ts: string; photo: ReceivedDirectPhoto }
    >;

    const referencedPhotoIds = new Set<string>();
    const entries: Array<
      | { kind: 'msg'; key: string; ts: string; message: CivicMessage }
      | { kind: 'legacy_photo'; key: string; ts: string; photo: ReceivedDirectPhoto }
    > = [];

    for (const m of activeThread.messages) {
      if (m.photoInfo?.photoId) referencedPhotoIds.add(m.photoInfo.photoId);
      entries.push({ kind: 'msg', key: `m:${m.id}`, ts: m.createdAtIso || '', message: m });
    }
    for (const p of activeDirectPhotos) {
      if (!referencedPhotoIds.has(p.id)) {
        entries.push({ kind: 'legacy_photo', key: `p:${p.id}`, ts: p.receivedAtIso || '', photo: p });
      }
    }
    entries.sort((a, b) => {
      const cmp = a.ts.localeCompare(b.ts);
      return cmp !== 0 ? cmp : a.key.localeCompare(b.key);
    });
    return entries;
  }, [activeThread, activeDirectPhotos]);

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
        text: opts.text,
        sharedItem: opts.sharedItem,
        photoInfo: opts.photoInfo,
        encrypted: false,
        readByRecipient: false,
        readByCitizenDocIds: [myCz],
        createdAtIso: nowIso,
      });
      await upsertDoc('messages', makeMessageDocId(), payload, true);
      const preview = `${citizen.username}: ${
        opts.kind === 'photo'
          ? `Photo: ${opts.photoInfo?.fileName || 'image'}`
          : opts.kind === 'share'
            ? `Shared ${opts.sharedItem?.docId || 'item'}`
            : opts.text || 'Message'
      }`.slice(0, 160);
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
      text: opts.text,
      sharedItem: opts.sharedItem,
      photoInfo: opts.photoInfo,
      encrypted: false,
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
      });
    }

    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      if (p2pSessionRef.current?.isConnected) {
        p2pSessionRef.current.sendDirectTyping(false);
      }
      if (activeTypingThreadRef.current === threadId) {
        activeTypingThreadRef.current = null;
        void clearTypingSignal(threadId, myCz);
      }
    }, 5_000);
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
      void clearTypingSignal(activeTypingThreadRef.current, myCz);
      activeTypingThreadRef.current = null;
    }
    lastTypingSentAtRef.current = 0;
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = draftText.trim();
    if (!trimmed) return;
    if (containsDisallowedMediaPayload(trimmed)) {
      notify('Text messages cannot embed raw images or files. Use Direct Photo instead.', 'error');
      return;
    }

    // Direct P2P message mode (skips server completely!)
    if (activeThread.kind === 'dm' && directMessagesOnly) {
      if (!p2pSessionRef.current?.isConnected || !activeThread.peerCzDocId) {
        notify(`Waiting for ${activeThread.title} to connect P2P before sending.`, 'info');
        return;
      }
      const peerCz = activeThread.peerCzDocId.trim().toUpperCase();
      const createdAtIso = new Date().toISOString();
      const directId = `p2pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const ok = p2pSessionRef.current.sendDirectMessage({
        id: directId,
        text: trimmed.slice(0, 1500),
        createdAtIso,
      });
      if (!ok) {
        notify('Could not send direct P2P message.', 'error');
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
        text: trimmed.slice(0, 1500),
        encrypted: false,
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
      // handled by upsertDoc
    } finally {
      setSending(false);
    }
  };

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
      } else {
        await postMessage({
          kind: 'photo',
          photoInfo,
          createdAtIsoOverride: sent.receivedAtIso,
        }).catch(() => {});
      }
      notify(`Sent photo "${sent.fileName}" directly (saved locally on device).`, 'success');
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
      setPendingReactions((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      notify(code ? `Could not update reaction (${code}).` : 'Could not update reaction.', 'error');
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
          await removeDoc('messageGroups', activeGroup.groupId).catch(() => {});
        } else if (isActiveGroupAdmin) {
          await upsertDoc(
            'messageGroups',
            activeGroup.groupId,
            { lastMessageAtIso: '', lastMessagePreview: '' },
            false
          ).catch(() => {});
        }
      }

      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== threadId);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(threadId);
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
      for (const msg of cloudInThread) {
        await handleDeleteMessageForMe(msg, true);
      }
      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== threadId);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(threadId);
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

  const handleClearLocalData = async (target: 'archive' | 'photos') => {
    setClearingData(true);
    try {
      if (target === 'archive') {
        clearLocalMessageArchive(myCz);
        setArchiveMessages([]);
        notify('Cleared local message archive on this device.', 'info');
      } else {
        revokeAllObjectUrls();
        setDirectPhotosByThread({});
        await clearLocalDevicePhotosForCitizen(myCz);
        notify('Cleared saved direct photos on this device.', 'info');
      }
    } finally {
      setClearingData(false);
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
      await removeDoc('messageGroups', gid);
      setArchiveMessages((prev) => {
        const next = prev.filter((m) => m.threadId !== gid);
        saveLocalMessageArchive(myCz, next);
        return next;
      });
      handleClearThreadDirectPhotos(gid);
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
    const existing = new Set(activeGroup.memberCitizenDocIds.map((id) => id.trim().toUpperCase()));
    const q = addMemberSearch.trim().toLowerCase();
    return citizens.filter((c) => {
      const upper = c.docId.trim().toUpperCase();
      if (existing.has(upper)) return false;
      if (!q) return true;
      return (
        c.username.toLowerCase().includes(q) ||
        upper.toLowerCase().includes(q) ||
        (c.homeAreaCode || '').toLowerCase().includes(q)
      );
    });
  }, [activeGroup, citizens, addMemberSearch]);

  const renderThreadPreview = (t: ThreadSummary): string => {
    const msg = t.lastMessage;
    if (!msg) return t.group?.lastMessagePreview || 'No messages yet';
    const isMine = msg.senderCitizenDocId.trim().toUpperCase() === myCz;
    const prefix = isMine ? 'You: ' : t.kind === 'group' ? `${msg.senderUsername}: ` : '';
    if (msg.encrypted) return `${prefix}Legacy encrypted message`;
    if (msg.kind === 'photo' && msg.photoInfo) return `${prefix}Photo: ${msg.photoInfo.fileName}`;
    if (msg.kind === 'tx_receipt' && msg.txInfo) {
      const amt =
        msg.txInfo.currency === 'MAT'
          ? `${(msg.txInfo.amountIon ?? 0).toFixed(1)} ION`
          : `${(msg.txInfo.amountEmr ?? 0).toLocaleString()} EMR`;
      return `${prefix}Payment ${amt}`;
    }
    if (msg.kind === 'share' && msg.sharedItem) return `${prefix}Shared ${msg.sharedItem.docId}`;
    return `${prefix}${msg.text || ''}`;
  };

  const renderReadTicks = (m: CivicMessage) => {
    if (m.p2pDirect) return <CheckCheck className="w-3 h-3 text-emerald-100" />;
    if (m.threadType === 'group') {
      const readCount = (m.readByCitizenDocIds || []).length;
      return readCount > 1 ? (
        <CheckCheck className="w-3 h-3 text-sky-200" />
      ) : (
        <Check className="w-3 h-3 text-emerald-100/80" />
      );
    }
    return m.readByRecipient ? (
      <CheckCheck className="w-3 h-3 text-sky-200" />
    ) : (
      <Check className="w-3 h-3 text-emerald-100/80" />
    );
  };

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
                onClick={() => setReactionPickerMsgId((prev) => (prev === m.id ? null : m.id))}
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
              ) : null}
            </>
          )}
        </div>
        <span className="inline-flex items-center gap-1 shrink-0">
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

  useEffect(() => {
    if (!activeThread || activeTypingUsers.length === 0) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.threadId, activeTypingUsers.length]);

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

  const localPhotoTotal = Object.values(directPhotosByThread).reduce(
    (sum, arr) => sum + arr.length,
    0
  );

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col h-[calc(100vh-11rem)] min-h-[500px] max-h-[820px] max-w-full">
      {/* One-time cleanup banner shown while converting legacy encrypted messages or if retry is needed */}
      {(cleanupRunning ||
        (cleanupResult &&
          (cleanupResult.hadWriteError ||
            cleanupResult.skippedCloudCount > 0 ||
            cleanupResult.skippedArchiveCount > 0))) && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900">
          <p className="min-w-0">
            {cleanupRunning
              ? 'Converting existing encrypted messages to plain text and removing encryption keys…'
              : cleanupResult?.hadWriteError
                ? 'Some encryption items could not be cleaned up yet. Tap Retry to finish converting and deleting keys.'
                : `Converted ${
                    (cleanupResult?.convertedCloudCount || 0) +
                    (cleanupResult?.convertedArchiveCount || 0)
                  } message(s) to plain text and cleared local keys. ${
                    (cleanupResult?.skippedCloudCount || 0) +
                    (cleanupResult?.skippedArchiveCount || 0)
                  } older message(s) needed keys from another device.`}
          </p>
          {!cleanupRunning && cleanupResult?.hadWriteError && (
            <button
              type="button"
              onClick={() => void runCleanup(true)}
              className="px-2.5 py-1 text-[11px] font-semibold bg-amber-700 text-white rounded-lg hover:bg-amber-800 cursor-pointer shrink-0"
            >
              Retry Cleanup
            </button>
          )}
        </div>
      )}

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
              <p className="text-[11px] text-slate-500 truncate">
                Plain text &amp; direct P2P photos
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={refreshingMessages}
                onClick={() => {
                  setRefreshingMessages(true);
                  void refreshMessagesNow().finally(() => setRefreshingMessages(false));
                }}
                title="Refresh messages now"
                aria-label="Refresh messages"
                className="p-2 text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingMessages ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setShowDataModal(true)}
                title="Manage local message data"
                aria-label="Manage local data"
                className="p-2 text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer"
              >
                <HardDrive className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                title="Create group chat"
                aria-label="Create group chat"
                className="p-2 text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowNewChat(true)}
                title="New direct chat"
                aria-label="New direct chat"
                className="p-2 text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Search & Filter */}
          <div className="p-2.5 border-b border-slate-100 space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search chats or CZ IDs..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'all', label: `All (${threads.length})` },
                  { id: 'dm', label: `DMs${dmUnreadTotal > 0 ? ` · ${dmUnreadTotal}` : ''}` },
                  {
                    id: 'group',
                    label: `Groups${groupUnreadTotal > 0 ? ` · ${groupUnreadTotal}` : ''}`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setThreadFilter(tab.id)}
                  className={`py-1 text-[10px] font-semibold rounded-md cursor-pointer transition-colors ${
                    threadFilter === tab.id
                      ? 'bg-slate-800 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Thread List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <div className="w-10 h-10 mx-auto rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center">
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
                  Start a direct chat or group chat. Photos and optional messages can transfer live device-to-device with zero server storage.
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
                <MessageSquare className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">Citizen Messaging &amp; Direct Photos</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Send plain text messages, share documents and IDs, react with emojis, or turn on P2P to send photos and optional messages directly between devices without server storage.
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
                  onClick={() => setShowCreateGroup(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  <span>New Group</span>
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
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {activeThread.subtitle}
                    </p>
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

              {/* Message Timeline */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3">
                {timelineEntries.length === 0 ? (
                  <div className="py-12 flex items-center justify-center text-center px-6">
                    <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-3 max-w-xs">
                      No messages in <strong>{activeThread.title}</strong> yet. Send a message, share a doc ID, or start P2P below to transfer photos directly.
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

                      // If a legacy encrypted message could NOT be decrypted with this browser's keys
                      if (m.encrypted) {
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                          >
                            <div className="max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 bg-slate-100 border border-slate-300 text-slate-700 space-y-1">
                              <p className="text-[11px] font-semibold">
                                Legacy encrypted message
                              </p>
                              <p className="text-[11px] text-slate-600 break-words">
                                Encryption has been removed. This older message could not be converted on this browser because its key wasn&apos;t saved here.
                              </p>
                              <div className="flex items-center justify-between gap-3 pt-0.5 text-[10px]">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMsgId(m.id)}
                                  className="inline-flex items-center gap-1 text-slate-500 hover:text-red-700 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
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

                      // Direct Photo Message Bubble
                      if (m.kind === 'photo' && m.photoInfo) {
                        const info = m.photoInfo;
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
                                </div>
                              )}
                              {renderMessageFooter(m, isMine, timeStr, 'px-1')}
                              {renderReactionControls(m, isMine)}
                            </div>
                          </div>
                        );
                      }

                      // Transaction Receipt Bubble
                      if (m.kind === 'tx_receipt' && m.txInfo) {
                        const tx = m.txInfo;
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
                      if (m.kind === 'share' && m.sharedItem) {
                        const sh = m.sharedItem;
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
                              {m.text && (
                                <p className="px-1 text-xs leading-relaxed whitespace-pre-wrap break-words">
                                  {m.text}
                                </p>
                              )}
                              {renderMessageFooter(m, isMine, timeStr, 'px-1')}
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
                              {m.text}
                            </p>
                            {renderMessageFooter(m, isMine, timeStr, 'mt-1 gap-3')}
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
                              activeTypingUsers.length > 2 ? `+${activeTypingUsers.length - 2} ` : ''
                            }typing…`}
                      </span>
                    </div>
                  </div>
                )}

                <div ref={endRef} />
              </div>

              {/* Peer Waiting for P2P Banner */}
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

              {/* Direct P2P Transfer Status & Direct-Message Toggle Bar (DM chats only) */}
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
                    {directReady &&
                      directLinkState !== 'connected' &&
                      (directLinkState === 'failed' || peerDirectReady) && (
                        <button
                          type="button"
                          onClick={() => p2pSessionRef.current?.retry()}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-lg border border-amber-300 bg-white text-amber-900 hover:bg-amber-50 cursor-pointer shrink-0"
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
                      : `Message ${activeThread.title}...`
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

      {/* Local Storage / Data Cleanup Modal */}
      {showDataModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setShowDataModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <HardDrive className="w-4 h-4 text-slate-700" />
                <span>Local Message Data</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowDataModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs text-slate-700">
              <p className="text-[11px] text-slate-500">
                The encryption system has been removed and messages are now plain text. Use these controls to clear local storage on this device or re-run encryption cleanup.
              </p>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">Local Message Archive</p>
                  <p className="text-[11px] text-slate-500">{archiveMessages.length} saved local message(s)</p>
                </div>
                <button
                  type="button"
                  disabled={clearingData || archiveMessages.length === 0}
                  onClick={() => void handleClearLocalData('archive')}
                  className="px-3 py-1.5 text-[11px] font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg cursor-pointer disabled:opacity-45 shrink-0"
                >
                  Delete
                </button>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">Saved Direct Photos</p>
                  <p className="text-[11px] text-slate-500">{localPhotoTotal} photo(s) on this device</p>
                </div>
                <button
                  type="button"
                  disabled={clearingData || localPhotoTotal === 0}
                  onClick={() => void handleClearLocalData('photos')}
                  className="px-3 py-1.5 text-[11px] font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg cursor-pointer disabled:opacity-45 shrink-0"
                >
                  Delete
                </button>
              </div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-amber-900">Re-run Encryption Cleanup</p>
                  <p className="text-[11px] text-amber-800">
                    Converts any leftover encrypted messages &amp; deletes remaining keys.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={cleanupRunning}
                  onClick={() => void runCleanup(true)}
                  className="px-3 py-1.5 text-[11px] font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {cleanupRunning ? 'Cleaning…' : 'Run'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
                <h3 className="text-sm font-bold text-slate-900">Start Direct Chat</h3>
                <p className="text-[11px] text-slate-500">
                  Pick a citizen to start messaging right away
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
                otherCitizensForDm.map((c) => (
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
                      <p className="text-xs font-bold text-slate-900 truncate">{c.username}</p>
                      <p className="text-[11px] font-mono text-slate-500 truncate">
                        {c.docId} · Area {c.homeAreaCode}
                      </p>
                    </div>
                  </button>
                ))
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
                  <Users className="w-4 h-4 text-indigo-700" />
                  <span>Create Group Chat</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Up to 30 members · You start as Creator &amp; Admin
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 border-b border-slate-100">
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
                  placeholder="e.g. City Builders Club"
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
                  placeholder="Short note about this group..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-700/20"
                />
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={newGroupSearch}
                  onChange={(e) => setNewGroupSearch(e.target.value)}
                  placeholder={`Select members (${newGroupSelectedCz.length}/29 selected)...`}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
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
                        disabled={!checked && newGroupSelectedCz.length >= 29}
                        onChange={(e) => {
                          setNewGroupSelectedCz((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, upper])).slice(0, 29)
                              : prev.filter((id) => id !== upper)
                          );
                        }}
                        className="accent-indigo-700 rounded cursor-pointer"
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
                  Docs, bills, plots, passes, businesses, bank IDs, transactions &amp; places (for photos use Direct Photo)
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
                    <span>Share Reference</span>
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
