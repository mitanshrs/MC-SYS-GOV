import {
  Citizen,
  FinanceRecord,
  LegalDocLinkedDoc,
  LegalDocLinkedType,
  LegalDocLinkSymbol,
  LegalDocOwnerType,
  LegalDocPartyType,
  LegalDocRecord,
  LegalDocSigner,
  LegalDocStatus,
  LegalDocValidityMode,
  LegalDocWildcardMode,
  LegalDocWildcardRule,
  Plot,
  TransactionBill,
  TransitPass,
} from '../types/civic';

export const DISPUTE_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
export const ESIGN_UNDO_WINDOW_MS = 60 * 60 * 1000; // 1 hour to undo E-Sign
export const PHYSICAL_APPROVAL_UNDO_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours to undo physical doc approval

export const LINK_SYMBOL_META: Record<
  LegalDocLinkSymbol,
  {
    symbol: LegalDocLinkSymbol;
    shortLabel: string;
    label: string;
    hint: string;
    requiresDocId: boolean;
    badgeClass: string;
  }
> = {
  '-': {
    symbol: '-',
    shortLabel: '- Only This',
    label: '- · Only That Doc',
    hint: 'Links only this exact document with normal agreement access.',
    requiresDocId: true,
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  '*': {
    symbol: '*',
    shortLabel: '* Connected Only',
    label: '* · No Access (Connected Only)',
    hint: 'Connected / referenced only — no access is granted to it.',
    requiresDocId: true,
    badgeClass: 'bg-purple-50 text-purple-900 border-purple-300',
  },
  '*#': {
    symbol: '*#',
    shortLabel: '*# All Now',
    label: '*# · All Matching As Of Now',
    hint: 'Recorded as one entry covering all matching docs of this type right now (no Doc ID required).',
    requiresDocId: false,
    badgeClass: 'bg-blue-50 text-blue-900 border-blue-300',
  },
  '*-#': {
    symbol: '*-#',
    shortLabel: '*-# Now + Future',
    label: '*-# · All Now + Future',
    hint: 'Recorded as one entry covering all matching docs now and any created in the future (no Doc ID required).',
    requiresDocId: false,
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  },
  '*&_': {
    symbol: '*&_',
    shortLabel: '*&_ Everything Linked',
    label: '*&_ · Everything Linked To Doc',
    hint: 'Recorded as one entry covering everything linked to the selected Doc ID (also written *&#).',
    requiresDocId: true,
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
};

export const LINK_ID_TYPE_CODES: {
  code: string;
  docType: LegalDocLinkedType;
  label: string;
}[] = [
  { code: 'BK', docType: 'BankAccount', label: 'BK · Bank Account' },
  { code: 'CZ', docType: 'CZ', label: 'CZ · Citizen ID' },
  { code: 'PL', docType: 'Plot', label: 'PL · Property / Plot' },
  { code: 'BZ', docType: 'Business', label: 'BZ · Business / Merchant' },
  { code: 'TX', docType: 'Transaction', label: 'TX · Bank Transaction' },
  { code: 'BL', docType: 'Bill', label: 'BL · Bill / Receipt' },
  { code: 'CD', docType: 'Card', label: 'CD · Bank Card' },
  { code: 'PS', docType: 'Pass', label: 'PS · Transit Pass' },
  { code: 'GO', docType: 'Gov', label: 'GO · Gov Office / Approval' },
  { code: 'OT', docType: 'Other', label: 'OT · Other Document' },
];

export function formatValidityDisplay(
  doc: Pick<LegalDocRecord, 'validityMode' | 'validityValue'>
): string {
  const mode: LegalDocValidityMode = doc.validityMode || 'none';
  const val = (doc.validityValue || '').trim();
  if (mode === 'date') {
    return val ? `Valid until ${val}` : 'Date not set';
  }
  if (mode === 'text') {
    return val ? `Valid: ${val}` : 'Condition not set';
  }
  return 'No expiry (None)';
}

function formatRemainingShort(ms: number): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export const STOP_DELAY_PRESETS: { label: string; minutes: number }[] = [
  { label: 'Immediate (0 min)', minutes: 0 },
  { label: '30 minutes', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '6 hours', minutes: 360 },
  { label: '24 hours (1 day)', minutes: 1440 },
  { label: '3 days', minutes: 4320 },
  { label: '7 days', minutes: 10080 },
];

export const DEFAULT_STOP_DELAY_MINUTES = 60;
export const MAX_STOP_DELAY_MINUTES = 525600; // 1 year cap

export function formatStopDelayLabel(minutes?: number): string {
  const mins = typeof minutes === 'number' && Number.isFinite(minutes)
    ? Math.max(0, Math.round(minutes))
    : DEFAULT_STOP_DELAY_MINUTES;
  if (mins === 0) return 'Immediate (0 min)';
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const rem = mins % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours > 0) parts.push(`${hours} hr${hours === 1 ? '' : 's'}`);
  if (rem > 0) parts.push(`${rem} min`);
  return parts.join(' ');
}

export interface LegalDocStopInfo {
  state: 'none' | 'stopping' | 'stopped';
  canStopManually: boolean;
  cannotStopReason: string;
  delayMinutes: number;
  requestedAt: string;
  effectiveAt: string;
  remainingMs: number;
  label: string;
}

export function isDateDocExpired(
  doc: Pick<LegalDocRecord, 'validityMode' | 'validityValue'>,
  nowMs: number = Date.now()
): boolean {
  if (doc.validityMode !== 'date' || !doc.validityValue?.trim()) return false;
  const endMs = Date.parse(`${doc.validityValue.trim()}T23:59:59.999`);
  return Number.isFinite(endMs) && nowMs > endMs;
}

export function getLegalDocStopEligibility(
  doc: Pick<LegalDocRecord, 'validityMode' | 'textCanBeStopped' | 'conditionCompleted'>
): { canStopManually: boolean; reason: string } {
  const mode: LegalDocValidityMode = doc.validityMode || 'none';
  if (mode === 'date') {
    return {
      canStopManually: false,
      reason: 'Exact-date docs cannot be stopped manually — they stay in force until the end date.',
    };
  }
  if (mode === 'text') {
    if (doc.conditionCompleted) {
      return {
        canStopManually: false,
        reason: 'Condition already marked completed by the selected CZ.',
      };
    }
    if (!doc.textCanBeStopped) {
      return {
        canStopManually: false,
        reason: 'Non-stoppable text doc — access stops only when the selected CZ marks the condition completed.',
      };
    }
    return { canStopManually: true, reason: '' };
  }
  return { canStopManually: true, reason: '' };
}

export function getLegalDocStopStatus(
  doc: LegalDocRecord,
  nowMs: number = Date.now()
): LegalDocStopInfo {
  const delayMinutes =
    typeof doc.stopDelayMinutes === 'number' && Number.isFinite(doc.stopDelayMinutes)
      ? Math.max(0, Math.min(MAX_STOP_DELAY_MINUTES, Math.round(doc.stopDelayMinutes)))
      : DEFAULT_STOP_DELAY_MINUTES;
  const elig = getLegalDocStopEligibility(doc);

  if (doc.conditionCompleted) {
    return {
      state: 'stopped',
      canStopManually: false,
      cannotStopReason: 'Condition marked completed.',
      delayMinutes,
      requestedAt: doc.conditionCompletedAt || '',
      effectiveAt: doc.conditionCompletedAt || '',
      remainingMs: 0,
      label: `INVALID · Condition Completed by ${doc.completionApproverUsername || doc.completionApproverCitizenDocId || 'Selected CZ'}`,
    };
  }

  if (isDateDocExpired(doc, nowMs)) {
    return {
      state: 'stopped',
      canStopManually: false,
      cannotStopReason: 'End date reached.',
      delayMinutes,
      requestedAt: '',
      effectiveAt: `${doc.validityValue}T23:59:59.999`,
      remainingMs: 0,
      label: `INVALID · End date (${doc.validityValue}) reached`,
    };
  }

  if (doc.status === 'Revoked') {
    return {
      state: 'stopped',
      canStopManually: false,
      cannotStopReason: 'Already stopped.',
      delayMinutes,
      requestedAt: doc.stopRequestedAt || '',
      effectiveAt: doc.stopEffectiveAt || '',
      remainingMs: 0,
      label: doc.stopEffectiveAt
        ? 'INVALID · Stopped after wait timer'
        : 'INVALID · Stopped / Revoked',
    };
  }

  if (!doc.stopEffectiveAt) {
    return {
      state: 'none',
      canStopManually: elig.canStopManually,
      cannotStopReason: elig.reason,
      delayMinutes,
      requestedAt: '',
      effectiveAt: '',
      remainingMs: 0,
      label: elig.canStopManually
        ? `Stop wait time: ${formatStopDelayLabel(delayMinutes)}`
        : elig.reason,
    };
  }

  const effMs = Date.parse(doc.stopEffectiveAt);
  if (!Number.isFinite(effMs)) {
    return {
      state: 'none',
      canStopManually: elig.canStopManually,
      cannotStopReason: elig.reason,
      delayMinutes,
      requestedAt: doc.stopRequestedAt || '',
      effectiveAt: '',
      remainingMs: 0,
      label: elig.canStopManually
        ? `Stop wait time: ${formatStopDelayLabel(delayMinutes)}`
        : elig.reason,
    };
  }

  const remainingMs = Math.max(0, effMs - nowMs);
  if (remainingMs <= 0) {
    return {
      state: 'stopped',
      canStopManually: false,
      cannotStopReason: 'Stop wait time completed.',
      delayMinutes,
      requestedAt: doc.stopRequestedAt || '',
      effectiveAt: doc.stopEffectiveAt,
      remainingMs: 0,
      label: 'INVALID · Stop wait time completed',
    };
  }

  return {
    state: 'stopping',
    canStopManually: elig.canStopManually,
    cannotStopReason: elig.reason,
    delayMinutes,
    requestedAt: doc.stopRequestedAt || '',
    effectiveAt: doc.stopEffectiveAt,
    remainingMs,
    label: `Stopping · INVALID in ${formatRemainingShort(remainingMs)}`,
  };
}

export function getESignUndoWindow(
  signer: LegalDocSigner,
  nowMs: number = Date.now()
): { canUndo: boolean; expiresAt: string; remainingMs: number; label: string } {
  if (!signer.signed || !signer.signedAt || signer.signedVia === 'physical_book') {
    return { canUndo: false, expiresAt: '', remainingMs: 0, label: '' };
  }
  const signedMs = Date.parse(signer.signedAt);
  if (!Number.isFinite(signedMs)) {
    return { canUndo: false, expiresAt: '', remainingMs: 0, label: '' };
  }
  const expiresMs = signedMs + ESIGN_UNDO_WINDOW_MS;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  if (remainingMs <= 0) {
    return {
      canUndo: false,
      expiresAt: new Date(expiresMs).toISOString(),
      remainingMs: 0,
      label: '1h sign undo window closed',
    };
  }
  return {
    canUndo: true,
    expiresAt: new Date(expiresMs).toISOString(),
    remainingMs,
    label: `Undo sign · ${formatRemainingShort(remainingMs)} left`,
  };
}

export function getPhysicalApprovalUndoWindow(
  linkedDoc: LegalDocLinkedDoc,
  nowMs: number = Date.now()
): { canUndo: boolean; expiresAt: string; remainingMs: number; label: string } {
  if ((!linkedDoc.verified && linkedDoc.verifiedStatus !== 'Verified') || !linkedDoc.verifiedAt) {
    return { canUndo: false, expiresAt: '', remainingMs: 0, label: '' };
  }
  const verifiedMs = Date.parse(linkedDoc.verifiedAt);
  if (!Number.isFinite(verifiedMs)) {
    return { canUndo: false, expiresAt: '', remainingMs: 0, label: '' };
  }
  const expiresMs = verifiedMs + PHYSICAL_APPROVAL_UNDO_WINDOW_MS;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  if (remainingMs <= 0) {
    return {
      canUndo: false,
      expiresAt: new Date(expiresMs).toISOString(),
      remainingMs: 0,
      label: '2h approval undo window closed',
    };
  }
  return {
    canUndo: true,
    expiresAt: new Date(expiresMs).toISOString(),
    remainingMs,
    label: `Undo approval · ${formatRemainingShort(remainingMs)} left`,
  };
}

export interface PhysicalDisputeWindowInfo {
  isOpen: boolean;
  hasAnchor: boolean;
  anchorIso: string;
  expiresAt: string;
  remainingMs: number;
  label: string;
}

function toIsoStringSafe(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
  }
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      const d = maybeTs.toDate();
      return d && Number.isFinite(d.getTime()) ? d.toISOString() : '';
    }
    if (typeof maybeTs.seconds === 'number') {
      return new Date(maybeTs.seconds * 1000).toISOString();
    }
  }
  return '';
}

