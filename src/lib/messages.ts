import type {
  Citizen,
  CivicMessage,
  CivicMessageGroup,
  CivicMessagePhoto,
  CivicMessageShare,
  CivicMessageShareType,
  CivicMessageTx,
} from '../types/civic';
import { encryptMessageEnvelope, loadLocalPreferredEncMode } from './chatCrypto';
import { preProvisionCzPublicKeyForRecipient } from './chatKeyBootstrap';

export const SHARE_TYPE_META: Record<
  CivicMessageShareType,
  { label: string; badgeClass: string; prefix: string }
> = {
  legal_doc: {
    label: 'Legal Doc',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    prefix: 'LG',
  },
  bill: {
    label: 'Bill / Receipt',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    prefix: 'BL',
  },
  plot: {
    label: 'Plot Deed',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    prefix: 'PL',
  },
  pass: {
    label: 'Transit Pass',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    prefix: 'PS',
  },
  merchant: {
    label: 'Business / Shop',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
    prefix: 'MR',
  },
  bank_account: {
    label: 'Bank Account ID',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    prefix: 'BK',
  },
  citizen: {
    label: 'Citizen ID',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    prefix: 'CZ',
  },
  transaction: {
    label: 'Transaction',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
    prefix: 'TX',
  },
  map_feature: {
    label: 'Map Place',
    badgeClass: 'bg-lime-50 text-lime-800 border-lime-200',
    prefix: 'MAP',
  },
  other: {
    label: 'Reference',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    prefix: 'ID',
  },
};

export function makeMessageThreadId(czDocIdA: string, czDocIdB: string): string {
  const [a, b] = [czDocIdA.trim().toUpperCase(), czDocIdB.trim().toUpperCase()].sort();
  return `${a}__${b}`.slice(0, 90);
}

export function makeMessageDocId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `msg_${Date.now()}_${rand}`;
}

export function makeGroupDocId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `grp_${Date.now()}_${rand}`.slice(0, 40);
}

export function normalizeCzList(list: string[], maxItems = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = (raw || '').trim().toUpperCase().slice(0, 40);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out.sort();
}

export function isMessageUnreadForCitizen(
  m: CivicMessage,
  citizenDocId?: string | null
): boolean {
  if (!citizenDocId) return false;
  const target = citizenDocId.trim().toUpperCase();
  const sender = (m.senderCitizenDocId || '').trim().toUpperCase();
  if (sender === target) return false;

  if (m.threadType === 'group') {
    const readBy = (m.readByCitizenDocIds || []).map((id) =>
      (id || '').trim().toUpperCase()
    );
    return !readBy.includes(target);
  }

  return (
    !m.readByRecipient &&
    (m.recipientCitizenDocId || '').trim().toUpperCase() === target
  );
}

export function getUnreadMessageCountForCitizen(
  messages: CivicMessage[],
  citizenDocId?: string | null
): number {
  if (!citizenDocId) return 0;
  return messages.reduce(
    (sum, m) => (isMessageUnreadForCitizen(m, citizenDocId) ? sum + 1 : sum),
    0
  );
}

export function getMessagesForCitizen(
  messages: CivicMessage[],
  citizenDocId?: string | null
): CivicMessage[] {
  if (!citizenDocId) return [];
  const target = citizenDocId.trim().toUpperCase();
  return messages.filter((m) => {
    const participants = (m.participants || []).map((id) =>
      (id || '').trim().toUpperCase()
    );
    if (participants.includes(target)) return true;
    return (
      (m.senderCitizenDocId || '').trim().toUpperCase() === target ||
      (m.recipientCitizenDocId || '').trim().toUpperCase() === target
    );
  });
}

export function sortMessagesAsc(list: CivicMessage[]): CivicMessage[] {
  return [...list].sort((a, b) => {
    const ta = a.createdAtIso || '';
    const tb = b.createdAtIso || '';
    if (ta !== tb) return ta.localeCompare(tb);
    return a.id.localeCompare(b.id);
  });
}

export function formatMessageTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatMessageDayOrTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function containsDisallowedMediaPayload(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('data:image/') || lower.includes('data:video/') || lower.includes('data:audio/') || lower.includes('data:application/octet-stream');
}

export function sanitizeSharedItem(raw: CivicMessageShare): CivicMessageShare {
  const out: CivicMessageShare = {
    itemType: raw.itemType,
    docId: raw.docId.trim().slice(0, 64),
    title: raw.title.trim().slice(0, 140),
  };
  if (raw.subtitle && raw.subtitle.trim()) {
    out.subtitle = raw.subtitle.trim().slice(0, 180);
  }
  if (raw.meta && raw.meta.trim()) {
    out.meta = raw.meta.trim().slice(0, 120);
  }
  return out;
}

