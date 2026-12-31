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
  FileText,
  Landmark,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Receipt,
  Scale,
  Search,
  Send,
  Share2,
  Store,
  UserCheck,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import type {
  Citizen,
  CivicMessage,
  CivicMessageShare,
  CivicMessageShareType,
} from '../types/civic';
import {
  containsDisallowedMediaPayload,
  formatMessageDayOrTime,
  formatMessageTime,
  getMessagesForCitizen,
  makeMessageDocId,
  makeMessageThreadId,
  sanitizeMessageForFirestore,
  SHARE_TYPE_META,
  sortMessagesAsc,
} from '../lib/messages';

interface MessagesViewProps {
  citizen: Citizen;
  onOpenPay?: () => void;
}

interface ThreadSummary {
  threadId: string;
  peerCzDocId: string;
  peerUsername: string;
  lastMessage: CivicMessage | null;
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

export function MessagesView({ citizen, onOpenPay }: MessagesViewProps) {
  const {
    messages,
    citizens,
    legalDocs,
    bills,
    plots,
    passes,
    merchants,
    bankAccounts,
    mapFeatures,
    upsertDoc,
    notify,
  } = useCivic();

  const myCz = citizen.docId.trim().toUpperCase();
  const [threadSearch, setThreadSearch] = useState('');
  const [activePeerCz, setActivePeerCz] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);

  const [showNewChat, setShowNewChat] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');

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

  const citizenLookup = useMemo(() => {
    const map = new Map<string, Citizen>();
    for (const c of citizens) {
      map.set(c.docId.trim().toUpperCase(), c);
    }
    return map;
  }, [citizens]);

  const myMessages = useMemo(
    () => getMessagesForCitizen(messages, citizen.docId),
    [messages, citizen.docId]
  );