/**
 * Returns the 3-day (72h) signer dispute window for a Physical Sign document.
 * Anchored to immutable `enteredInSystemAt` (falling back to `createdAt` for legacy records).
 */
export function getPhysicalDisputeWindow(
  doc: LegalDocRecord,
  nowMs: number = Date.now()
): PhysicalDisputeWindowInfo {
  const anchorIso = doc.enteredInSystemAt || toIsoStringSafe(doc.createdAt);
  if (!anchorIso) {
    return {
      isOpen: false,
      hasAnchor: false,
      anchorIso: '',
      expiresAt: '',
      remainingMs: 0,
      label: 'Dispute window starts once entered in system',
    };
  }
  const anchorMs = Date.parse(anchorIso);
  if (!Number.isFinite(anchorMs)) {
    return {
      isOpen: false,
      hasAnchor: false,
      anchorIso: '',
      expiresAt: '',
      remainingMs: 0,
      label: 'Invalid entry timestamp',
    };
  }
  const expiresMs = anchorMs + DISPUTE_WINDOW_MS;
  const remainingMs = Math.max(0, expiresMs - nowMs);
  const isOpen = remainingMs > 0;
  const expiresAt = new Date(expiresMs).toISOString();

  if (!isOpen) {
    return {
      isOpen: false,
      hasAnchor: true,
      anchorIso,
      expiresAt,
      remainingMs: 0,
      label: '3-day dispute window closed',
    };
  }

  const totalMinutes = Math.ceil(remainingMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (days === 0) parts.push(`${minutes}m`);

  return {
    isOpen: true,
    hasAnchor: true,
    anchorIso,
    expiresAt,
    remainingMs,
    label: `Dispute window open · ${parts.join(' ')} left`,
  };
}

/**
 * Compares what a signer enters in their CZ App against the transcribed physical book words.
 * Mismatches NEVER label the signature as "Fake" — they only flag the document as Not Validated / Verification Pending.
 */
export function compareCzSignPreCheck(
  enteredWords: string,
  recordedBookWords: string
): 'Matched' | 'Mismatch_Flagged' {
  const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();
  const a = norm(enteredWords);
  const b = norm(recordedBookWords);
  if (!a || !b) return 'Mismatch_Flagged';
  return a === b ? 'Matched' : 'Mismatch_Flagged';
}

/**
 * Strict exact full Doc ID lookup ONLY.
 * Returns null for empty queries, partial prefixes, or non-matching IDs so documents cannot be browsed or discovered otherwise.
 */
export function findLegalDocByExactId(
  legalDocs: LegalDocRecord[],
  rawQuery: string
): LegalDocRecord | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return null;
  return (
    legalDocs.find((d) => (d.docId || '').trim().toLowerCase() === q) || null
  );
}

export type LegalDocPortalMode = 'cz_app' | 'gov_office' | 'business';

export const LEGAL_DOC_PARTY_META: Record<
  LegalDocPartyType,
  { label: string; shortLabel: string; minSigners: number; maxSigners: number; hint: string }
> = {
  one_side: {
    label: 'One Side',
    shortLabel: '1-Side',
    minSigners: 1,
    maxSigners: 1,
    hint: 'Only 1 person needs to sign (e.g., granting permission or a gift).',
  },
  two_side: {
    label: 'Two Side',
    shortLabel: '2-Side',
    minSigners: 2,
    maxSigners: 2,
    hint: '2 people must sign (e.g., agreement between two parties).',
  },
  multiple: {
    label: 'Multiple (Group)',
    shortLabel: 'Multi',
    minSigners: 2,
    maxSigners: 30,
    hint: 'Multiple people / group members must all sign it.',
  },
};

export interface ValidityCheckItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface LegalDocValidityReport {
  isFullyValid: boolean;
  computedStatus: LegalDocStatus;
  checks: ValidityCheckItem[];
  missingCount: number;
  signedCount: number;
  totalSigners: number;
  verifiedDocsCount: number;
  totalLinkedDocs: number;
  hasDeclinedVerification: boolean;
  hasDisputedSigner: boolean;
  hasSignMismatchFlag: boolean;
}

/**
 * Evaluates every single rule required for a Legal Doc to become Fully Valid:
 *
 * Physical Sign (stays INVALID until ALL 6 are satisfied):
 *  1. Has a Doc ID (entered when physical document is completed)
 *  2. All info entered in the online page by a Gov Worker in a Gov Office Building (GO)
 *  3. Exact letters entered from the signing page
 *  4. List of all linked documents (CZ IDs of signatures, property, business, tx, etc.)
 *  5. Creator legal doc ID, creator ID, and creator Doc APR ID
 *  6. Verified by the owners of ALL linked documents (citizen, business, or Gov Office)
 *
 * E-Sign:
 *  - All required signers must sign electronically via the CZ App ONLY
 *  - All linked documents (if any) must be verified by their respective owners
 */