export function sanitizeTxInfo(raw: CivicMessageTx): CivicMessageTx {
  const out: CivicMessageTx = {
    txId: raw.txId.trim().slice(0, 64),
    currency: raw.currency === 'MAT' ? 'MAT' : 'EMR',
    methodLabel: raw.methodLabel.trim().slice(0, 80),
    status: raw.status === 'Refunded' ? 'Refunded' : 'Completed',
  };
  if (typeof raw.amountEmr === 'number' && Number.isFinite(raw.amountEmr) && raw.amountEmr >= 0) {
    out.amountEmr = Number(raw.amountEmr.toFixed(2));
  }
  if (typeof raw.amountIon === 'number' && Number.isFinite(raw.amountIon) && raw.amountIon >= 0) {
    out.amountIon = Number(raw.amountIon.toFixed(2));
  }
  if (raw.fromBankDocId && raw.fromBankDocId.trim()) {
    out.fromBankDocId = raw.fromBankDocId.trim().slice(0, 40);
  }
  if (raw.toBankDocId && raw.toBankDocId.trim()) {
    out.toBankDocId = raw.toBankDocId.trim().slice(0, 40);
  }
  if (raw.billDocId && raw.billDocId.trim()) {
    out.billDocId = raw.billDocId.trim().slice(0, 40);
  }
  if (raw.note && raw.note.trim()) {
    out.note = raw.note.trim().slice(0, 180);
  }
  return out;
}

export function sanitizePhotoInfo(raw: CivicMessagePhoto): CivicMessagePhoto {
  const out: CivicMessagePhoto = {
    photoId: (raw.photoId || '').trim().slice(0, 80),
    fileName: (raw.fileName || 'photo.jpg').trim().slice(0, 120) || 'photo.jpg',
    mimeType: (raw.mimeType || 'image/jpeg').trim().slice(0, 80) || 'image/jpeg',
    sizeBytes:
      typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes) && raw.sizeBytes >= 0
        ? Math.min(Math.round(raw.sizeBytes), 10485760)
        : 0,
  };
  if (raw.sentAtIso && raw.sentAtIso.trim()) {
    out.sentAtIso = raw.sentAtIso.trim().slice(0, 40);
  }
  return out;
}

export function sanitizeMessageGroupForFirestore(
  input: Omit<CivicMessageGroup, 'id' | 'createdAt' | 'updatedAt'>
): Record<string, unknown> {
  const groupId = input.groupId.trim().slice(0, 40);
  const creatorCz = input.creatorCitizenDocId.trim().toUpperCase().slice(0, 40);
  const memberCitizenDocIds = normalizeCzList(
    [creatorCz, ...(input.memberCitizenDocIds || [])],
    30
  );
  const memberSet = new Set(memberCitizenDocIds);
  const adminCitizenDocIds = normalizeCzList(
    (input.adminCitizenDocIds || []).filter((id) =>
      memberSet.has((id || '').trim().toUpperCase())
    ),
    30
  );
  if (!adminCitizenDocIds.includes(creatorCz) && adminCitizenDocIds.length === 0) {
    adminCitizenDocIds.push(creatorCz);
  }
  const memberNames: Record<string, string> = {};
  if (input.memberNames) {
    for (const cz of memberCitizenDocIds) {
      const label = (input.memberNames[cz] || '').trim().slice(0, 80);
      if (label) memberNames[cz] = label;
    }
  }
  const payload: Record<string, unknown> = {
    groupId,
    name: input.name.trim().slice(0, 80) || 'Group Chat',
    creatorCitizenDocId: creatorCz,
    adminCitizenDocIds,
    memberCitizenDocIds,
    memberNames,
    createdAtIso: (input.createdAtIso || new Date().toISOString()).slice(0, 40),
  };
  if (input.description && input.description.trim()) {
    payload.description = input.description.trim().slice(0, 240);
  }
  if (input.lastMessageAtIso && input.lastMessageAtIso.trim()) {
    payload.lastMessageAtIso = input.lastMessageAtIso.trim().slice(0, 40);
  }
  if (input.lastMessagePreview && input.lastMessagePreview.trim()) {
    payload.lastMessagePreview = input.lastMessagePreview.trim().slice(0, 160);
  }
  return payload;
}