  const threads = useMemo<ThreadSummary[]>(() => {
    const grouped = new Map<string, CivicMessage[]>();
    for (const m of myMessages) {
      const list = grouped.get(m.threadId) || [];
      list.push(m);
      grouped.set(m.threadId, list);
    }
    const summaries: ThreadSummary[] = [];
    grouped.forEach((list, threadId) => {
      const sorted = sortMessagesAsc(list);
      const last = sorted[sorted.length - 1] || null;
      const isMeSender = (last?.senderCitizenDocId || '').trim().toUpperCase() === myCz;
      const peerCzRaw = isMeSender ? last?.recipientCitizenDocId : last?.senderCitizenDocId;
      const peerCzDocId = (peerCzRaw || '').trim();
      const peerCzObj = citizenLookup.get(peerCzDocId.toUpperCase());
      const peerUsername =
        peerCzObj?.username ||
        (isMeSender ? last?.recipientUsername : last?.senderUsername) ||
        peerCzDocId;
      const unreadCount = sorted.reduce((sum, m) => {
        if (!m.readByRecipient && (m.recipientCitizenDocId || '').trim().toUpperCase() === myCz) {
          return sum + 1;
        }
        return sum;
      }, 0);
      summaries.push({
        threadId,
        peerCzDocId,
        peerUsername,
        lastMessage: last,
        unreadCount,
        messages: sorted,
      });
    });

    summaries.sort((a, b) => {
      const ta = a.lastMessage?.createdAtIso || '';
      const tb = b.lastMessage?.createdAtIso || '';
      return tb.localeCompare(ta);
    });
    return summaries;
  }, [myMessages, myCz, citizenLookup]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.peerUsername.toLowerCase().includes(q) ||
        t.peerCzDocId.toLowerCase().includes(q) ||
        (t.lastMessage?.text || '').toLowerCase().includes(q) ||
        (t.lastMessage?.sharedItem?.docId || '').toLowerCase().includes(q) ||
        (t.lastMessage?.txInfo?.txId || '').toLowerCase().includes(q)
    );
  }, [threads, threadSearch]);

  const activeThread = useMemo<ThreadSummary | null>(() => {
    if (!activePeerCz) return null;
    const tid = makeMessageThreadId(citizen.docId, activePeerCz);
    const existing = threads.find((t) => t.threadId === tid);
    if (existing) return existing;
    const peerObj = citizenLookup.get(activePeerCz.trim().toUpperCase());
    return {
      threadId: tid,
      peerCzDocId: peerObj?.docId || activePeerCz,
      peerUsername: peerObj?.username || activePeerCz,
      lastMessage: null,
      unreadCount: 0,
      messages: [],
    };
  }, [activePeerCz, citizen.docId, threads, citizenLookup]);

  // Mark unread incoming messages in active thread as read
  useEffect(() => {
    if (!activeThread || activeThread.messages.length === 0) return;
    const unreadIncoming = activeThread.messages.filter(
      (m) =>
        !m.readByRecipient &&
        (m.recipientCitizenDocId || '').trim().toUpperCase() === myCz &&
        !markedReadIdsRef.current.has(m.id)
    );
    if (unreadIncoming.length === 0) return;
    const readAt = new Date().toISOString();
    unreadIncoming.forEach((m) => {
      markedReadIdsRef.current.add(m.id);
      void upsertDoc(
        'messages',
        m.id,
        { readByRecipient: true, readAt },
        false
      ).catch(() => {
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
      const payload = sanitizeMessageForFirestore({
        threadId: activeThread.threadId,
        participants: [citizen.docId, activeThread.peerCzDocId].sort(),
        senderCitizenDocId: citizen.docId,
        senderUsername: citizen.username,
        recipientCitizenDocId: activeThread.peerCzDocId,
        recipientUsername: activeThread.peerUsername,
        kind: 'text',
        text: trimmed,
        readByRecipient: false,
        createdAtIso: new Date().toISOString(),
      });
      await upsertDoc('messages', makeMessageDocId(), payload, true);
      setDraftText('');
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
      const payload = sanitizeMessageForFirestore({
        threadId: activeThread.threadId,
        participants: [citizen.docId, activeThread.peerCzDocId].sort(),
        senderCitizenDocId: citizen.docId,
        senderUsername: citizen.username,
        recipientCitizenDocId: activeThread.peerCzDocId,
        recipientUsername: activeThread.peerUsername,
        kind: 'share',
        text: caption || undefined,
        sharedItem: item,
        readByRecipient: false,
        createdAtIso: new Date().toISOString(),
      });
      await upsertDoc('messages', makeMessageDocId(), payload, true);
      setShareCaption('');
      setCustomShareDocId('');
      setCustomShareTitle('');
      setCustomShareSubtitle('');
      setShowShareModal(false);
      notify(`Shared ${SHARE_TYPE_META[item.itemType].label} ${item.docId}`, 'success');
    } catch {
      // notify handled by upsertDoc
    } finally {
      setSending(false);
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
        // Prefer docs involving this citizen or created/signed/linked by them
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
            meta: d.validityMode === 'date' && d.validityValue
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
      // Only share non-sensitive public reference info (docId, label, branch, UPI handle) — never PINs!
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

  const otherCitizens = useMemo(() => {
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

  const renderThreadPreview = (msg: CivicMessage | null): string => {
    if (!msg) return 'No messages yet';
    if (msg.kind === 'tx_receipt' && msg.txInfo) {
      const outgoing = msg.senderCitizenDocId.trim().toUpperCase() === myCz;
      const amtStr =
        msg.txInfo.currency === 'MAT'
          ? `${(msg.txInfo.amountIon ?? 0).toFixed(1)} ION`
          : `${(msg.txInfo.amountEmr ?? 0).toLocaleString()} EMR`;
      return `${outgoing ? 'Paid' : 'Received'} ${amtStr}`;
    }
    if (msg.kind === 'share' && msg.sharedItem) {
      return `Shared ${SHARE_TYPE_META[msg.sharedItem.itemType]?.label || 'item'}: ${msg.sharedItem.docId}`;
    }
    return msg.text || 'Message';
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col h-[calc(100vh-11rem)] min-h-[480px] max-h-[780px] max-w-full">
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Pane: Conversation List (WhatsApp-style) */}
        <section
          className={`${
            activeThread ? 'hidden md:flex' : 'flex'
          } flex-col w-full md:w-80 lg:w-88 shrink-0 border-r border-slate-200 bg-white min-w-0`}
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Messages</span>
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Text, site items &amp; P2P payment receipts
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowNewChat(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
          </div>

          <div className="p-2.5 border-b border-slate-100">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={threadSearch}
                onChange={(e) => setThreadSearch(e.target.value)}
                placeholder="Search chats, IDs or TX..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <div className="w-10 h-10 mx-auto rounded-full bg-slate-100 text-slate-400 flex items-center justify-center">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-slate-700">No conversations yet</p>
                <p className="text-[11px] text-slate-500">
                  Start a text chat, share any document or bill, or send a personal payment to another citizen.
                </p>
                <button
                  type="button"
                  onClick={() => setShowNewChat(true)}
                  className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  <span>Start a Chat</span>
                </button>
              </div>
            ) : (
              filteredThreads.map((t) => {
                const selected = activeThread?.threadId === t.threadId;
                const initial = (t.peerUsername || '?').slice(0, 1).toUpperCase();
                return (
                  <button
                    key={t.threadId}
                    type="button"
                    onClick={() => setActivePeerCz(t.peerCzDocId)}
                    className={`w-full px-3.5 py-3 flex items-start gap-3 text-left transition-colors cursor-pointer ${
                      selected ? 'bg-emerald-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="w-10 h-10 rounded-full bg-slate-800 text-white text-sm font-bold flex items-center justify-center shrink-0">
                      {initial}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {t.peerUsername}
                        </p>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {formatMessageDayOrTime(t.lastMessage?.createdAtIso)}
                        </span>
                      </div>
                      <p className="text-[10px] font-mono text-slate-400 truncate">
                        {t.peerCzDocId}
                      </p>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-[11px] text-slate-600 truncate">
                          {renderThreadPreview(t.lastMessage)}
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

        {/* Right Pane: Active Thread (WhatsApp + GPay Cards) */}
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
              <h3 className="text-sm font-bold text-slate-900">Select a Conversation</h3>
              <p className="text-xs text-slate-500 max-w-sm">
                Send text messages, share any Legal Doc, Bill, Plot, Pass, or Business ID, and view automatic payment receipts from personal-to-personal transfers.
              </p>
              <button
                type="button"
                onClick={() => setShowNewChat(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl cursor-pointer"
              >
                <MessageSquarePlus className="w-4 h-4" />
                <span>Start New Chat</span>
              </button>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActivePeerCz(null)}
                    className="md:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="w-9 h-9 rounded-full bg-emerald-700 text-white text-sm font-bold flex items-center justify-center shrink-0">
                    {(activeThread.peerUsername || '?').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 truncate">
                      {activeThread.peerUsername}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      {activeThread.peerCzDocId} · Text &amp; Site Items Only
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowShareModal(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Share Item</span>
                  </button>
                  {onOpenPay && (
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
                {activeThread.messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-center p-6">
                    <p className="text-xs text-slate-500 bg-white border border-slate-200 rounded-xl px-4 py-3 max-w-xs">
                      No messages with <strong>{activeThread.peerUsername}</strong> yet. Say hello or share a document ID below.
                    </p>
                  </div>
                ) : (
                  activeThread.messages.map((m) => {
                    const isMine = m.senderCitizenDocId.trim().toUpperCase() === myCz;
                    const timeStr = formatMessageTime(m.createdAtIso);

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
                                isMine
                                  ? 'bg-emerald-700 text-white'
                                  : 'bg-blue-700 text-white'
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
                              className={`px-1 flex items-center justify-end gap-1 text-[10px] font-mono ${
                                isMine ? 'text-emerald-100' : 'text-slate-400'
                              }`}
                            >
                              <span>{timeStr}</span>
                              {isMine &&
                                (m.readByRecipient ? (
                                  <CheckCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                ))}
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
                          <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">
                            {m.text}
                          </p>
                          <div
                            className={`mt-1 flex items-center justify-end gap-1 text-[10px] font-mono ${
                              isMine ? 'text-emerald-100' : 'text-slate-400'
                            }`}
                          >
                            <span>{timeStr}</span>
                            {isMine &&
                              (m.readByRecipient ? (
                                <CheckCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              ))}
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
                  placeholder="Type a message (text & site items only)..."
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

      {/* New Chat Modal */}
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
                <h3 className="text-sm font-bold text-slate-900">Start New Chat</h3>
                <p className="text-[11px] text-slate-500">
                  Choose a citizen to message or share items with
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
              {otherCitizens.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No matching citizens found.
                </p>
              ) : (
                otherCitizens.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setActivePeerCz(c.docId);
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
                  Share Website Item with {activeThread.peerUsername}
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