export function evaluateLegalDocValidity(
  doc: LegalDocRecord,
  nowMs: number = Date.now()
): LegalDocValidityReport {
  const hasDeclined = (doc.linkedDocs || []).some(
    (ld) => ld.verifiedStatus === 'Declined'
  );
  const hasDisputedSigner = (doc.requiredSigners || []).some(
    (s) => Boolean(s.disputedBySigner)
  );
  const hasSignMismatchFlag = (doc.requiredSigners || []).some(
    (s) => s.czSignCheckStatus === 'Mismatch_Flagged'
  );
  const signedCount = (doc.requiredSigners || []).filter((s) => s.signed).length;
  const totalSigners = (doc.requiredSigners || []).length;
  const verifiedDocsCount = (doc.linkedDocs || []).filter(
    (ld) => ld.verified || ld.verifiedStatus === 'Verified'
  ).length;
  const totalLinkedDocs = (doc.linkedDocs || []).length;

  const allSigned = totalSigners > 0 && signedCount === totalSigners;
  const allLinkedVerified = totalLinkedDocs > 0
    ? verifiedDocsCount === totalLinkedDocs
    : doc.signMode === 'e_sign';

  const stopInfo = getLegalDocStopStatus(doc, nowMs);
  if (doc.status === 'Revoked' || stopInfo.state === 'stopped') {
    return {
      isFullyValid: false,
      computedStatus: 'Revoked',
      checks: [],
      missingCount: 1,
      signedCount,
      totalSigners,
      verifiedDocsCount,
      totalLinkedDocs,
      hasDeclinedVerification: hasDeclined,
      hasDisputedSigner,
      hasSignMismatchFlag,
    };
  }

  if (doc.signMode === 'physical') {
    const hasDocId = Boolean(doc.docId && doc.docId.trim().length >= 2);
    const hasGovOfficeEntry = Boolean(
      doc.enteredByGovWorker &&
        (doc.govBuildingDocId || doc.govBuildingId || doc.govBuildingName) &&
        doc.title.trim().length > 0 &&
        doc.info.trim().length > 0
    );
    const signersList = doc.requiredSigners || [];
    const signersWithExactWords = signersList.filter(
      (s) => Boolean(s.exactSignWords && s.exactSignWords.trim().length > 0)
    ).length;
    const hasPageLetters = Boolean(
      doc.exactPageLetters && doc.exactPageLetters.trim().length > 0
    );
    const hasExactLetters =
      signersList.length > 0
        ? signersWithExactWords === signersList.length
        : hasPageLetters;
    const hasLinkedDocs = totalLinkedDocs > 0;
    const hasCreatorInfo = Boolean(
      doc.creatorId &&
        doc.creatorId.trim().length > 0 &&
        doc.creatorLegalDocId &&
        doc.creatorLegalDocId.trim().length > 0 &&
        doc.creatorDocAprId &&
        doc.creatorDocAprId.trim().length > 0
    );
    const allOwnersVerified = hasLinkedDocs && verifiedDocsCount === totalLinkedDocs;

    const checks: ValidityCheckItem[] = [
      {
        key: 'doc_id',
        label: '1. Completed Doc ID entered',
        passed: hasDocId,
        detail: hasDocId ? doc.docId : 'Missing — enter Doc ID once physical page is completed',
      },
      {
        key: 'gov_office',
        label: '2. Entered online by Gov Worker in Gov Office Building',
        passed: hasGovOfficeEntry,
        detail: hasGovOfficeEntry
          ? `${doc.govBuildingDocId || doc.govBuildingName || 'Gov Office'} (${doc.madeByMark})`
          : 'Must be entered by a Gov Worker attached to a Gov Office Building (GO)',
      },
      {
        key: 'exact_letters',
        label: '3. Exact words entered in physical book (each person’s sign)',
        passed: hasExactLetters,
        detail:
          signersList.length > 0
            ? hasExactLetters
              ? `${signersWithExactWords} / ${signersList.length} signer${signersList.length === 1 ? '' : 's'} exact book words recorded${hasPageLetters ? ' · page text also recorded' : ''}`
              : `${signersWithExactWords} / ${signersList.length} signer${signersList.length === 1 ? '' : 's'} recorded — enter exact physical book words in each person's sign row`
            : hasPageLetters
              ? `${doc.exactPageLetters!.trim().length} characters recorded verbatim (add signers to record each person's sign words)`
              : 'Add each signer with the exact words entered in their sign section of the physical book',
      },
      {
        key: 'linked_docs',
        label: '4. All linked docs listed',
        passed: hasLinkedDocs,
        detail: hasLinkedDocs
          ? `${totalLinkedDocs} linked doc${totalLinkedDocs === 1 ? '' : 's'} attached`
          : 'Add at least 1 linked doc (CZ signer IDs, property, business, transaction, etc.)',
      },
      {
        key: 'creator_ids',
        label: '5. Creator Legal Doc ID, Creator ID & Doc APR ID',
        passed: hasCreatorInfo,
        detail: hasCreatorInfo
          ? `Creator: ${doc.creatorId} · Legal Ref: ${doc.creatorLegalDocId} · APR: ${doc.creatorDocAprId}`
          : 'Requires Creator ID, Creator Legal Doc ID, and Creator Doc APR ID',
      },
      {
        key: 'owner_verifications',
        label: '6. Verified by owners of ALL linked docs',
        passed: allOwnersVerified,
        detail: hasLinkedDocs
          ? `${verifiedDocsCount} / ${totalLinkedDocs} linked doc owner${totalLinkedDocs === 1 ? '' : 's'} verified`
          : 'Waiting for linked docs to be listed and verified',
      },
    ];

    if (hasDisputedSigner) {
      checks.push({
        key: 'signer_dispute',
        label: 'No signer disputes ("Not My Sign" 3-day check)',
        passed: false,
        detail: 'A listed signer disputed this physical sign within the 3-day window ("Not My Sign").',
      });
    }

    if (hasSignMismatchFlag) {
      checks.push({
        key: 'cz_precheck',
        label: 'CZ App sign pre-check status',
        passed: false,
        detail:
          'CZ App sign check mismatch — Not Validated / Verification Pending (flagged for manual verification).',
      });
    }

    const coreMissingCount = checks.slice(0, 6).filter((c) => !c.passed).length;
    const missingCount = checks.filter((c) => !c.passed).length;
    const items1to5Done = checks.slice(0, 5).every((c) => c.passed);

    let computedStatus: LegalDocStatus;
    if (hasDeclined || hasDisputedSigner) {
      computedStatus = 'Declined';
    } else if (hasSignMismatchFlag) {
      computedStatus = 'Pending_Verification';
    } else if (coreMissingCount === 0 && missingCount === 0) {
      computedStatus = 'Valid';
    } else if (items1to5Done) {
      computedStatus = 'Pending_Verification';
    } else {
      computedStatus = 'Invalid_Incomplete';
    }

    return {
      isFullyValid: computedStatus === 'Valid',
      computedStatus,
      checks,
      missingCount,
      signedCount,
      totalSigners,
      verifiedDocsCount,
      totalLinkedDocs,
      hasDeclinedVerification: hasDeclined,
      hasDisputedSigner,
      hasSignMismatchFlag,
    };
  }

  // E-Sign document checks
  const hasDocId = Boolean(doc.docId && doc.docId.trim().length >= 2);
  const checks: ValidityCheckItem[] = [
    {
      key: 'doc_id',
      label: 'E-Sign Doc ID issued',
      passed: hasDocId,
      detail: hasDocId ? doc.docId : 'Missing Doc ID',
    },
    {
      key: 'e_signatures',
      label: 'All required CZ App e-signatures collected',
      passed: allSigned,
      detail: `${signedCount} / ${totalSigners} signer${totalSigners === 1 ? '' : 's'} signed via CZ App`,
    },
    {
      key: 'linked_verifications',
      label:
        totalLinkedDocs > 0
          ? 'All linked doc owners verified'
          : 'Linked doc owner verifications (none attached)',
      passed: allLinkedVerified,
      detail:
        totalLinkedDocs > 0
          ? `${verifiedDocsCount} / ${totalLinkedDocs} linked doc${totalLinkedDocs === 1 ? '' : 's'} verified`
          : 'Optional for standalone E-Sign docs',
    },
  ];

  const missingCount = checks.filter((c) => !c.passed).length;
  let computedStatus: LegalDocStatus;
  if (hasDeclined) {
    computedStatus = 'Declined';
  } else if (missingCount === 0) {
    computedStatus = 'Valid';
  } else if (!allSigned) {
    computedStatus = 'Pending_Signatures';
  } else {
    computedStatus = 'Pending_Verification';
  }

  return {
    isFullyValid: computedStatus === 'Valid',
    computedStatus,
    checks,
    missingCount,
    signedCount,
    totalSigners,
    verifiedDocsCount,
    totalLinkedDocs,
    hasDeclinedVerification: hasDeclined,
    hasDisputedSigner,
    hasSignMismatchFlag,
  };
}

/**
 * E-Sign signatures are STRICTLY allowed ONLY inside the CZ App by the matching citizen!
 * Never through Gov Worker Terminal, never through Bank App, never through Merchant Hub.
 */
export function canSignerESignHere(params: {
  doc: LegalDocRecord;
  portalMode: LegalDocPortalMode;
  activeCitizen?: Citizen | null;
}): LegalDocSigner | null {
  const { doc, portalMode, activeCitizen } = params;
  if (doc.signMode !== 'e_sign') return null;
  if (doc.status === 'Revoked' || doc.status === 'Declined') return null;
  if (getLegalDocStopStatus(doc).state === 'stopped') return null;
  if (portalMode !== 'cz_app' || !activeCitizen) return null;
  const match = (doc.requiredSigners || []).find(
    (s) => s.citizenDocId === activeCitizen.docId && !s.signed
  );
  return match || null;
}

/**
 * Checks whether the current portal user owns a given linked doc (ignoring whether it is already verified).
 */