export function sanitizeMessageForFirestore(
  input: Omit<CivicMessage, 'id' | 'createdAt' | 'updatedAt'>
): Record<string, unknown> {
  const isGroup = input.threadType === 'group' && Boolean(input.groupId?.trim());
  const senderCz = input.senderCitizenDocId.trim().toUpperCase().slice(0, 40);
  const groupId = isGroup ? (input.groupId || '').trim().slice(0, 40) : undefined;
  const recipientCz = isGroup
    ? groupId!
    : input.recipientCitizenDocId.trim().toUpperCase().slice(0, 40);

  const participants = isGroup
    ? normalizeCzList([senderCz, ...(input.participants || [])], 30)
    : [senderCz, recipientCz].sort();

  const readByCitizenDocIds = normalizeCzList(
    [senderCz, ...(input.readByCitizenDocIds || [])],
    30
  );

  const payload: Record<string, unknown> = {
    threadId: isGroup ? groupId! : makeMessageThreadId(senderCz, recipientCz),
    threadType: isGroup ? 'group' : 'dm',
    participants,
    senderCitizenDocId: senderCz,
    senderUsername: (input.senderUsername || senderCz).trim().slice(0, 80),
    recipientCitizenDocId: recipientCz,
    recipientUsername: (input.recipientUsername || recipientCz).trim().slice(0, 80),
    kind: input.kind,
    readByRecipient: Boolean(input.readByRecipient),
    readByCitizenDocIds,
    createdAtIso: (input.createdAtIso || new Date().toISOString()).slice(0, 40),
  };
  if (isGroup && groupId) {
    payload.groupId = groupId;
  }

  if (input.encrypted && input.ciphertext && input.iv && input.wrappedKeys) {
    payload.encrypted = true;
    payload.encryptionMode = input.encryptionMode || 'cz';
    payload.encryptionLabel = input.encryptionLabel || 'Using Encryption';
    payload.ciphertext = input.ciphertext.slice(0, 12000);
    payload.iv = input.iv.slice(0, 64);
    payload.wrappedKeys = input.wrappedKeys;
    if (input.upgradeToPlusPending !== undefined) {
      payload.upgradeToPlusPending = Boolean(input.upgradeToPlusPending);
    }
    if (input.convertedToPlusAtIso && input.convertedToPlusAtIso.trim()) {
      payload.convertedToPlusAtIso = input.convertedToPlusAtIso.trim().slice(0, 40);
    }
  } else {
    payload.encrypted = false;
    payload.encryptionMode = 'none';
    payload.encryptionLabel = 'Plain Text';
    if (input.text && input.text.trim()) {
      payload.text = input.text.trim().slice(0, 1500);
    }
    if (input.sharedItem) {
      payload.sharedItem = sanitizeSharedItem(input.sharedItem);
    }
    if (input.txInfo) {
      payload.txInfo = sanitizeTxInfo(input.txInfo);
    }
    if (input.photoInfo) {
      payload.photoInfo = sanitizePhotoInfo(input.photoInfo);
    }
  }

  if (input.readAt && input.readAt.trim()) {
    payload.readAt = input.readAt.trim().slice(0, 40);
  }
  return payload;
}

export interface SendPlayerTxMessageParams {
  upsertDoc: (
    subcollection: string,
    id: string,
    data: Record<string, unknown>,
    isCreate?: boolean
  ) => Promise<void>;
  senderCitizenDocId?: string | null;
  senderUsername?: string | null;
  recipientCitizenDocId?: string | null;
  recipientUsername?: string | null;
  /** Skip automatically if either bank account is a Business account. */
  isSenderBusinessAccount?: boolean;
  isRecipientBusiness?: boolean;
  txId: string;
  currency: 'EMR' | 'MAT';
  amountEmr?: number;
  amountIon?: number;
  methodLabel: string;
  fromBankDocId?: string;
  toBankDocId?: string;
  billDocId?: string;
  note?: string;
  timestamp?: string;
  /** Optional citizens list so the receipt message is encrypted automatically if keys exist. */
  citizens?: Citizen[];
}

/**
 * Automatically posts a GPay-style transaction receipt bubble into the 1-on-1
 * message thread when a completed transfer is strictly personal-to-personal
 * between two distinct citizens. Never throws so a messaging issue cannot break
 * an already completed payment.
 */
