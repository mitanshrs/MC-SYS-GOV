import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  FileText,
  Landmark,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Receipt,
  Scale,
  Search,
  Send,
  Settings2,
  Share2,
  Shield,
  Store,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import type {
  Citizen,
  CivicMessage,
  CivicMessageGroup,
  CivicMessageShare,
  CivicMessageShareType,
} from '../types/civic';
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
  } = useCivic();

  const myCz = citizen.docId.trim().toUpperCase();
  const [threadSearch, setThreadSearch] = useState('');
  const [threadFilter, setThreadFilter] = useState<ThreadFilter>('all');
  const [activeSelection, setActiveSelection] = useState<ActiveSelection | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);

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

  // Reset open thread and local UI state whenever the active citizen changes
  useEffect(() => {
    setActiveSelection(null);
    setShowNewChat(false);
    setShowCreateGroup(false);
    setShowGroupInfo(false);
    setShowShareModal(false);
    setConfirmLeaveGroup(false);
    setConfirmDeleteGroup(false);
    setConfirmDeleteMsgId(null);
    setDraftText('');
    markedReadIdsRef.current.clear();
  }, [myCz]);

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

  const myMessages = useMemo(
    () => getMessagesForCitizen(messages, citizen.docId),
    [messages, citizen.docId]
  );

  const threads = useMemo<ThreadSummary[]>(() => {
    const dmBuckets = new Map<string, CivicMessage[]>();
    const groupBuckets = new Map<string, CivicMessage[]>();

    for (const m of myMessages) {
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

    // Direct Message threads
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

    // Group Chat threads (only groups the active citizen is a member of)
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
  }, [myMessages, myGroups, myCz, citizenLookup]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    return threads.filter((t) => {
      if (threadFilter === 'dm' && t.kind !== 'dm') return false;
      if (threadFilter === 'group' && t.kind !== 'group') return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.subtitle.toLowerCase().includes(q) ||
        (t.peerCzDocId || '').toLowerCase().includes(q) ||
        (t.group?.groupId || '').toLowerCase().includes(q) ||
        (t.group?.description || '').toLowerCase().includes(q) ||
        (t.lastMessage?.text || '').toLowerCase().includes(q) ||
        (t.lastMessage?.sharedItem?.docId || '').toLowerCase().includes(q) ||
        (t.lastMessage?.txInfo?.txId || '').toLowerCase().includes(q)
      );
    });
  }, [threads, threadSearch, threadFilter]);

  const activeThread = useMemo<ThreadSummary | null>(() => {
    if (!activeSelection) return null;
    if (activeSelection.kind === 'group') {
      const found = threads.find(
        (t) => t.kind === 'group' && t.group?.groupId === activeSelection.groupId
      );
      return found || null;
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

  // Mark unread incoming messages in active thread (DM or Group) as read
  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;
    const unreadIncoming = activeThread.messages.filter(
      (m) => isMessageUnreadForCitizen(m, myCz) && !markedReadIdsRef.current.has(m.id)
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
  }, [activeThread, myCz, upsertDoc]);

  // Scroll to bottom when new message arrives in open thread
  useEffect(() => {
    if (!activeThread) return;
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.threadId, activeThread?.messages.length]);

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

  const buildPreviewText = (kind: 'text' | 'share', text?: string, item?: CivicMessageShare) => {
    if (kind === 'share' && item) {
      return `Shared ${SHARE_TYPE_META[item.itemType]?.label || 'item'}: ${item.docId}`.slice(0, 160);
    }
    return (text || 'Message').slice(0, 160);
  };

  const postMessage = async (opts: {
    kind: 'text' | 'share';
    text?: string;
    sharedItem?: CivicMessageShare;
  }) => {
    if (!activeThread) return false;
    const nowIso = new Date().toISOString();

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
        readByRecipient: false,
        readByCitizenDocIds: [myCz],
        createdAtIso: nowIso,
      });
      await upsertDoc('messages', makeMessageDocId(), payload, true);
      // Best-effort update group preview metadata
      const preview = `${citizen.username}: ${buildPreviewText(
        opts.kind,
        opts.text,
        opts.sharedItem
      )}`.slice(0, 160);
      void upsertDoc(
        'messageGroups',
        activeGroup.groupId,
        { lastMessageAtIso: nowIso, lastMessagePreview: preview },
        false
      ).catch(() => {
        // non-fatal
      });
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
      readByRecipient: false,
      readByCitizenDocIds: [myCz],
      createdAtIso: nowIso,
    });
    await upsertDoc('messages', makeMessageDocId(), payload, true);
    return true;
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    const trimmed = draftText.trim();
    if (!trimmed) return;
    if (containsDisallowedMediaPayload(trimmed)) {
      notify('Messages are text and website item links only (no image/file data).', 'error');
      return;
    }
    if (trimmed.length > 1500) {
      notify('Keep message text under 1,500 characters.', 'error');
      return;
    }
    setSending(true);
    try {
      const ok = await postMessage({ kind: 'text', text: trimmed });
      if (ok) setDraftText('');
    } catch {
      // notify already called by upsertDoc
    } finally {
      setSending(false);
    }
  };

  const handleSendSharedItem = async (item: CivicMessageShare) => {
    if (!activeThread || sending) return;
    const caption = shareCaption.trim();
    if (caption && containsDisallowedMediaPayload(caption)) {
      notify('Captions are text only (no image/file data).', 'error');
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
      // notify handled by upsertDoc
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (msg: CivicMessage) => {
    if (msg.senderCitizenDocId.trim().toUpperCase() !== myCz) return;
    try {
      await removeDoc('messages', msg.id);
      setConfirmDeleteMsgId(null);
      notify('Message deleted.', 'info');
    } catch {
      // notify handled by removeDoc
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
      // notify handled by upsertDoc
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
      const patch: Record<string, unknown> = {
        name: name.slice(0, 80),
        description: editGroupDesc.trim().slice(0, 240),
      };
      await upsertDoc('messageGroups', activeGroup.groupId, patch, false);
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
      await removeDoc('messageGroups', activeGroup.groupId);
      setShowGroupInfo(false);
      setActiveSelection(null);
      setConfirmDeleteGroup(false);
      notify(`Deleted group "${activeGroup.name}".`, 'info');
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
          citizenLookup.get((ps.citizenDocId || '').toUpperCase())?.username ||
          ps.citizenDocId;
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
    if (!msg) {
      return t.group?.lastMessagePreview || 'No messages yet';
    }
    const senderPrefix =
      t.kind === 'group'
        ? `${
            msg.senderCitizenDocId.trim().toUpperCase() === myCz
              ? 'You'
              : msg.senderUsername || msg.senderCitizenDocId
          }: `
        : '';
    if (msg.kind === 'tx_receipt' && msg.txInfo) {
      const outgoing = msg.senderCitizenDocId.trim().toUpperCase() === myCz;
      const amtStr =
        msg.txInfo.currency === 'MAT'
          ? `${(msg.txInfo.amountIon ?? 0).toFixed(1)} ION`
          : `${(msg.txInfo.amountEmr ?? 0).toLocaleString()} EMR`;
      return `${senderPrefix}${outgoing ? 'Paid' : 'Received'} ${amtStr}`;
    }
    if (msg.kind === 'share' && msg.sharedItem) {
      return `${senderPrefix}Shared ${SHARE_TYPE_META[msg.sharedItem.itemType]?.label || 'item'}: ${msg.sharedItem.docId}`;
    }
    return `${senderPrefix}${msg.text || 'Message'}`;
  };

  const renderReadTicks = (m: CivicMessage) => {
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

  const resolveMemberLabel = (czId: string): string => {
    const upper = czId.trim().toUpperCase();
    return (
      citizenLookup.get(upper)?.username ||
      activeGroup?.memberNames?.[upper] ||
      upper
    );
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
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col h-[calc(100vh-11rem)] min-h-[480px] max-h-[780px] max-w-full">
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
              <p className="text-[11px] text-emerald-800 truncate flex items-center gap-1">
                <Lock className="w-3 h-3 shrink-0" />
                <span>Private · Members Only</span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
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
                  All chats are strictly private to participants and cannot be viewed in Gov or Admin search.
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
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {t.title}
                        </p>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {formatMessageDayOrTime(t.lastTimestampIso)}
                        </span>
                      </div>
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        {t.subtitle}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[11px] text-slate-600 truncate">
                          {renderThreadPreview(t)}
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
                <Lock className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">Private Citizen Messaging</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Messages and group chats can only be read by people inside each conversation. Share Legal Docs, Bills, Plots, Passes, or Business IDs, and view automatic P2P payment receipts.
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
                  <span>Create Group</span>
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
                    <p className="text-[10px] font-mono text-slate-500 truncate flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5 text-emerald-700 shrink-0" />
                      <span className="truncate">
                        {activeThread.kind === 'group' && activeGroup
                          ? `${activeGroup.memberCitizenDocIds.length} member${activeGroup.memberCitizenDocIds.length === 1 ? '' : 's'} · Private Group`
                          : `${activeThread.peerCzDocId} · Private Chat`}
                      </span>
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
                </div>
              </div>

              {/* Message Timeline */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-4 space-y-3">
                <div className="flex justify-center">
                  <p className="inline-flex items-center gap-1.5 px-3 py-1 text-[10px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg text-center">
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>
                      {activeThread.kind === 'group'
                        ? 'Private group: only current members can read or send messages.'
                        : 'Private chat: only you and this citizen can read these messages.'}
                    </span>
                  </p>
                </div>

                {activeThread.messages.length === 0 ? (
                  <div className="py-12 flex items-center justify-center text-center px-6">
                    <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-3 max-w-xs">
                      No messages in <strong>{activeThread.title}</strong> yet. Say hello or share a document ID below.
                    </p>
                  </div>
                ) : (
                  activeThread.messages.map((m) => {
                    const isMine = m.senderCitizenDocId.trim().toUpperCase() === myCz;
                    const timeStr = formatMessageTime(m.createdAtIso);
                    const isGroupMsg = activeThread.kind === 'group';
                    const isConfirmingDelete = confirmDeleteMsgId === m.id;

                    // GPay-style Personal-to-Personal Transaction Receipt Bubble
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
                                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                  {timeStr}
                                </span>
                              </div>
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
                            <div
                              className={`px-1 flex items-center justify-between gap-2 text-[10px] font-mono ${
                                isMine ? 'text-emerald-100' : 'text-slate-400'
                              }`}
                            >
                              {isMine ? (
                                isConfirmingDelete ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMessage(m)}
                                      className="underline font-bold text-white cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMsgId(null)}
                                      className="opacity-80 hover:opacity-100 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMsgId(m.id)}
                                    className="opacity-65 hover:opacity-100 cursor-pointer"
                                    title="Delete message"
                                    aria-label="Delete message"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )
                              ) : (
                                <span />
                              )}
                              <span className="inline-flex items-center gap-1">
                                <span>{timeStr}</span>
                                {isMine && renderReadTicks(m)}
                              </span>
                            </div>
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
                          <div
                            className={`mt-1 flex items-center justify-between gap-3 text-[10px] font-mono ${
                              isMine ? 'text-emerald-100' : 'text-slate-400'
                            }`}
                          >
                            {isMine ? (
                              isConfirmingDelete ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteMessage(m)}
                                    className="underline font-bold text-white cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteMsgId(null)}
                                    className="opacity-80 hover:opacity-100 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteMsgId(m.id)}
                                  className="opacity-65 hover:opacity-100 cursor-pointer"
                                  title="Delete message"
                                  aria-label="Delete message"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )
                            ) : (
                              <span />
                            )}
                            <span className="inline-flex items-center gap-1">
                              <span>{timeStr}</span>
                              {isMine && renderReadTicks(m)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {/* Composer (Text + Website Item Share ONLY) */}
              <form
                onSubmit={(e) => void handleSendText(e)}
                className="p-2.5 sm:p-3 bg-white border-t border-slate-200 flex items-end gap-2"
              >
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
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendText(e);
                    }
                  }}
                  placeholder={
                    activeThread.kind === 'group'
                      ? `Message ${activeThread.title} (text & site items only)...`
                      : 'Type a private message (text & site items only)...'
                  }
                  className="flex-1 min-w-0 max-h-28 resize-none px-3.5 py-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
                <button
                  type="submit"
                  disabled={sending || !draftText.trim()}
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
                  Choose a citizen — only you two can read this chat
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
                  <Users className="w-4 h-4 text-indigo-700 shrink-0" />
                  <span>Create Private Group Chat</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Up to 30 members · Text &amp; website item shares only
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
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {activeGroup.name}
                </h3>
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
                  This group is private. Only current members can read messages, view the member list, or send updates.
                </span>
              </p>

              {/* Group Name / Description */}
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

              {/* Members List */}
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
                              title={isMemberAdmin ? 'Demote admin' : 'Promote to admin'}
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

              {/* Admin: Add New Member */}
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

              {/* Leave / Delete Controls */}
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

      {/* Share Website Item Modal (No File / Image Uploads) */}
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
                  Docs, bills, plots, passes, businesses, bank IDs, transactions &amp; places (text references only — no photos or files)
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
                  <p className="text-xs font-medium text-slate-600">
                    No matching items found.
                  </p>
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