export function isLinkedDocOwnerHere(params: {
  linkedDoc: LegalDocLinkedDoc;
  portalMode: LegalDocPortalMode;
  activeCitizen?: Citizen | null;
  scopedMerchant?: FinanceRecord | null;
  merchants: FinanceRecord[];
  isGovOperator: boolean;
}): boolean {
  const { linkedDoc, portalMode, activeCitizen, scopedMerchant, merchants, isGovOperator } = params;

  if (linkedDoc.ownerType === 'government') {
    return portalMode === 'gov_office' && isGovOperator;
  }

  if (linkedDoc.ownerType === 'business') {
    if (portalMode === 'business' && scopedMerchant) {
      return (
        !linkedDoc.ownerMerchantDocId ||
        linkedDoc.ownerMerchantDocId === scopedMerchant.docId
      );
    }
    if (portalMode === 'cz_app' && activeCitizen) {
      if (linkedDoc.ownerCitizenDocId && linkedDoc.ownerCitizenDocId === activeCitizen.docId) {
        return true;
      }
      if (linkedDoc.ownerMerchantDocId) {
        const mr = merchants.find((m) => m.docId === linkedDoc.ownerMerchantDocId);
        if (mr) {
          return (
            mr.citizenDocId === activeCitizen.docId ||
            (mr.managerCitizenDocIds || []).includes(activeCitizen.docId)
          );
        }
      }
    }
    return false;
  }

  // citizen-owned linked doc
  if (portalMode === 'cz_app' && activeCitizen) {
    return linkedDoc.ownerCitizenDocId === activeCitizen.docId;
  }
  return false;
}

/**
 * Checks whether the current portal user owns a given linked doc and can verify it.
 */
export function canVerifyLinkedDocHere(params: {
  linkedDoc: LegalDocLinkedDoc;
  portalMode: LegalDocPortalMode;
  activeCitizen?: Citizen | null;
  scopedMerchant?: FinanceRecord | null;
  merchants: FinanceRecord[];
  isGovOperator: boolean;
}): boolean {
  if (params.linkedDoc.verified || params.linkedDoc.verifiedStatus === 'Verified') return false;
  return isLinkedDocOwnerHere(params);
}

/**
 * Checks whether the current portal user can undo their Physical Sign linked-doc approval within 2 hours.
 * Undoing approval only resets verification back to Pending — it never revokes access or the whole doc.
 */
export function canUndoPhysicalApprovalHere(params: {
  doc: LegalDocRecord;
  linkedDoc: LegalDocLinkedDoc;
  portalMode: LegalDocPortalMode;
  activeCitizen?: Citizen | null;
  scopedMerchant?: FinanceRecord | null;
  merchants: FinanceRecord[];
  isGovOperator: boolean;
  nowMs?: number;
}): boolean {
  const { doc, linkedDoc, nowMs } = params;
  if (doc.signMode !== 'physical' || doc.status === 'Revoked') return false;
  if (!isLinkedDocOwnerHere(params)) return false;
  return getPhysicalApprovalUndoWindow(linkedDoc, nowMs).canUndo;
}

export function getCitizenPendingLegalDocCount(
  legalDocs: LegalDocRecord[],
  citizen: Citizen | null | undefined,
  merchants: FinanceRecord[]
): number {
  if (!citizen) return 0;
  let count = 0;
  for (const doc of legalDocs) {
    if (doc.status === 'Revoked' || doc.status === 'Declined') continue;
    const needsSign = Boolean(
      canSignerESignHere({ doc, portalMode: 'cz_app', activeCitizen: citizen })
    );
    const needsVerify = (doc.linkedDocs || []).some((ld) =>
      canVerifyLinkedDocHere({
        linkedDoc: ld,
        portalMode: 'cz_app',
        activeCitizen: citizen,
        merchants,
        isGovOperator: false,
      })
    );
    const needsComplete =
      doc.validityMode === 'text' &&
      !doc.conditionCompleted &&
      doc.completionApproverCitizenDocId === citizen.docId &&
      getLegalDocStopStatus(doc).state !== 'stopped';
    if (needsSign || needsVerify || needsComplete) count += 1;
  }
  return count;
}

export function getGovPendingLegalDocCount(legalDocs: LegalDocRecord[]): number {
  let count = 0;
  for (const doc of legalDocs) {
    if (doc.status === 'Revoked') continue;
    const needsGovVerify = (doc.linkedDocs || []).some(
      (ld) =>
        ld.ownerType === 'government' &&
        !ld.verified &&
        ld.verifiedStatus !== 'Verified' &&
        ld.verifiedStatus !== 'Declined'
    );
    const isIncompletePhysical =
      doc.signMode === 'physical' && doc.status === 'Invalid_Incomplete';
    if (needsGovVerify || isIncompletePhysical) count += 1;
  }
  return count;
}

export function getBusinessPendingLegalDocCount(
  legalDocs: LegalDocRecord[],
  merchant: FinanceRecord | null | undefined
): number {
  if (!merchant) return 0;
  let count = 0;
  for (const doc of legalDocs) {
    if (doc.status === 'Revoked') continue;
    const needsBizVerify = (doc.linkedDocs || []).some(
      (ld) =>
        ld.ownerType === 'business' &&
        ld.ownerMerchantDocId === merchant.docId &&
        !ld.verified &&
        ld.verifiedStatus !== 'Verified' &&
        ld.verifiedStatus !== 'Declined'
    );
    if (needsBizVerify) count += 1;
  }
  return count;
}

/**
 * Resolves owner metadata automatically when linking a registry document by type and ID.
 */
export function resolveLinkedDocMetadata(params: {
  docType: LegalDocLinkedType;
  docId: string;
  citizens: Citizen[];
  plots: Plot[];
  merchants: FinanceRecord[];
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  passes: TransitPass[];
  bills: TransactionBill[];
  customLabel?: string;
  customOwnerType?: LegalDocOwnerType;
  customOwnerCitizenDocId?: string;
}): Omit<LegalDocLinkedDoc, 'id' | 'verified' | 'verifiedStatus'> {
  const {
    docType,
    docId,
    citizens,
    plots,
    merchants,
    bankAccounts,
    bankCards,
    passes,
    bills,
    customLabel,
    customOwnerType,
    customOwnerCitizenDocId,
  } = params;
  const cleanId = docId.trim();

  if (docType === 'CZ') {
    const cz = citizens.find((c) => c.docId.toLowerCase() === cleanId.toLowerCase());
    if (cz) {
      return {
        docType,
        docId: cz.docId,
        label: customLabel?.trim() || `Citizen ${cz.username} (${cz.docId})`,
        ownerType: 'citizen',
        ownerCitizenDocId: cz.docId,
        ownerLabel: `${cz.username} (${cz.docId})`,
      };
    }
  }

  if (docType === 'Plot') {
    const pl = plots.find((p) => p.docId.toLowerCase() === cleanId.toLowerCase());
    if (pl) {
      if (pl.ownershipType === 'government') {
        return {
          docType,
          docId: pl.docId,
          label: customLabel?.trim() || `Gov Plot ${pl.name} (${pl.docId})`,
          ownerType: 'government',
          ownerLabel: 'Government',
        };
      }
      if (pl.ownershipType === 'private_business' && pl.ownerBusinessDocId) {
        const mr = merchants.find((m) => m.docId === pl.ownerBusinessDocId);
        return {
          docType,
          docId: pl.docId,
          label: customLabel?.trim() || `Business Plot ${pl.name} (${pl.docId})`,
          ownerType: 'business',
          ownerMerchantDocId: pl.ownerBusinessDocId,
          ownerCitizenDocId: mr?.citizenDocId || pl.citizenDocId,
          ownerLabel: pl.ownerBusinessName || mr?.businessName || pl.ownerBusinessDocId,
        };
      }
      const ownerCz = citizens.find((c) => c.docId === pl.citizenDocId);
      return {
        docType,
        docId: pl.docId,
        label: customLabel?.trim() || `Plot ${pl.name} (${pl.docId})`,
        ownerType: 'citizen',
        ownerCitizenDocId: pl.citizenDocId,
        ownerLabel: ownerCz ? `${ownerCz.username} (${ownerCz.docId})` : pl.citizenDocId,
      };
    }
  }

  if (docType === 'Business') {
    const mr = merchants.find((m) => m.docId.toLowerCase() === cleanId.toLowerCase());
    if (mr) {
      const ownerCz = mr.citizenDocId
        ? citizens.find((c) => c.docId === mr.citizenDocId)
        : undefined;
      return {
        docType,
        docId: mr.docId,
        label: customLabel?.trim() || `Business ${mr.businessName || mr.docId}`,
        ownerType: 'business',
        ownerMerchantDocId: mr.docId,
        ownerCitizenDocId: mr.citizenDocId,
        ownerLabel: `${mr.businessName || mr.docId}${ownerCz ? ` (${ownerCz.username})` : ''}`,
      };
    }
  }

  if (docType === 'BankAccount') {
    const bk = bankAccounts.find((b) => b.docId.toLowerCase() === cleanId.toLowerCase());
    if (bk) {
      const ownerCz = bk.citizenDocId
        ? citizens.find((c) => c.docId === bk.citizenDocId)
        : undefined;
      return {
        docType,
        docId: bk.docId,
        label: customLabel?.trim() || `Bank Account ${bk.docId}`,
        ownerType: 'citizen',
        ownerCitizenDocId: bk.citizenDocId,
        ownerLabel: ownerCz ? `${ownerCz.username} (${ownerCz.docId})` : bk.citizenDocId || 'Owner',
      };
    }
  }

  if (docType === 'Card') {
    const cd = bankCards.find((c) => c.docId.toLowerCase() === cleanId.toLowerCase());
    if (cd) {
      const ownerCz = cd.citizenDocId
        ? citizens.find((c) => c.docId === cd.citizenDocId)
        : undefined;
      return {
        docType,
        docId: cd.docId,
        label: customLabel?.trim() || `Card •••• ${cd.cardLast4 || cd.docId}`,
        ownerType: 'citizen',
        ownerCitizenDocId: cd.citizenDocId,
        ownerLabel: ownerCz ? `${ownerCz.username} (${ownerCz.docId})` : cd.citizenDocId || 'Owner',
      };
    }
  }

  if (docType === 'Pass') {
    const ps = passes.find((p) => p.docId.toLowerCase() === cleanId.toLowerCase());
    if (ps) {
      return {
        docType,
        docId: ps.docId,
        label: customLabel?.trim() || `Pass ${ps.docId}`,
        ownerType: 'citizen',
        ownerCitizenDocId: ps.citizenDocId,
        ownerLabel: `${ps.citizenUsername} (${ps.citizenDocId})`,
      };
    }
  }

  if (docType === 'Bill') {
    const bl = bills.find((b) => b.docId.toLowerCase() === cleanId.toLowerCase());
    if (bl) {
      return {
        docType,
        docId: bl.docId,
        label: customLabel?.trim() || `Bill ${bl.docId} (${bl.totalEmr.toLocaleString()} EMR)`,
        ownerType: 'citizen',
        ownerCitizenDocId: bl.buyerCitizenDocId,
        ownerLabel: `${bl.buyerUsername} (${bl.buyerCitizenDocId})`,
      };
    }
  }

  if (docType === 'Transaction') {
    for (const bk of bankAccounts) {
      const tx = (bk.transactions || []).find(
        (t) => t.txId && t.txId.toLowerCase() === cleanId.toLowerCase()
      );
      if (tx) {
        const ownerCz = bk.citizenDocId
          ? citizens.find((c) => c.docId === bk.citizenDocId)
          : undefined;
        return {
          docType,
          docId: tx.txId || cleanId,
          label: customLabel?.trim() || `Tx ${tx.txId} (${tx.type})`,
          ownerType: bk.accountType === 'Business' ? 'business' : 'citizen',
          ownerCitizenDocId: bk.citizenDocId,
          ownerMerchantDocId: tx.merchantDocId,
          ownerLabel: ownerCz
            ? `${ownerCz.username} (${ownerCz.docId})`
            : bk.citizenDocId || 'Account Owner',
        };
      }
    }
  }

  if (docType === 'Gov') {
    return {
      docType,
      docId: cleanId || 'GOV-OFFICE',
      label: customLabel?.trim() || `Government Approval (${cleanId || 'Gov Office'})`,
      ownerType: 'government',
      ownerLabel: 'Government Office',
    };
  }

  // Fallback for manual / 'Other' linked docs
  const ownerType: LegalDocOwnerType = customOwnerType || 'government';
  const fallbackCz = customOwnerCitizenDocId
    ? citizens.find((c) => c.docId === customOwnerCitizenDocId)
    : undefined;
  return {
    docType,
    docId: cleanId,
    label: customLabel?.trim() || `${docType} ${cleanId}`,
    ownerType,
    ...(ownerType === 'citizen' && customOwnerCitizenDocId
      ? { ownerCitizenDocId: customOwnerCitizenDocId }
      : {}),
    ownerLabel:
      ownerType === 'government'
        ? 'Government Office'
        : fallbackCz
          ? `${fallbackCz.username} (${fallbackCz.docId})`
          : customOwnerCitizenDocId || 'Owner',
  };
}