export async function sendPlayerTxMessage(
  params: SendPlayerTxMessageParams
): Promise<boolean> {
  const fromCz = (params.senderCitizenDocId || '').trim();
  const toCz = (params.recipientCitizenDocId || '').trim();
  if (!fromCz || !toCz) return false;
  if (fromCz.toUpperCase() === toCz.toUpperCase()) return false;
  if (params.isSenderBusinessAccount || params.isRecipientBusiness) return false;

  const createdAtIso = params.timestamp || new Date().toISOString();
  const txInfo = sanitizeTxInfo({
    txId: params.txId,
    currency: params.currency,
    amountEmr: params.amountEmr,
    amountIon: params.amountIon,
    methodLabel: params.methodLabel,
    fromBankDocId: params.fromBankDocId,
    toBankDocId: params.toBankDocId,
    billDocId: params.billDocId,
    status: 'Completed',
    note: params.note,
  });

  const amountSummary =
    txInfo.currency === 'MAT'
      ? `${(txInfo.amountIon ?? 0).toFixed(1)} ION`
      : `${(txInfo.amountEmr ?? 0).toLocaleString()} EMR`;

  const fromUpper = fromCz.toUpperCase();
  const toUpper = toCz.toUpperCase();
  const noteText = params.note?.trim()
    ? params.note.trim().slice(0, 180)
    : `Paid ${amountSummary} (${txInfo.txId})`;

  let encryptedEnv: Awaited<ReturnType<typeof encryptMessageEnvelope>> = null;
  if (params.citizens && params.citizens.length > 0) {
    const senderObj = params.citizens.find((c) => c.docId.trim().toUpperCase() === fromUpper);
    const recipientObj = params.citizens.find((c) => c.docId.trim().toUpperCase() === toUpper);
    if (senderObj && recipientObj) {
      const senderMode =
        loadLocalPreferredEncMode(fromUpper) || senderObj.chatEncryptionMode || 'cz';
      if (senderMode !== 'none') {
        let senderCzPub = senderObj.chatCzPublicKeyJwk;
        let recipientCzPub = recipientObj.chatCzPublicKeyJwk;
        if (!senderCzPub) {
          senderCzPub =
            (await preProvisionCzPublicKeyForRecipient({
              targetCitizen: senderObj,
              upsertDoc: params.upsertDoc,
            })) || undefined;
        }
        if (!recipientCzPub) {
          recipientCzPub =
            (await preProvisionCzPublicKeyForRecipient({
              targetCitizen: recipientObj,
              upsertDoc: params.upsertDoc,
            })) || undefined;
        }
        const canEncryptBoth =
          Boolean(
            senderCzPub ||
              senderObj.chatDevicePublicKeyJwk ||
              (senderObj.chatDeviceKeys && senderObj.chatDeviceKeys.length > 0)
          ) &&
          Boolean(
            recipientCzPub ||
              recipientObj.chatDevicePublicKeyJwk ||
              (recipientObj.chatDeviceKeys && recipientObj.chatDeviceKeys.length > 0)
          );
        if (canEncryptBoth) {
          try {
            encryptedEnv = await encryptMessageEnvelope({
              payload: { text: noteText, txInfo },
              senderMode,
              recipients: [
                {
                  czDocId: fromUpper,
                  czPublicKeyJwk: senderCzPub,
                  devicePublicKeyJwk: senderObj.chatDevicePublicKeyJwk,
                  deviceKeys: senderObj.chatDeviceKeys,
                  preferredMode: senderMode,
                },
                {
                  czDocId: toUpper,
                  czPublicKeyJwk: recipientCzPub,
                  devicePublicKeyJwk: recipientObj.chatDevicePublicKeyJwk,
                  deviceKeys: recipientObj.chatDeviceKeys,
                  preferredMode: recipientObj.chatEncryptionMode || 'cz',
                },
              ],
            });
            if (encryptedEnv && encryptedEnv.skippedCitizenDocIds.length > 0) {
              encryptedEnv = null;
            }
          } catch {
            encryptedEnv = null;
          }
        }
      }
    }
  }

  const payload = sanitizeMessageForFirestore(
    encryptedEnv
      ? {
          threadId: makeMessageThreadId(fromUpper, toUpper),
          threadType: 'dm',
          participants: [fromUpper, toUpper].sort(),
          senderCitizenDocId: fromUpper,
          senderUsername: params.senderUsername || fromUpper,
          recipientCitizenDocId: toUpper,
          recipientUsername: params.recipientUsername || toUpper,
          kind: 'tx_receipt',
          encrypted: true,
          encryptionMode: encryptedEnv.encryptionMode,
          encryptionLabel: encryptedEnv.encryptionLabel,
          ciphertext: encryptedEnv.ciphertext,
          iv: encryptedEnv.iv,
          wrappedKeys: encryptedEnv.wrappedKeys,
          upgradeToPlusPending: encryptedEnv.upgradeToPlusPending,
          readByRecipient: false,
          readByCitizenDocIds: [fromUpper],
          createdAtIso,
        }
      : {
          threadId: makeMessageThreadId(fromUpper, toUpper),
          threadType: 'dm',
          participants: [fromUpper, toUpper].sort(),
          senderCitizenDocId: fromUpper,
          senderUsername: params.senderUsername || fromUpper,
          recipientCitizenDocId: toUpper,
          recipientUsername: params.recipientUsername || toUpper,
          kind: 'tx_receipt',
          encrypted: false,
          encryptionMode: 'none',
          encryptionLabel: 'Plain Text',
          text: noteText,
          txInfo,
          readByRecipient: false,
          readByCitizenDocIds: [fromUpper],
          createdAtIso,
        }
  );

  try {
    await params.upsertDoc('messages', makeMessageDocId(), payload, true);
    return true;
  } catch {
    return false;
  }
}