export interface WildcardRegistryData {
  citizens: Citizen[];
  plots: Plot[];
  merchants: FinanceRecord[];
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  passes: TransitPass[];
  bills: TransactionBill[];
}

export interface ParsedWildcardExpression {
  ok: boolean;
  mode: LegalDocWildcardMode;
  targetType: LegalDocLinkedType | 'ALL';
  targetDocId?: string;
  normalizedExpression: string;
  error?: string;
}

const DOC_ID_REGEX = /\b((?:CZ|BK|BZ|PL|CD|PS|BL|TX|GO|LG|MR)-[A-Z0-9-]+)\b/i;

function detectTargetTypeToken(text: string): LegalDocLinkedType | 'ALL' {
  const cleaned = text.toUpperCase();
  if (/\b(TX|TRANS|TRANSACTION|TRANSACTIONS)\b/.test(cleaned)) return 'Transaction';
  if (/\b(BK|BANK|BANKACCOUNT|BANKACCOUNTS|ACCOUNT|ACCOUNTS)\b/.test(cleaned)) return 'BankAccount';
  if (/\b(PL|PLOT|PLOTS|PROP|PROPERTY|PROPERTIES|LAND)\b/.test(cleaned)) return 'Plot';
  if (/\b(BZ|BIZ|MR|MERCHANT|MERCHANTS|BUSINESS|BUSINESSES)\b/.test(cleaned)) return 'Business';
  if (/\b(CD|CARD|CARDS)\b/.test(cleaned)) return 'Card';
  if (/\b(PS|PASS|PASSES|TRANSIT)\b/.test(cleaned)) return 'Pass';
  if (/\b(BL|BILL|BILLS|INVOICE|INVOICES)\b/.test(cleaned)) return 'Bill';
  if (/\b(CZ|CITIZEN|CITIZENS)\b/.test(cleaned)) return 'CZ';
  if (/\b(GOV|GOVERNMENT|GO)\b/.test(cleaned)) return 'Gov';
  return 'ALL';
}

function inferTypeFromDocId(docId: string): LegalDocLinkedType | 'ALL' {
  const up = docId.toUpperCase();
  if (up.startsWith('BK-')) return 'BankAccount';
  if (up.startsWith('CZ-')) return 'CZ';
  if (up.startsWith('BZ-') || up.startsWith('MR-')) return 'Business';
  if (up.startsWith('PL-')) return 'Plot';
  if (up.startsWith('CD-')) return 'Card';
  if (up.startsWith('PS-')) return 'Pass';
  if (up.startsWith('BL-')) return 'Bill';
  if (up.startsWith('TX-')) return 'Transaction';
  if (up.startsWith('GO-')) return 'Gov';
  return 'ALL';
}

/**
 * Parses physical/digital wildcard auto-link syntax:
 *  - `*#`   : all matching docs AS OF NOW (snapshot)
 *  - `*-#`  : all matching docs NOW + FUTURE (auto-linked live)
 *  - `*&_` or `*&#` : EVERYTHING linked to a target doc (e.g. `*&# CZ-MC02-8929`, `*&_ BK-C257-9829`)
 */
export function parseWildcardExpression(raw: string): ParsedWildcardExpression {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      mode: '*#',
      targetType: 'ALL',
      normalizedExpression: '',
      error: 'Enter a wildcard rule such as *#BK, *-# transactions of BK-C257-9829, or *&# CZ-MC02-8929.',
    };
  }

  let mode: LegalDocWildcardMode | null = null;
  let rest = trimmed;

  if (trimmed.startsWith('*-#')) {
    mode = '*-#';
    rest = trimmed.slice(3).trim();
  } else if (trimmed.startsWith('*&_') || trimmed.startsWith('*&#')) {
    mode = '*&_';
    rest = trimmed.slice(3).trim();
  } else if (trimmed.startsWith('*#')) {
    mode = '*#';
    rest = trimmed.slice(2).trim();
  } else {
    return {
      ok: false,
      mode: '*#',
      targetType: 'ALL',
      normalizedExpression: trimmed,
      error: 'Start with *# (now), *-# (now + future), or *&_ / *&# (everything linked to a doc).',
    };
  }

  const idMatch = rest.match(DOC_ID_REGEX);
  const targetDocId = idMatch ? idMatch[1].toUpperCase() : undefined;

  // Strip the docId out before checking type words so "transactions of BK-C257-9829" yields Transaction instead of BankAccount
  const restWithoutId = targetDocId
    ? rest.replace(idMatch![0], ' ').trim()
    : rest;

  const detectedType = detectTargetTypeToken(restWithoutId);
  const targetType: LegalDocLinkedType | 'ALL' =
    detectedType !== 'ALL'
      ? detectedType
      : mode === '*&_' && targetDocId
        ? inferTypeFromDocId(targetDocId)
        : 'ALL';

  return {
    ok: true,
    mode,
    targetType,
    ...(targetDocId ? { targetDocId } : {}),
    normalizedExpression: trimmed.slice(0, 120),
  };
}

function makeLinkedDocItem(
  raw: Omit<LegalDocLinkedDoc, 'id' | 'verified' | 'verifiedStatus'>,
  suffixSeed: string
): LegalDocLinkedDoc {
  return {
    id: `ld_${suffixSeed}_${Math.random().toString(36).slice(2, 7)}`,
    ...raw,
    verified: false,
    verifiedStatus: 'Pending',
  };
}

function matchesWildcardScope(params: {
  rule: {
    mode: LegalDocWildcardMode;
    targetType: LegalDocLinkedType | 'ALL';
    targetDocId?: string;
    scopeCitizenDocId?: string;
  };
  data: WildcardRegistryData;
}): Omit<LegalDocLinkedDoc, 'id' | 'verified' | 'verifiedStatus'>[] {
  const { rule, data } = params;
  const out: Omit<LegalDocLinkedDoc, 'id' | 'verified' | 'verifiedStatus'>[] = [];
  const seenKey = new Set<string>();
  const push = (item: Omit<LegalDocLinkedDoc, 'id' | 'verified' | 'verifiedStatus'>) => {
    const key = `${item.docType}::${item.docId.toLowerCase()}`;
    if (!item.docId || seenKey.has(key)) return;
    seenKey.add(key);
    out.push(item);
  };

  const scopeCz = rule.scopeCitizenDocId?.trim();
  const targetId = rule.targetDocId?.trim();
  const targetIdLower = targetId?.toLowerCase();

  // Mode *&_ / *&# — everything linked to target doc
  if (rule.mode === '*&_') {
    const effectiveId = targetId || scopeCz;
    if (!effectiveId) return out;
    const effLower = effectiveId.toLowerCase();

    const cz = data.citizens.find((c) => c.docId.toLowerCase() === effLower);
    const bk = data.bankAccounts.find((b) => b.docId.toLowerCase() === effLower);
    const mr = data.merchants.find((m) => m.docId.toLowerCase() === effLower);
    const pl = data.plots.find((p) => p.docId.toLowerCase() === effLower);

    if (cz) {
      push(resolveLinkedDocMetadata({ docType: 'CZ', docId: cz.docId, ...data }));
      for (const a of data.bankAccounts) {
        if (a.citizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'BankAccount', docId: a.docId, ...data }));
          for (const tx of (a.transactions || []).slice(0, 12)) {
            if (tx.txId) {
              push(resolveLinkedDocMetadata({ docType: 'Transaction', docId: tx.txId, ...data }));
            }
          }
        }
      }
      for (const cd of data.bankCards) {
        if (cd.citizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Card', docId: cd.docId, ...data }));
        }
      }
      for (const p of data.plots) {
        if (p.citizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Plot', docId: p.docId, ...data }));
        }
      }
      for (const m of data.merchants) {
        if (m.citizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Business', docId: m.docId, ...data }));
        }
      }
      for (const ps of data.passes) {
        if (ps.citizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Pass', docId: ps.docId, ...data }));
        }
      }
      for (const bl of data.bills) {
        if (bl.buyerCitizenDocId === cz.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Bill', docId: bl.docId, ...data }));
        }
      }
      return out;
    }

    if (bk) {
      push(resolveLinkedDocMetadata({ docType: 'BankAccount', docId: bk.docId, ...data }));
      if (bk.citizenDocId) {
        push(resolveLinkedDocMetadata({ docType: 'CZ', docId: bk.citizenDocId, ...data }));
      }
      for (const cd of data.bankCards) {
        if (cd.bankAccountId === bk.id || cd.bankDocId === bk.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Card', docId: cd.docId, ...data }));
        }
      }
      const bkTxIds = new Set<string>();
      for (const tx of (bk.transactions || []).slice(0, 15)) {
        if (tx.txId) {
          bkTxIds.add(tx.txId);
          push(resolveLinkedDocMetadata({ docType: 'Transaction', docId: tx.txId, ...data }));
        }
      }
      for (const bl of data.bills) {
        if ((bl.txId && bkTxIds.has(bl.txId)) || (bk.citizenDocId && bl.buyerCitizenDocId === bk.citizenDocId)) {
          push(resolveLinkedDocMetadata({ docType: 'Bill', docId: bl.docId, ...data }));
        }
      }
      return out;
    }

    if (mr) {
      push(resolveLinkedDocMetadata({ docType: 'Business', docId: mr.docId, ...data }));
      if (mr.citizenDocId) {
        push(resolveLinkedDocMetadata({ docType: 'CZ', docId: mr.citizenDocId, ...data }));
      }
      for (const a of data.bankAccounts) {
        if (a.accountType === 'Business' && (a.merchantDocId === mr.docId || a.businessName === mr.businessName)) {
          push(resolveLinkedDocMetadata({ docType: 'BankAccount', docId: a.docId, ...data }));
        }
      }
      for (const p of data.plots) {
        if (p.ownerBusinessDocId === mr.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Plot', docId: p.docId, ...data }));
        }
      }
      for (const bl of data.bills) {
        if (bl.sellerMerchantDocId === mr.docId) {
          push(resolveLinkedDocMetadata({ docType: 'Bill', docId: bl.docId, ...data }));
        }
      }
      return out;
    }

    if (pl) {
      push(resolveLinkedDocMetadata({ docType: 'Plot', docId: pl.docId, ...data }));
      if (pl.citizenDocId) {
        push(resolveLinkedDocMetadata({ docType: 'CZ', docId: pl.citizenDocId, ...data }));
      }
      if (pl.ownerBusinessDocId) {
        push(resolveLinkedDocMetadata({ docType: 'Business', docId: pl.ownerBusinessDocId, ...data }));
      }
      return out;
    }

    return out;
  }

  // Modes *# (snapshot now) and *-# (now + future)
  const targetBk = targetIdLower
    ? data.bankAccounts.find((b) => b.docId.toLowerCase() === targetIdLower)
    : undefined;
  const targetMr = targetIdLower
    ? data.merchants.find((m) => m.docId.toLowerCase() === targetIdLower)
    : undefined;
  const targetCz = targetIdLower
    ? data.citizens.find((c) => c.docId.toLowerCase() === targetIdLower)
    : undefined;
  const effectiveCz = targetCz?.docId || scopeCz;

  const includeType = (t: LegalDocLinkedType) =>
    rule.targetType === 'ALL' || rule.targetType === t;

  if (includeType('BankAccount')) {
    for (const a of data.bankAccounts) {
      if (targetBk && a.docId !== targetBk.docId) continue;
      if (effectiveCz && !targetBk && a.citizenDocId !== effectiveCz) continue;
      if (targetMr && a.merchantDocId !== targetMr.docId && a.citizenDocId !== targetMr.citizenDocId) continue;
      push(resolveLinkedDocMetadata({ docType: 'BankAccount', docId: a.docId, ...data }));
    }
  }

  if (includeType('Transaction')) {
    const accounts = targetBk
      ? [targetBk]
      : data.bankAccounts.filter((a) => {
          if (effectiveCz && a.citizenDocId !== effectiveCz) return false;
          if (targetMr && a.merchantDocId !== targetMr.docId && a.citizenDocId !== targetMr.citizenDocId) return false;
          return true;
        });
    for (const a of accounts) {
      for (const tx of (a.transactions || []).slice(0, 20)) {
        if (tx.txId) {
          push(resolveLinkedDocMetadata({ docType: 'Transaction', docId: tx.txId, ...data }));
        }
      }
    }
  }

  if (includeType('Card')) {
    for (const cd of data.bankCards) {
      if (targetBk && cd.bankAccountId !== targetBk.id && cd.bankDocId !== targetBk.docId) continue;
      if (effectiveCz && !targetBk && cd.citizenDocId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'Card', docId: cd.docId, ...data }));
    }
  }

  if (includeType('Plot')) {
    for (const p of data.plots) {
      if (targetMr && p.ownerBusinessDocId !== targetMr.docId) continue;
      if (effectiveCz && !targetMr && p.citizenDocId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'Plot', docId: p.docId, ...data }));
    }
  }

  if (includeType('Business')) {
    for (const m of data.merchants) {
      if (targetMr && m.docId !== targetMr.docId) continue;
      if (effectiveCz && !targetMr && m.citizenDocId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'Business', docId: m.docId, ...data }));
    }
  }

  if (includeType('Pass')) {
    for (const ps of data.passes) {
      if (effectiveCz && ps.citizenDocId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'Pass', docId: ps.docId, ...data }));
    }
  }

  if (includeType('Bill')) {
    const targetBkTxIds = new Set<string>(
      targetBk ? (targetBk.transactions || []).map((t) => t.txId).filter((id): id is string => Boolean(id)) : []
    );
    for (const bl of data.bills) {
      if (targetBk && !(bl.txId && targetBkTxIds.has(bl.txId)) && !(targetBk.citizenDocId && bl.buyerCitizenDocId === targetBk.citizenDocId)) continue;
      if (targetMr && bl.sellerMerchantDocId !== targetMr.docId) continue;
      if (effectiveCz && !targetBk && !targetMr && bl.buyerCitizenDocId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'Bill', docId: bl.docId, ...data }));
    }
  }

  if (includeType('CZ')) {
    for (const c of data.citizens) {
      if (effectiveCz && c.docId !== effectiveCz) continue;
      push(resolveLinkedDocMetadata({ docType: 'CZ', docId: c.docId, ...data }));
    }
  }

  return out;
}

export function expandWildcardScope(params: {
  rawExpression: string;
  modeOverride?: LegalDocWildcardMode;
  scopeCitizenDocId?: string;
  existingLinkedDocs: LegalDocLinkedDoc[];
  data: WildcardRegistryData;
  maxNewItems?: number;
}): {
  ok: boolean;
  error?: string;
  addedDocs: LegalDocLinkedDoc[];
  rule?: LegalDocWildcardRule;
  totalMatched: number;
} {
  const { rawExpression, modeOverride, scopeCitizenDocId, existingLinkedDocs, data, maxNewItems = 40 } = params;
  const trimmed = rawExpression.trim();
  const exprToParse =
    modeOverride && !trimmed.startsWith('*#') && !trimmed.startsWith('*-#') && !trimmed.startsWith('*&_') && !trimmed.startsWith('*&#')
      ? `${modeOverride} ${trimmed}`.trim()
      : trimmed;

  const parsed = parseWildcardExpression(exprToParse);
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      addedDocs: [],
      totalMatched: 0,
    };
  }

  const resolvedMode = parsed.mode;
  const existingKeys = new Set(
    existingLinkedDocs.map((ld) => `${ld.docType}::${ld.docId.toLowerCase()}`)
  );

  const rawMatches = matchesWildcardScope({
    rule: {
      mode: resolvedMode,
      targetType: parsed.targetType,
      targetDocId: parsed.targetDocId,
      scopeCitizenDocId,
    },
    data,
  });

  const maxAllowed = Math.max(0, Math.min(maxNewItems, 40 - existingLinkedDocs.length));
  const addedDocs: LegalDocLinkedDoc[] = [];
  for (let i = 0; i < rawMatches.length && addedDocs.length < maxAllowed; i += 1) {
    const item = rawMatches[i];
    const k = `${item.docType}::${item.docId.toLowerCase()}`;
    if (existingKeys.has(k)) continue;
    existingKeys.add(k);
    addedDocs.push(makeLinkedDocItem(item, `wc_${i}`));
  }

  const modeLabel =
    resolvedMode === '*-#'
      ? 'Now + Future (auto-link)'
      : resolvedMode === '*&_'
        ? 'Everything linked'
        : 'Now (snapshot)';
  const scopeLabel = parsed.targetDocId
    ? ` of ${parsed.targetDocId}`
    : scopeCitizenDocId
      ? ` for ${scopeCitizenDocId}`
      : '';

  const rule: LegalDocWildcardRule = {
    id: `wr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    mode: resolvedMode,
    expression: parsed.normalizedExpression,
    targetType: parsed.targetType,
    ...(parsed.targetDocId ? { targetDocId: parsed.targetDocId } : {}),
    ...(scopeCitizenDocId ? { scopeCitizenDocId } : {}),
    label: `${modeLabel}: ${parsed.targetType}${scopeLabel}`,
    createdAt: new Date().toISOString(),
  };

  return {
    ok: true,
    addedDocs,
    rule,
    totalMatched: rawMatches.length,
  };
}

/**
 * Returns newly-created records that match any live `*-#` wildcard rule on a Legal Doc
 * and are not already stored inside `doc.linkedDocs`.
 */
export function getLiveFutureMatchesForDoc(
  doc: LegalDocRecord,
  data: WildcardRegistryData
): Array<{
  rule: LegalDocWildcardRule;
  docType: LegalDocLinkedType;
  docId: string;
  label: string;
  ownerLabel: string;
}> {
  const rules = (doc.wildcardRules || []).filter((r) => r.mode === '*-#');
  if (rules.length === 0) return [];

  const existingKeys = new Set(
    (doc.linkedDocs || []).map((ld) => `${ld.docType}::${ld.docId.toLowerCase()}`)
  );
  const seen = new Set<string>();
  const results: Array<{
    rule: LegalDocWildcardRule;
    docType: LegalDocLinkedType;
    docId: string;
    label: string;
    ownerLabel: string;
  }> = [];

  for (const rule of rules) {
    const matches = matchesWildcardScope({
      rule: {
        mode: '*-#',
        targetType: rule.targetType,
        targetDocId: rule.targetDocId,
        scopeCitizenDocId: rule.scopeCitizenDocId,
      },
      data,
    });
    for (const m of matches) {
      const key = `${m.docType}::${m.docId.toLowerCase()}`;
      if (existingKeys.has(key) || seen.has(key)) continue;
      seen.add(key);
      results.push({
        rule,
        docType: m.docType,
        docId: m.docId,
        label: m.label,
        ownerLabel: m.ownerLabel,
      });
      if (results.length >= 40) return results;
    }
  }
  return results;
}

/**
 * Looks up the owning Citizen Doc ID (CZ-...) for a given document ID so the CZ ID field auto-fills.
 */
export function findOwningCitizenDocIdForDoc(
  docType: LegalDocLinkedType,
  rawDocId: string,
  data: WildcardRegistryData
): string {
  const q = rawDocId.trim().toLowerCase();
  if (!q) return '';

  if (docType === 'CZ') {
    return data.citizens.find((c) => c.docId.toLowerCase() === q)?.docId || '';
  }
  if (docType === 'BankAccount') {
    return data.bankAccounts.find((b) => b.docId.toLowerCase() === q)?.citizenDocId || '';
  }
  if (docType === 'Card') {
    return data.bankCards.find((c) => c.docId.toLowerCase() === q)?.citizenDocId || '';
  }
  if (docType === 'Business') {
    return data.merchants.find((m) => m.docId.toLowerCase() === q)?.citizenDocId || '';
  }
  if (docType === 'Plot') {
    const p = data.plots.find((pl) => pl.docId.toLowerCase() === q);
    if (!p) return '';
    if (p.citizenDocId) return p.citizenDocId;
    if (p.ownerBusinessDocId) {
      return data.merchants.find((m) => m.docId === p.ownerBusinessDocId)?.citizenDocId || '';
    }
    return '';
  }
  if (docType === 'Pass') {
    return data.passes.find((p) => p.docId.toLowerCase() === q)?.citizenDocId || '';
  }
  if (docType === 'Bill') {
    return data.bills.find((b) => b.docId.toLowerCase() === q)?.buyerCitizenDocId || '';
  }
  if (docType === 'Transaction') {
    for (const bk of data.bankAccounts) {
      if ((bk.transactions || []).some((t) => t.txId && t.txId.toLowerCase() === q)) {
        return bk.citizenDocId || '';
      }
    }
  }
  return '';
}

/**
 * Builds ONE single linkedDocs entry from (Symbol, ID Type, CZ ID, Doc ID).
 * Does NOT auto-expand into multiple entries — records exactly one clean entry.
 */
export function buildSingleLinkedDocEntry(params: {
  id: string;
  symbol: LegalDocLinkSymbol;
  docType: LegalDocLinkedType;
  idCode: string;
  scopeCitizenDocId?: string;
  docId?: string;
  customLabel?: string;
  customOwnerType?: LegalDocOwnerType;
  data: WildcardRegistryData;
}): LegalDocLinkedDoc {
  const { id, symbol, docType, idCode, scopeCitizenDocId, docId, customLabel, customOwnerType, data } = params;
  const cleanDocId = (docId || '').trim();
  const cleanCz = (scopeCitizenDocId || '').trim();
  const isNoAccess = symbol === '*';

  // Wildcard single-entry modes (*#, *-#) where Doc ID is NOT required
  if (symbol === '*#' || symbol === '*-#') {
    const czObj = cleanCz
      ? data.citizens.find((c) => c.docId.toLowerCase() === cleanCz.toLowerCase())
      : undefined;
    const ownerType: LegalDocOwnerType =
      docType === 'Gov'
        ? 'government'
        : docType === 'Other' && customOwnerType
        ? customOwnerType
        : 'citizen';
    const scopeSuffix = czObj ? ` (${czObj.docId})` : cleanCz ? ` (${cleanCz})` : '';
    const formattedId = `${symbol}${idCode}${cleanDocId ? `:${cleanDocId}` : scopeSuffix}`;
    const symbolDesc = symbol === '*-#' ? 'All Now + Future' : 'All As Of Now';
    const label =
      customLabel?.trim() ||
      `${symbolDesc} · ${idCode}${cleanDocId ? ` (${cleanDocId})` : czObj ? ` of ${czObj.username}` : ''}`;

    return {
      id,
      linkSymbol: symbol,
      targetIdCode: idCode,
      ...(cleanCz ? { scopeCitizenDocId: czObj?.docId || cleanCz } : {}),
      noAccessOnlyConnected: false,
      docType,
      docId: formattedId.slice(0, 80),
      label: label.slice(0, 140),
      ownerType,
      ...(ownerType === 'citizen' && (czObj?.docId || cleanCz)
        ? { ownerCitizenDocId: czObj?.docId || cleanCz }
        : {}),
      ownerLabel:
        ownerType === 'government'
          ? 'Government Office'
          : czObj
          ? `${czObj.username} (${czObj.docId})`
          : cleanCz || 'Scoped Owner',
      verified: false,
      verifiedStatus: 'Pending',
    };
  }

  // Exact doc modes ('-', '*', '*&_')
  const meta = resolveLinkedDocMetadata({
    docType,
    docId: cleanDocId,
    ...data,
    customLabel: customLabel?.trim() || undefined,
    customOwnerType,
    customOwnerCitizenDocId: cleanCz || undefined,
  });

  const resolvedCzId =
    meta.ownerCitizenDocId ||
    cleanCz ||
    findOwningCitizenDocIdForDoc(docType, cleanDocId, data) ||
    undefined;

  const formattedId =
    symbol === '*&_'
      ? `*&_ ${meta.docId || cleanDocId}`
      : symbol === '*'
      ? `* ${meta.docId || cleanDocId}`
      : meta.docId || cleanDocId;

  const prefixLabel =
    symbol === '*&_'
      ? 'Everything Linked to '
      : symbol === '*'
      ? 'Connected Only (No Access): '
      : '';

  return {
    id,
    linkSymbol: symbol,
    targetIdCode: idCode,
    ...(resolvedCzId ? { scopeCitizenDocId: resolvedCzId } : {}),
    noAccessOnlyConnected: isNoAccess,
    ...meta,
    docId: formattedId.slice(0, 80),
    label: (customLabel?.trim() || `${prefixLabel}${meta.label}`).slice(0, 140),
    verified: false,
    verifiedStatus: 'Pending',
  };
}

export function sanitizeLegalDocForFirestore(
  payload: Omit<LegalDocRecord, 'id' | 'createdAt' | 'updatedAt'>
): Record<string, unknown> {
  return {
    docId: payload.docId.trim().slice(0, 40),
    signMode: payload.signMode,
    legalType: payload.legalType,
    title: payload.title.trim().slice(0, 140),
    info: payload.info.trim().slice(0, 2000),
    ...(payload.fullTerms?.trim() ? { fullTerms: payload.fullTerms.trim().slice(0, 10000) } : {}),
    ...(payload.validityMode ? { validityMode: payload.validityMode } : {}),
    ...(payload.validityValue?.trim()
      ? { validityValue: payload.validityValue.trim().slice(0, 200) }
      : {}),
    ...(typeof payload.textCanBeStopped === 'boolean'
      ? { textCanBeStopped: payload.textCanBeStopped }
      : {}),
    ...(payload.completionApproverCitizenDocId?.trim()
      ? { completionApproverCitizenDocId: payload.completionApproverCitizenDocId.trim().slice(0, 40) }
      : {}),
    ...(payload.completionApproverUsername?.trim()
      ? { completionApproverUsername: payload.completionApproverUsername.trim().slice(0, 80) }
      : {}),
    ...(typeof payload.conditionCompleted === 'boolean'
      ? { conditionCompleted: payload.conditionCompleted }
      : {}),
    ...(payload.conditionCompletedAt?.trim()
      ? { conditionCompletedAt: payload.conditionCompletedAt.trim().slice(0, 40) }
      : {}),
    ...(payload.conditionCompletionNote?.trim()
      ? { conditionCompletionNote: payload.conditionCompletionNote.trim().slice(0, 300) }
      : {}),
    ...(typeof payload.stopDelayMinutes === 'number' && Number.isFinite(payload.stopDelayMinutes)
      ? { stopDelayMinutes: Math.max(0, Math.min(MAX_STOP_DELAY_MINUTES, Math.round(payload.stopDelayMinutes))) }
      : {}),
    ...(payload.stopRequestedAt?.trim()
      ? { stopRequestedAt: payload.stopRequestedAt.trim().slice(0, 40) }
      : {}),
    ...(payload.stopEffectiveAt?.trim()
      ? { stopEffectiveAt: payload.stopEffectiveAt.trim().slice(0, 40) }
      : {}),
    ...(payload.stopRequestedByMark?.trim()
      ? { stopRequestedByMark: payload.stopRequestedByMark.trim().slice(0, 80) }
      : {}),
    ...(payload.stopReason?.trim()
      ? { stopReason: payload.stopReason.trim().slice(0, 300) }
      : {}),
    status: payload.status,
    creatorType: payload.creatorType,
    creatorId: payload.creatorId.trim().slice(0, 60),
    creatorName: payload.creatorName.trim().slice(0, 120),
    ...(payload.creatorLegalDocId?.trim()
      ? { creatorLegalDocId: payload.creatorLegalDocId.trim().slice(0, 60) }
      : {}),
    ...(payload.creatorDocAprId?.trim()
      ? { creatorDocAprId: payload.creatorDocAprId.trim().slice(0, 60) }
      : {}),
    ...(typeof payload.enteredByGovWorker === 'boolean'
      ? { enteredByGovWorker: payload.enteredByGovWorker }
      : {}),
    ...(payload.enteredInSystemAt?.trim()
      ? { enteredInSystemAt: payload.enteredInSystemAt.trim().slice(0, 40) }
      : {}),
    ...(payload.govBuildingId?.trim()
      ? { govBuildingId: payload.govBuildingId.trim().slice(0, 128) }
      : {}),
    ...(payload.govBuildingDocId?.trim()
      ? { govBuildingDocId: payload.govBuildingDocId.trim().slice(0, 40) }
      : {}),
    ...(payload.govBuildingName?.trim()
      ? { govBuildingName: payload.govBuildingName.trim().slice(0, 120) }
      : {}),
    ...(payload.bookRef?.trim() ? { bookRef: payload.bookRef.trim().slice(0, 80) } : {}),
    ...(payload.exactPageLetters?.trim()
      ? { exactPageLetters: payload.exactPageLetters.trim().slice(0, 4000) }
      : {}),
    requiredSigners: (payload.requiredSigners || []).slice(0, 30).map((s) => ({
      citizenDocId: s.citizenDocId.trim().slice(0, 40),
      username: s.username.trim().slice(0, 80),
      ...(s.roleLabel?.trim() ? { roleLabel: s.roleLabel.trim().slice(0, 80) } : {}),
      signed: Boolean(s.signed),
      ...(s.signedAt ? { signedAt: s.signedAt } : {}),
      ...(s.signedVia ? { signedVia: s.signedVia } : {}),
      ...(s.signatureText?.trim() ? { signatureText: s.signatureText.trim().slice(0, 80) } : {}),
      ...(s.exactSignWords?.trim()
        ? { exactSignWords: s.exactSignWords.trim().slice(0, 2000) }
        : {}),
      ...(s.czSignCheckStatus ? { czSignCheckStatus: s.czSignCheckStatus } : {}),
      ...(s.czSignCheckedAt ? { czSignCheckedAt: s.czSignCheckedAt } : {}),
      ...(s.czSignCheckedText?.trim()
        ? { czSignCheckedText: s.czSignCheckedText.trim().slice(0, 2000) }
        : {}),
      ...(typeof s.disputedBySigner === 'boolean'
        ? { disputedBySigner: s.disputedBySigner }
        : {}),
      ...(s.disputedAt ? { disputedAt: s.disputedAt } : {}),
      ...(s.disputeReason?.trim()
        ? { disputeReason: s.disputeReason.trim().slice(0, 400) }
        : {}),
    })),
    linkedDocs: (payload.linkedDocs || []).slice(0, 40).map((ld) => ({
      id: ld.id,
      ...(ld.linkSymbol ? { linkSymbol: ld.linkSymbol } : {}),
      ...(ld.targetIdCode ? { targetIdCode: ld.targetIdCode.slice(0, 12) } : {}),
      ...(ld.scopeCitizenDocId?.trim()
        ? { scopeCitizenDocId: ld.scopeCitizenDocId.trim().slice(0, 40) }
        : {}),
      ...(typeof ld.noAccessOnlyConnected === 'boolean'
        ? { noAccessOnlyConnected: ld.noAccessOnlyConnected }
        : {}),
      docType: ld.docType,
      docId: ld.docId.slice(0, 80),
      label: ld.label.slice(0, 140),
      ownerType: ld.ownerType,
      ...(ld.ownerCitizenDocId?.trim()
        ? { ownerCitizenDocId: ld.ownerCitizenDocId.trim().slice(0, 40) }
        : {}),
      ...(ld.ownerMerchantDocId?.trim()
        ? { ownerMerchantDocId: ld.ownerMerchantDocId.trim().slice(0, 40) }
        : {}),
      ownerLabel: ld.ownerLabel.slice(0, 120),
      verified: Boolean(ld.verified),
      ...(ld.verifiedStatus ? { verifiedStatus: ld.verifiedStatus } : {}),
      ...(ld.verifiedByMark?.trim()
        ? { verifiedByMark: ld.verifiedByMark.trim().slice(0, 80) }
        : {}),
      ...(ld.verifiedAt ? { verifiedAt: ld.verifiedAt } : {}),
      ...(ld.verifyNote?.trim() ? { verifyNote: ld.verifyNote.trim().slice(0, 200) } : {}),
    })),
    ...((payload.wildcardRules || []).length > 0
      ? {
          wildcardRules: (payload.wildcardRules || []).slice(0, 20).map((wr) => ({
            id: wr.id.slice(0, 60),
            mode: wr.mode,
            expression: wr.expression.slice(0, 120),
            targetType: wr.targetType,
            ...(wr.targetDocId?.trim() ? { targetDocId: wr.targetDocId.trim().slice(0, 40) } : {}),
            ...(wr.scopeCitizenDocId?.trim()
              ? { scopeCitizenDocId: wr.scopeCitizenDocId.trim().slice(0, 40) }
              : {}),
            label: wr.label.slice(0, 160),
            createdAt: wr.createdAt,
          })),
        }
      : {}),
    madeByMark: payload.madeByMark.trim().slice(0, 80),
    ...(payload.approvedByMark?.trim()
      ? { approvedByMark: payload.approvedByMark.trim().slice(0, 80) }
      : {}),
    ...(payload.notes?.trim() ? { notes: payload.notes.trim().slice(0, 400) } : {}),
  };
}

export function getLegalDocStatusBadge(status: LegalDocStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'Valid':
      return {
        label: 'FULLY VALID',
        className: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      };
    case 'Stopping':
      return {
        label: 'STOPPING · Timer Running',
        className: 'bg-orange-100 text-orange-950 border-orange-300',
      };
    case 'Pending_Verification':
      return {
        label: 'INVALID · Awaiting Verifications',
        className: 'bg-amber-100 text-amber-900 border-amber-300',
      };
    case 'Pending_Signatures':
      return {
        label: 'PENDING E-SIGN',
        className: 'bg-blue-100 text-blue-900 border-blue-300',
      };
    case 'Declined':
      return {
        label: 'DECLINED',
        className: 'bg-red-100 text-red-900 border-red-300',
      };
    case 'Revoked':
      return {
        label: 'INVALID · Stopped',
        className: 'bg-slate-200 text-slate-800 border-slate-300',
      };
    case 'Invalid_Incomplete':
    default:
      return {
        label: 'INVALID · Incomplete',
        className: 'bg-red-50 text-red-800 border-red-200',
      };
  }
}
