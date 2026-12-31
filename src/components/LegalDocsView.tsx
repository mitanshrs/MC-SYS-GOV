import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpenCheck,
  Building2,
  Calendar,
  CheckCheck,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  FileSignature,
  FileText,
  Flag,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StopCircle,
  Trash2,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  Citizen,
  FinanceRecord,
  LegalDocCreatorType,
  LegalDocLinkedDoc,
  LegalDocLinkedType,
  LegalDocLinkSymbol,
  LegalDocOwnerType,
  LegalDocPartyType,
  LegalDocRecord,
  LegalDocSignMode,
  LegalDocSigner,
  LegalDocStatus,
  LegalDocValidityMode,
  LegalDocWildcardRule,
} from '../types/civic';
import { generateDocId } from '../lib/currency';
import {
  buildSingleLinkedDocEntry,
  canSignerESignHere,
  canUndoPhysicalApprovalHere,
  canVerifyLinkedDocHere,
  compareCzSignPreCheck,
  DEFAULT_STOP_DELAY_MINUTES,
  evaluateLegalDocValidity,
  findLegalDocByExactId,
  findOwningCitizenDocIdForDoc,
  formatStopDelayLabel,
  formatValidityDisplay,
  getESignUndoWindow,
  getLegalDocStatusBadge,
  getLegalDocStopStatus,
  getLiveFutureMatchesForDoc,
  getPhysicalApprovalUndoWindow,
  getPhysicalDisputeWindow,
  LEGAL_DOC_PARTY_META,
  LegalDocPortalMode,
  LINK_ID_TYPE_CODES,
  LINK_SYMBOL_META,
  MAX_STOP_DELAY_MINUTES,
  resolveLinkedDocMetadata,
  sanitizeLegalDocForFirestore,
  STOP_DELAY_PRESETS,
} from '../lib/legalDocs';

interface LegalDocsViewProps {
  portalMode: LegalDocPortalMode;
  scopedCitizen?: Citizen | null;
  scopedMerchant?: FinanceRecord | null;
  compact?: boolean;
}

type SubTab = 'all' | 'action' | 'create' | 'verify';

function formatDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function LegalDocsView({
  portalMode,
  scopedCitizen = null,
  scopedMerchant = null,
  compact = false,
}: LegalDocsViewProps) {
  const {
    legalDocs,
    citizens,
    plots,
    merchants,
    bankAccounts,
    bankCards,
    passes,
    bills,
    buildings,
    operatorSession,
    isRegistryOwner,
    upsertDoc,
    notify,
  } = useCivic();

  const isGovOperator =
    portalMode === 'gov_office' && Boolean(operatorSession || isRegistryOwner);

  const defaultGovBuilding = useMemo(() => {
    if (operatorSession?.buildingId) {
      return buildings.find((b) => b.id === operatorSession.buildingId) || null;
    }
    return buildings.find((b) => b.active) || buildings[0] || null;
  }, [buildings, operatorSession?.buildingId]);

  const [subTab, setSubTab] = useState<SubTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LegalDocStatus | 'physical' | 'e_sign'>('all');
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Create / Edit Form State
  const [editingDoc, setEditingDoc] = useState<LegalDocRecord | null>(null);
  const [formSignMode, setFormSignMode] = useState<LegalDocSignMode>('e_sign');
  const [formDocId, setFormDocId] = useState('');
  const [formLegalType, setFormLegalType] = useState<LegalDocPartyType>('two_side');
  const [formTitle, setFormTitle] = useState('');
  const [formInfo, setFormInfo] = useState('');
  const [formFullTerms, setFormFullTerms] = useState('');
  const [formValidityMode, setFormValidityMode] = useState<LegalDocValidityMode>('none');
  const [formValidityValue, setFormValidityValue] = useState('');
  const [formTextCanBeStopped, setFormTextCanBeStopped] = useState<boolean>(true);
  const [formCompletionApproverCzId, setFormCompletionApproverCzId] = useState('');
  const [formStopDelayMinutes, setFormStopDelayMinutes] = useState<number>(DEFAULT_STOP_DELAY_MINUTES);
  const [formBookRef, setFormBookRef] = useState('');
  const [formExactLetters, setFormExactLetters] = useState('');
  const [formGovBuildingId, setFormGovBuildingId] = useState('');
  const [formCreatorId, setFormCreatorId] = useState('');
  const [formCreatorLegalDocId, setFormCreatorLegalDocId] = useState('');
  const [formCreatorDocAprId, setFormCreatorDocAprId] = useState('');
  const [formEnteredInSystemAt, setFormEnteredInSystemAt] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formSigners, setFormSigners] = useState<LegalDocSigner[]>([]);
  const [formLinkedDocs, setFormLinkedDocs] = useState<LegalDocLinkedDoc[]>([]);
  const [formWildcardRules, setFormWildcardRules] = useState<LegalDocWildcardRule[]>([]);

  // Signer picker state
  const [pickSignerCzId, setPickSignerCzId] = useState('');
  const [pickSignerRole, setPickSignerRole] = useState('');
  const [pickSignerExactWords, setPickSignerExactWords] = useState('');
  const [autoLinkSignerCz, setAutoLinkSignerCz] = useState(true);
  const [expandedFullTermsIds, setExpandedFullTermsIds] = useState<Record<string, boolean>>({});

  // Single-entry Linked Doc builder state: Symbol -> ID Type -> CZ ID (auto-fills from Doc ID) -> Doc ID
  const [pickLinkSymbol, setPickLinkSymbol] = useState<LegalDocLinkSymbol>('-');
  const [pickLinkType, setPickLinkType] = useState<LegalDocLinkedType>('BankAccount');
  const [pickLinkCzId, setPickLinkCzId] = useState('');
  const [pickLinkId, setPickLinkId] = useState('');
  const [pickLinkLabel, setPickLinkLabel] = useState('');
  const [pickLinkOwnerType, setPickLinkOwnerType] = useState<LegalDocOwnerType>('citizen');
  const [pickLinkOwnerCzId, setPickLinkOwnerCzId] = useState('');

  // Signing modal / inline input
  const [signingDocKey, setSigningDocKey] = useState<string | null>(null);
  const [signatureInput, setSignatureInput] = useState('');
  const [confirmRevokeKey, setConfirmRevokeKey] = useState<string | null>(null);
  const [stopReasonInput, setStopReasonInput] = useState('');
  const [confirmCompleteKey, setConfirmCompleteKey] = useState<string | null>(null);
  const [completeNoteInput, setCompleteNoteInput] = useState('');

  // Local countdown clock tick (zero Firestore traffic — UI countdown only)
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  // CZ App Sign Pre-Checker & 3-day Dispute state
  const [preCheckInputs, setPreCheckInputs] = useState<Record<string, string>>({});
  const [disputeTargetKey, setDisputeTargetKey] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  // Verify by exact full ID state (strict exact match only)
  const [verifyInput, setVerifyInput] = useState('');
  const [verifySubmittedId, setVerifySubmittedId] = useState('');

  // Decline note state keyed by `${docKey}:${linkedDocId}`
  const [declineKey, setDeclineKey] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');

  const registryData = useMemo(
    () => ({
      citizens,
      plots,
      merchants,
      bankAccounts,
      bankCards,
      passes,
      bills,
    }),
    [citizens, plots, merchants, bankAccounts, bankCards, passes, bills]
  );

  const citizenOwnedMerchantIds = useMemo(() => {
    if (!scopedCitizen) return new Set<string>();
    const ids = new Set<string>();
    for (const m of merchants) {
      if (
        m.citizenDocId === scopedCitizen.docId ||
        (m.managerCitizenDocIds || []).includes(scopedCitizen.docId)
      ) {
        ids.add(m.docId);
      }
    }
    return ids;
  }, [merchants, scopedCitizen]);

  // All docs relevant to the current portal user
  const relevantDocs = useMemo(() => {
    const base =
      portalMode === 'gov_office'
        ? legalDocs
        : portalMode === 'business' && scopedMerchant
        ? legalDocs.filter(
            (d) =>
              (d.creatorType === 'business' && d.creatorId === scopedMerchant.docId) ||
              (d.linkedDocs || []).some(
                (ld) => ld.ownerMerchantDocId === scopedMerchant.docId
              ) ||
              (d.requiredSigners || []).some(
                (s) => scopedMerchant.citizenDocId && s.citizenDocId === scopedMerchant.citizenDocId
              )
          )
        : scopedCitizen
        ? legalDocs.filter(
            (d) =>
              (d.creatorType === 'citizen' && d.creatorId === scopedCitizen.docId) ||
              d.completionApproverCitizenDocId === scopedCitizen.docId ||
              (d.requiredSigners || []).some((s) => s.citizenDocId === scopedCitizen.docId) ||
              (d.linkedDocs || []).some(
                (ld) =>
                  ld.ownerCitizenDocId === scopedCitizen.docId ||
                  (ld.ownerMerchantDocId && citizenOwnedMerchantIds.has(ld.ownerMerchantDocId))
              )
          )
        : [];

    return [...base].sort((a, b) => {
      const aTime = (a.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bTime = (b.updatedAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return bTime - aTime;
    });
  }, [legalDocs, portalMode, scopedCitizen, scopedMerchant, citizenOwnedMerchantIds]);

  const docNeedsAction = (doc: LegalDocRecord): boolean => {
    if (doc.status === 'Revoked' || getLegalDocStopStatus(doc, nowMs).state === 'stopped') return false;
    if (portalMode === 'cz_app' && scopedCitizen) {
      const canSign = Boolean(
        canSignerESignHere({ doc, portalMode: 'cz_app', activeCitizen: scopedCitizen })
      );
      const canVerify = (doc.linkedDocs || []).some((ld) =>
        canVerifyLinkedDocHere({
          linkedDoc: ld,
          portalMode: 'cz_app',
          activeCitizen: scopedCitizen,
          merchants,
          isGovOperator: false,
        })
      );
      const canComplete =
        doc.validityMode === 'text' &&
        !doc.conditionCompleted &&
        doc.completionApproverCitizenDocId === scopedCitizen.docId;
      return canSign || canVerify || canComplete;
    }
    if (portalMode === 'business' && scopedMerchant) {
      return (doc.linkedDocs || []).some((ld) =>
        canVerifyLinkedDocHere({
          linkedDoc: ld,
          portalMode: 'business',
          scopedMerchant,
          merchants,
          isGovOperator: false,
        })
      );
    }
    if (portalMode === 'gov_office') {
      const needsGovVerify = (doc.linkedDocs || []).some((ld) =>
        canVerifyLinkedDocHere({
          linkedDoc: ld,
          portalMode: 'gov_office',
          merchants,
          isGovOperator,
        })
      );
      const incompletePhysical =
        doc.signMode === 'physical' && doc.status === 'Invalid_Incomplete';
      return needsGovVerify || incompletePhysical;
    }
    return false;
  };

  const actionDocsCount = useMemo(
    () => relevantDocs.filter((d) => docNeedsAction(d)).length,
    [relevantDocs, portalMode, scopedCitizen, scopedMerchant, merchants, isGovOperator]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return relevantDocs.filter((doc) => {
      if (subTab === 'action' && !docNeedsAction(doc)) return false;
      if (statusFilter === 'physical' && doc.signMode !== 'physical') return false;
      if (statusFilter === 'e_sign' && doc.signMode !== 'e_sign') return false;
      if (statusFilter === 'Stopping') {
        if (getLegalDocStopStatus(doc, nowMs).state !== 'stopping') return false;
      } else if (
        statusFilter !== 'all' &&
        statusFilter !== 'physical' &&
        statusFilter !== 'e_sign' &&
        evaluateLegalDocValidity(doc, nowMs).computedStatus !== statusFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        doc.docId,
        doc.title,
        doc.info,
        doc.fullTerms,
        doc.creatorId,
        doc.creatorName,
        doc.creatorLegalDocId,
        doc.creatorDocAprId,
        doc.bookRef,
        doc.exactPageLetters,
        ...(doc.requiredSigners || []).map((s) => `${s.username} ${s.citizenDocId} ${s.exactSignWords || ''}`),
        ...(doc.linkedDocs || []).map((l) => `${l.docId} ${l.label} ${l.ownerLabel}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [relevantDocs, subTab, statusFilter, searchQuery, portalMode, scopedCitizen, scopedMerchant, merchants, isGovOperator, nowMs]);

  // Suggestions for Doc ID picker — filtered by BOTH ID Type and optional CZ ID!
  const linkedDocSuggestions = useMemo(() => {
    const czFilter = pickLinkCzId.trim().toLowerCase();
    const matchCz = (id?: string) => !czFilter || (id || '').toLowerCase() === czFilter;

    if (pickLinkType === 'CZ') {
      return citizens
        .filter((c) => matchCz(c.docId))
        .slice(0, 60)
        .map((c) => ({ id: c.docId, label: `${c.username} (${c.docId})`, czId: c.docId }));
    }
    if (pickLinkType === 'Plot') {
      return plots
        .filter((p) => {
          if (matchCz(p.citizenDocId)) return true;
          if (p.ownerBusinessDocId) {
            const mr = merchants.find((m) => m.docId === p.ownerBusinessDocId);
            return matchCz(mr?.citizenDocId);
          }
          return false;
        })
        .slice(0, 60)
        .map((p) => ({
          id: p.docId,
          label: `${p.name} (${p.docId})`,
          czId: p.citizenDocId || '',
        }));
    }
    if (pickLinkType === 'Business') {
      return merchants
        .filter((m) => matchCz(m.citizenDocId) || (czFilter && (m.managerCitizenDocIds || []).some((id) => id.toLowerCase() === czFilter)))
        .slice(0, 60)
        .map((m) => ({
          id: m.docId,
          label: `${m.businessName || m.docId} (${m.docId})`,
          czId: m.citizenDocId || '',
        }));
    }
    if (pickLinkType === 'BankAccount') {
      return bankAccounts
        .filter((b) => matchCz(b.citizenDocId))
        .slice(0, 60)
        .map((b) => ({
          id: b.docId,
          label: `${b.accountLabel || b.accountType || 'Bank'} (${b.docId})`,
          czId: b.citizenDocId || '',
        }));
    }
    if (pickLinkType === 'Card') {
      return bankCards
        .filter((c) => matchCz(c.citizenDocId))
        .slice(0, 60)
        .map((c) => ({
          id: c.docId,
          label: `Card •••• ${c.cardLast4 || c.docId} (${c.docId})`,
          czId: c.citizenDocId || '',
        }));
    }
    if (pickLinkType === 'Pass') {
      return passes
        .filter((p) => matchCz(p.citizenDocId))
        .slice(0, 60)
        .map((p) => ({
          id: p.docId,
          label: `${p.citizenUsername} (${p.docId})`,
          czId: p.citizenDocId || '',
        }));
    }
    if (pickLinkType === 'Bill') {
      return bills
        .filter((b) => matchCz(b.buyerCitizenDocId) || matchCz(b.sellerCitizenDocId))
        .slice(0, 60)
        .map((b) => ({
          id: b.docId,
          label: `${b.buyerUsername} · ${b.totalEmr} EMR (${b.docId})`,
          czId: b.buyerCitizenDocId || '',
        }));
    }
    if (pickLinkType === 'Transaction') {
      const out: { id: string; label: string; czId: string }[] = [];
      for (const bk of bankAccounts) {
        if (!matchCz(bk.citizenDocId)) continue;
        for (const tx of bk.transactions || []) {
          if (tx.txId && out.length < 60) {
            out.push({
              id: tx.txId,
              label: `${tx.txId} (${tx.type} · ${bk.docId})`,
              czId: bk.citizenDocId || '',
            });
          }
        }
      }
      return out;
    }
    return [];
  }, [pickLinkType, pickLinkCzId, citizens, plots, merchants, bankAccounts, bankCards, passes, bills]);

  const ensureAutoPhysicalIds = () => {
    setFormDocId((prev) => prev.trim() || generateDocId('LG', 'PHY'));
    setFormCreatorLegalDocId((prev) => prev.trim() || generateDocId('LGC', 'CRT'));
    setFormCreatorDocAprId((prev) => prev.trim() || generateDocId('APR', 'LGD'));
    setFormEnteredInSystemAt((prev) => prev || new Date().toISOString());
    setFormCreatorId((prev) =>
      prev.trim() ||
      (portalMode === 'cz_app' && scopedCitizen
        ? scopedCitizen.docId
        : portalMode === 'business' && scopedMerchant
        ? scopedMerchant.docId
        : operatorSession?.officialMark || 'GOV-OFFICE')
    );
  };

  const resetForm = (nextMode?: LegalDocSignMode) => {
    setEditingDoc(null);
    const mode = nextMode || (portalMode === 'gov_office' ? 'physical' : 'e_sign');
    setFormSignMode(mode);
    setFormDocId(mode === 'physical' ? generateDocId('LG', 'PHY') : '');
    setFormLegalType('two_side');
    setFormTitle('');
    setFormInfo('');
    setFormFullTerms('');
    setFormValidityMode('none');
    setFormValidityValue('');
    setFormTextCanBeStopped(true);
    setFormCompletionApproverCzId('');
    setFormStopDelayMinutes(DEFAULT_STOP_DELAY_MINUTES);
    setFormBookRef('');
    setFormExactLetters('');
    setFormGovBuildingId(defaultGovBuilding?.id || '');
    setFormCreatorId(
      portalMode === 'cz_app' && scopedCitizen
        ? scopedCitizen.docId
        : portalMode === 'business' && scopedMerchant
        ? scopedMerchant.docId
        : operatorSession?.officialMark || 'GOV-OFFICE'
    );
    setFormCreatorLegalDocId(mode === 'physical' ? generateDocId('LGC', 'CRT') : '');
    setFormCreatorDocAprId(mode === 'physical' ? generateDocId('APR', 'LGD') : '');
    setFormEnteredInSystemAt(mode === 'physical' ? new Date().toISOString() : '');
    setFormNotes('');
    setFormSigners(
      portalMode === 'cz_app' && scopedCitizen && mode === 'e_sign'
        ? [
            {
              citizenDocId: scopedCitizen.docId,
              username: scopedCitizen.username,
              roleLabel: 'Creator / Party',
              signed: false,
            },
          ]
        : []
    );
    setFormLinkedDocs([]);
    setFormWildcardRules([]);
    setPickSignerCzId('');
    setPickSignerRole('');
    setPickSignerExactWords('');
    setPickLinkSymbol('-');
    setPickLinkType('BankAccount');
    setPickLinkCzId(scopedCitizen?.docId || '');
    setPickLinkId('');
    setPickLinkLabel('');
  };

  const openCreateTab = () => {
    resetForm(portalMode === 'gov_office' ? 'physical' : 'e_sign');
    setSubTab('create');
  };

  const openEditPhysicalDoc = (doc: LegalDocRecord) => {
    setEditingDoc(doc);
    setFormSignMode(doc.signMode);
    setFormDocId(doc.docId?.trim() || generateDocId('LG', 'PHY'));
    setFormLegalType(doc.legalType);
    setFormTitle(doc.title);
    setFormInfo(doc.info);
    setFormFullTerms(doc.fullTerms || '');
    setFormValidityMode(doc.validityMode || 'none');
    setFormValidityValue(doc.validityValue || '');
    setFormTextCanBeStopped(Boolean(doc.textCanBeStopped));
    setFormCompletionApproverCzId(doc.completionApproverCitizenDocId || '');
    setFormStopDelayMinutes(
      typeof doc.stopDelayMinutes === 'number'
        ? doc.stopDelayMinutes
        : DEFAULT_STOP_DELAY_MINUTES
    );
    setFormBookRef(doc.bookRef || '');
    setFormExactLetters(doc.exactPageLetters || '');
    setFormGovBuildingId(doc.govBuildingId || defaultGovBuilding?.id || '');
    setFormCreatorId(doc.creatorId?.trim() || operatorSession?.officialMark || 'GOV-OFFICE');
    setFormCreatorLegalDocId(doc.creatorLegalDocId?.trim() || generateDocId('LGC', 'CRT'));
    setFormCreatorDocAprId(doc.creatorDocAprId?.trim() || generateDocId('APR', 'LGD'));
    setFormEnteredInSystemAt(doc.enteredInSystemAt || new Date().toISOString());
    setFormNotes(doc.notes || '');
    setFormSigners(doc.requiredSigners || []);
    setFormLinkedDocs(doc.linkedDocs || []);
    setFormWildcardRules(doc.wildcardRules || []);
    setPickLinkSymbol('-');
    setPickLinkType('BankAccount');
    setPickLinkCzId(scopedCitizen?.docId || '');
    setPickLinkId('');
    setPickLinkLabel('');
    setPickSignerExactWords('');
    setSubTab('create');
  };

  const handleAddSigner = () => {
    const cz = citizens.find(
      (c) => c.docId.toLowerCase() === pickSignerCzId.trim().toLowerCase()
    );
    if (!cz) {
      notify('Select a valid Citizen (CZ ID) for the signer.', 'info');
      return;
    }
    if (formSigners.some((s) => s.citizenDocId === cz.docId)) {
      notify(`${cz.username} is already in the signer list.`, 'info');
      return;
    }
    const maxAllowed = LEGAL_DOC_PARTY_META[formLegalType].maxSigners;
    if (formSigners.length >= maxAllowed) {
      notify(
        `${LEGAL_DOC_PARTY_META[formLegalType].label} allows up to ${maxAllowed} signer${maxAllowed === 1 ? '' : 's'}. Switch type to Multiple for more.`,
        'info'
      );
      return;
    }
    const cleanedExact = pickSignerExactWords.trim();
    const signer: LegalDocSigner = {
      citizenDocId: cz.docId,
      username: cz.username,
      roleLabel: pickSignerRole.trim() || undefined,
      signed: formSignMode === 'physical' ? Boolean(cleanedExact) : false,
      ...(formSignMode === 'physical' && cleanedExact
        ? { signedVia: 'physical_book', exactSignWords: cleanedExact.slice(0, 2000) }
        : {}),
    };
    setFormSigners((prev) => [...prev, signer]);
    setPickSignerExactWords('');

    if (autoLinkSignerCz) {
      const alreadyLinked = formLinkedDocs.some(
        (l) => l.docType === 'CZ' && l.docId.toLowerCase() === cz.docId.toLowerCase()
      );
      if (!alreadyLinked) {
        const meta = resolveLinkedDocMetadata({
          docType: 'CZ',
          docId: cz.docId,
          citizens,
          plots,
          merchants,
          bankAccounts,
          bankCards,
          passes,
          bills,
          customLabel: `Signer CZ: ${cz.username} (${cz.docId})`,
        });
        setFormLinkedDocs((prev) => [
          ...prev,
          {
            id: makeLocalId('ld'),
            ...meta,
            verified: false,
            verifiedStatus: 'Pending',
          },
        ]);
      }
    }
    setPickSignerCzId('');
    setPickSignerRole('');
  };

  const handleAddLinkedDoc = () => {
    const symMeta = LINK_SYMBOL_META[pickLinkSymbol];
    const typeInfo =
      LINK_ID_TYPE_CODES.find((t) => t.docType === pickLinkType) || LINK_ID_TYPE_CODES[0];
    const rawId = pickLinkId.trim();
    const rawCz = pickLinkCzId.trim();

    if (symMeta.requiresDocId && !rawId) {
      notify(
        `Enter or pick a ${typeInfo.code} Doc ID (not needed only for *# and *-#).`,
        'info'
      );
      return;
    }

    const entry = buildSingleLinkedDocEntry({
      id: makeLocalId('ld'),
      symbol: pickLinkSymbol,
      docType: pickLinkType,
      idCode: typeInfo.code,
      scopeCitizenDocId: rawCz || undefined,
      docId: rawId || undefined,
      customLabel: pickLinkLabel.trim() || undefined,
      customOwnerType: pickLinkType === 'Other' ? pickLinkOwnerType : undefined,
      data: registryData,
    });

    const exists = formLinkedDocs.some(
      (l) =>
        l.docType === entry.docType &&
        (l.linkSymbol || '-') === (entry.linkSymbol || '-') &&
        l.docId.toLowerCase() === entry.docId.toLowerCase()
    );
    if (exists) {
      notify(`Entry "${entry.docId}" is already added.`, 'info');
      return;
    }

    setFormLinkedDocs((prev) => [...prev, entry].slice(0, 40));
    setPickLinkId('');
    setPickLinkLabel('');
    notify(`Added 1 linked entry: ${entry.docId}`, 'success');
  };

  const handleRemoveLinkedDoc = (localId: string) => {
    setFormLinkedDocs((prev) => prev.filter((l) => l.id !== localId));
  };

  const handleSaveLegalDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = formTitle.trim();
    const cleanInfo = formInfo.trim();

    if (!cleanTitle) {
      notify('Enter a Legal Doc title.', 'info');
      return;
    }
    if (!cleanInfo) {
      notify('Enter the agreement info text.', 'info');
      return;
    }
    if (formValidityMode !== 'none' && !formValidityValue.trim()) {
      notify(
        formValidityMode === 'date'
          ? 'Pick a Validity Date (or choose None / No expiry).'
          : 'Enter the Validity condition text (or choose None / No expiry).',
        'info'
      );
      return;
    }
    if (formValidityMode === 'text' && !formCompletionApproverCzId.trim()) {
      notify('Select the Citizen (CZ) who must mark this text condition completed to stop access.', 'info');
      return;
    }

    if (formSignMode === 'physical' && portalMode !== 'gov_office') {
      notify('Physical Sign docs can only be entered by a Gov Worker inside a Gov Office Building.', 'error');
      return;
    }

    const partyMeta = LEGAL_DOC_PARTY_META[formLegalType];
    if (formSignMode === 'e_sign') {
      if (formSigners.length < partyMeta.minSigners || formSigners.length > partyMeta.maxSigners) {
        notify(
          `${partyMeta.label} E-Sign requires ${
            partyMeta.minSigners === partyMeta.maxSigners
              ? `${partyMeta.minSigners}`
              : `${partyMeta.minSigners}–${partyMeta.maxSigners}`
          } signer${partyMeta.maxSigners === 1 ? '' : 's'}. Currently ${formSigners.length}.`,
          'info'
        );
        return;
      }
    }

    const isCreate = !editingDoc;
    const creatorType: LegalDocCreatorType = editingDoc
      ? editingDoc.creatorType
      : portalMode === 'cz_app'
      ? 'citizen'
      : portalMode === 'business'
      ? 'business'
      : 'government';

    const creatorId = (
      editingDoc?.creatorId?.trim() ||
      formCreatorId.trim() ||
      (portalMode === 'cz_app' && scopedCitizen
        ? scopedCitizen.docId
        : portalMode === 'business' && scopedMerchant
        ? scopedMerchant.docId
        : operatorSession?.officialMark || 'GOV-OFFICE')
    ).slice(0, 60);

    const creatorName = editingDoc
      ? editingDoc.creatorName
      : portalMode === 'cz_app' && scopedCitizen
      ? scopedCitizen.username
      : portalMode === 'business' && scopedMerchant
      ? scopedMerchant.businessName || scopedMerchant.docId
      : operatorSession?.displayName || operatorSession?.officialMark || 'Government Office';

    const madeByMark = editingDoc
      ? editingDoc.madeByMark
      : portalMode === 'cz_app' && scopedCitizen
      ? `CZ:${scopedCitizen.docId}`
      : portalMode === 'business' && scopedMerchant
      ? `BIZ:${scopedMerchant.docId}`
      : operatorSession?.officialMark || 'GOV-ADMIN';

    const chosenBuilding =
      formSignMode === 'physical'
        ? buildings.find((b) => b.id === formGovBuildingId) || defaultGovBuilding
        : null;

    // Auto-generated, non-changeable IDs once entered into the system
    const finalDocId =
      formSignMode === 'e_sign'
        ? editingDoc?.docId || generateDocId('LG', 'ESN')
        : editingDoc?.docId?.trim() || formDocId.trim() || generateDocId('LG', 'PHY');

    const finalCreatorLegalDocId =
      formSignMode === 'physical'
        ? editingDoc?.creatorLegalDocId?.trim() ||
          formCreatorLegalDocId.trim() ||
          generateDocId('LGC', 'CRT')
        : editingDoc?.creatorLegalDocId?.trim() || formCreatorLegalDocId.trim() || undefined;

    const finalCreatorDocAprId =
      formSignMode === 'physical'
        ? editingDoc?.creatorDocAprId?.trim() ||
          formCreatorDocAprId.trim() ||
          generateDocId('APR', 'LGD')
        : editingDoc?.creatorDocAprId?.trim() || formCreatorDocAprId.trim() || undefined;

    const finalEnteredInSystemAt =
      formSignMode === 'physical'
        ? editingDoc?.enteredInSystemAt?.trim() ||
          formEnteredInSystemAt.trim() ||
          new Date().toISOString()
        : editingDoc?.enteredInSystemAt;

    const docKey = editingDoc
      ? editingDoc.id
      : finalDocId
      ? `ld_${finalDocId.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`
      : `ld_draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const draftRecord: LegalDocRecord = {
      id: docKey,
      docId: finalDocId,
      signMode: formSignMode,
      legalType: formLegalType,
      title: cleanTitle,
      info: cleanInfo,
      fullTerms: formFullTerms.trim() || undefined,
      validityMode: formValidityMode,
      validityValue: formValidityMode === 'none' ? undefined : formValidityValue.trim() || undefined,
      textCanBeStopped: formValidityMode === 'text' ? formTextCanBeStopped : undefined,
      completionApproverCitizenDocId:
        formValidityMode === 'text' ? formCompletionApproverCzId.trim() || undefined : undefined,
      completionApproverUsername:
        formValidityMode === 'text'
          ? citizens.find((c) => c.docId === formCompletionApproverCzId.trim())?.username ||
            editingDoc?.completionApproverUsername
          : undefined,
      conditionCompleted: editingDoc?.conditionCompleted,
      conditionCompletedAt: editingDoc?.conditionCompletedAt,
      conditionCompletionNote: editingDoc?.conditionCompletionNote,
      stopDelayMinutes:
        formValidityMode === 'none' || (formValidityMode === 'text' && formTextCanBeStopped)
          ? Math.max(0, Math.min(MAX_STOP_DELAY_MINUTES, Math.round(formStopDelayMinutes)))
          : undefined,
      stopRequestedAt: editingDoc?.stopRequestedAt,
      stopEffectiveAt: editingDoc?.stopEffectiveAt,
      stopRequestedByMark: editingDoc?.stopRequestedByMark,
      stopReason: editingDoc?.stopReason,
      status: editingDoc?.status === 'Revoked' ? 'Revoked' : 'Invalid_Incomplete',
      creatorType,
      creatorId,
      creatorName,
      creatorLegalDocId: finalCreatorLegalDocId,
      creatorDocAprId: finalCreatorDocAprId,
      enteredByGovWorker:
        formSignMode === 'physical'
          ? Boolean(editingDoc?.enteredByGovWorker || isGovOperator)
          : undefined,
      enteredInSystemAt: finalEnteredInSystemAt,
      govBuildingId: formSignMode === 'physical' ? chosenBuilding?.id || editingDoc?.govBuildingId : undefined,
      govBuildingDocId:
        formSignMode === 'physical'
          ? chosenBuilding?.docId || editingDoc?.govBuildingDocId
          : undefined,
      govBuildingName:
        formSignMode === 'physical'
          ? chosenBuilding?.name || editingDoc?.govBuildingName
          : undefined,
      bookRef: formSignMode === 'physical' ? formBookRef.trim() || undefined : undefined,
      exactPageLetters:
        formSignMode === 'physical' ? formExactLetters.trim() || undefined : undefined,
      requiredSigners: formSigners,
      linkedDocs: formLinkedDocs,
      wildcardRules: formWildcardRules.length > 0 ? formWildcardRules : undefined,
      madeByMark,
      approvedByMark: editingDoc?.approvedByMark,
      notes: formNotes.trim() || undefined,
    };

    const report = evaluateLegalDocValidity(draftRecord);
    draftRecord.status =
      getLegalDocStopStatus(draftRecord).state === 'stopping'
        ? 'Stopping'
        : report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc(
        'legalDocs',
        docKey,
        sanitizeLegalDocForFirestore(draftRecord),
        isCreate
      );
      if (isCreate) {
        notify(
          formSignMode === 'e_sign'
            ? `E-Sign Legal Doc ${finalDocId} created! Signers must sign inside the CZ App.`
            : `Physical Legal Doc saved (${getLegalDocStatusBadge(report.computedStatus).label}).`,
          report.isFullyValid ? 'success' : 'info'
        );
      } else {
        notify(
          `Legal Doc updated — Status: ${getLegalDocStatusBadge(report.computedStatus).label}.`,
          report.isFullyValid ? 'success' : 'info'
        );
      }
      resetForm();
      setExpandedDocId(docKey);
      setSubTab('all');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save Legal Doc.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmESign = async (doc: LegalDocRecord) => {
    const signer = canSignerESignHere({
      doc,
      portalMode,
      activeCitizen: scopedCitizen,
    });
    if (!signer || !scopedCitizen) {
      notify('E-Sign signatures can ONLY be added by the citizen inside the CZ App.', 'error');
      return;
    }
    const sigText = signatureInput.trim() || scopedCitizen.username;
    const nowIso = new Date().toISOString();
    const updatedSigners: LegalDocSigner[] = (doc.requiredSigners || []).map((s) =>
      s.citizenDocId === scopedCitizen.docId
        ? {
            ...s,
            signed: true,
            signedAt: nowIso,
            signedVia: 'cz_app',
            signatureText: sigText.slice(0, 80),
          }
        : s
    );

    const nextDoc: LegalDocRecord = {
      ...doc,
      requiredSigners: updatedSigners,
    };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc(
        'legalDocs',
        doc.id,
        sanitizeLegalDocForFirestore(nextDoc),
        false
      );
      setSigningDocKey(null);
      setSignatureInput('');
      notify(
        report.isFullyValid
          ? `Signed! Legal Doc ${doc.docId} is now FULLY VALID.`
          : `E-Signature added (${report.signedCount}/${report.totalSigners} signed).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add signature.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyLinkedDoc = async (
    doc: LegalDocRecord,
    linkedDoc: LegalDocLinkedDoc,
    decision: 'Verified' | 'Declined',
    note?: string
  ) => {
    const allowed = canVerifyLinkedDocHere({
      linkedDoc,
      portalMode,
      activeCitizen: scopedCitizen,
      scopedMerchant,
      merchants,
      isGovOperator,
    });
    if (!allowed) {
      notify('You are not authorized to verify this linked document here.', 'error');
      return;
    }

    const mark =
      portalMode === 'gov_office'
        ? operatorSession?.officialMark || 'GOV-OFFICE'
        : portalMode === 'business' && scopedMerchant
        ? `BIZ:${scopedMerchant.docId}`
        : scopedCitizen
        ? `CZ:${scopedCitizen.docId}`
        : 'OWNER';

    const nowIso = new Date().toISOString();
    const updatedLinked: LegalDocLinkedDoc[] = (doc.linkedDocs || []).map((ld) =>
      ld.id === linkedDoc.id
        ? {
            ...ld,
            verified: decision === 'Verified',
            verifiedStatus: decision,
            verifiedByMark: mark,
            verifiedAt: nowIso,
            ...(note?.trim() ? { verifyNote: note.trim().slice(0, 200) } : {}),
          }
        : ld
    );

    const nextDoc: LegalDocRecord = {
      ...doc,
      linkedDocs: updatedLinked,
      ...(decision === 'Verified' && portalMode === 'gov_office'
        ? { approvedByMark: mark }
        : {}),
    };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc(
        'legalDocs',
        doc.id,
        sanitizeLegalDocForFirestore(nextDoc),
        false
      );
      setDeclineKey(null);
      setDeclineNote('');
      notify(
        decision === 'Verified'
          ? report.isFullyValid
            ? `Linked doc verified! Legal Doc ${doc.docId || '(draft)'} is now FULLY VALID.`
            : `Verified ${linkedDoc.docType} ${linkedDoc.docId}. (${report.verifiedDocsCount}/${report.totalLinkedDocs} verified)`
          : `Declined verification for ${linkedDoc.docType} ${linkedDoc.docId}.`,
        decision === 'Verified' ? 'success' : 'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Verification update failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAllLinkedDocs = async (doc: LegalDocRecord) => {
    const verifiableIds = new Set(
      (doc.linkedDocs || [])
        .filter((ld) =>
          canVerifyLinkedDocHere({
            linkedDoc: ld,
            portalMode,
            activeCitizen: scopedCitizen,
            scopedMerchant,
            merchants,
            isGovOperator,
          })
        )
        .map((ld) => ld.id)
    );
    if (verifiableIds.size === 0) {
      notify('No pending linked docs left for you to verify on this document.', 'info');
      return;
    }
    const mark =
      portalMode === 'gov_office'
        ? operatorSession?.officialMark || 'GOV-OFFICE'
        : portalMode === 'business' && scopedMerchant
        ? `BIZ:${scopedMerchant.docId}`
        : scopedCitizen
        ? `CZ:${scopedCitizen.docId}`
        : 'OWNER';
    const nowIso = new Date().toISOString();
    const updatedLinked: LegalDocLinkedDoc[] = (doc.linkedDocs || []).map((ld) =>
      verifiableIds.has(ld.id)
        ? {
            ...ld,
            verified: true,
            verifiedStatus: 'Verified',
            verifiedByMark: mark,
            verifiedAt: nowIso,
          }
        : ld
    );
    const nextDoc: LegalDocRecord = {
      ...doc,
      linkedDocs: updatedLinked,
      ...(portalMode === 'gov_office' ? { approvedByMark: mark } : {}),
    };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      notify(
        report.isFullyValid
          ? `Verified all ${verifiableIds.size} linked doc${verifiableIds.size === 1 ? '' : 's'}! Legal Doc is now FULLY VALID.`
          : `Verified all ${verifiableIds.size} of your linked doc${verifiableIds.size === 1 ? '' : 's'} (${report.verifiedDocsCount}/${report.totalLinkedDocs} verified).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Bulk verification failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUndoESign = async (doc: LegalDocRecord, signer: LegalDocSigner) => {
    if (portalMode !== 'cz_app' || !scopedCitizen || signer.citizenDocId !== scopedCitizen.docId) {
      notify('Only the signing citizen inside the CZ App can undo their E-Sign.', 'error');
      return;
    }
    const win = getESignUndoWindow(signer);
    if (!win.canUndo) {
      notify('E-Sign can only be undone within 1 hour of signing.', 'info');
      return;
    }
    const updatedSigners: LegalDocSigner[] = (doc.requiredSigners || []).map((s) =>
      s.citizenDocId === signer.citizenDocId
        ? {
            citizenDocId: s.citizenDocId,
            username: s.username,
            ...(s.roleLabel ? { roleLabel: s.roleLabel } : {}),
            signed: false,
          }
        : s
    );
    const nextDoc: LegalDocRecord = { ...doc, requiredSigners: updatedSigners };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      notify('Your E-Signature has been undone (document returned to Pending E-Sign).', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not undo E-Sign.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUndoPhysicalApproval = async (
    doc: LegalDocRecord,
    linkedDoc: LegalDocLinkedDoc
  ) => {
    const allowed = canUndoPhysicalApprovalHere({
      doc,
      linkedDoc,
      portalMode,
      activeCitizen: scopedCitizen,
      scopedMerchant,
      merchants,
      isGovOperator,
    });
    if (!allowed) {
      notify('Physical sign approval can only be undone by the owner within 2 hours of approving.', 'info');
      return;
    }
    const updatedLinked: LegalDocLinkedDoc[] = (doc.linkedDocs || []).map((ld) =>
      ld.id === linkedDoc.id
        ? {
            ...ld,
            verified: false,
            verifiedStatus: 'Pending',
            verifiedByMark: undefined,
            verifiedAt: undefined,
            verifyNote: undefined,
          }
        : ld
    );
    const nextDoc: LegalDocRecord = { ...doc, linkedDocs: updatedLinked };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      notify(`Approval undone for ${linkedDoc.docId} (verification reset to Pending; access is not revoked).`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not undo approval.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestStop = async (doc: LegalDocRecord) => {
    const now = Date.now();
    const stopCheck = getLegalDocStopStatus(doc, now);
    if (!stopCheck.canStopManually) {
      notify(stopCheck.cannotStopReason || 'This document cannot be stopped manually.', 'info');
      return;
    }
    const delayMins = stopCheck.delayMinutes;
    const requestedAt = new Date(now).toISOString();
    const effectiveAt = new Date(now + delayMins * 60000).toISOString();
    const mark =
      portalMode === 'gov_office'
        ? operatorSession?.officialMark || 'GOV-OFFICE'
        : portalMode === 'business' && scopedMerchant
        ? `BIZ:${scopedMerchant.docId}`
        : scopedCitizen
        ? `CZ:${scopedCitizen.docId}`
        : 'OWNER';

    const nextDoc: LegalDocRecord = {
      ...doc,
      stopDelayMinutes: delayMins,
      stopRequestedAt: requestedAt,
      stopEffectiveAt: effectiveAt,
      stopRequestedByMark: mark,
      ...(stopReasonInput.trim() ? { stopReason: stopReasonInput.trim().slice(0, 300) } : {}),
      status: delayMins === 0 ? 'Revoked' : 'Stopping',
    };

    setBusy(true);
    try {
      await upsertDoc(
        'legalDocs',
        doc.id,
        sanitizeLegalDocForFirestore(nextDoc),
        false
      );
      setConfirmRevokeKey(null);
      setStopReasonInput('');
      setNowMs(Date.now());
      notify(
        delayMins === 0
          ? `Legal Doc ${doc.docId || doc.title} has been stopped and is now INVALID.`
          : `Stop timer started (${formatStopDelayLabel(delayMins)}). Doc becomes INVALID at ${formatDateTime(effectiveAt)}.`,
        'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not start stop timer.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkConditionCompleted = async (doc: LegalDocRecord) => {
    if (
      portalMode !== 'cz_app' ||
      !scopedCitizen ||
      doc.completionApproverCitizenDocId !== scopedCitizen.docId
    ) {
      notify('Only the selected Citizen (CZ) inside the CZ App can mark this condition completed.', 'error');
      return;
    }
    const nowIso = new Date().toISOString();
    const nextDoc: LegalDocRecord = {
      ...doc,
      conditionCompleted: true,
      conditionCompletedAt: nowIso,
      ...(completeNoteInput.trim()
        ? { conditionCompletionNote: completeNoteInput.trim().slice(0, 300) }
        : {}),
      status: 'Revoked',
    };

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      setConfirmCompleteKey(null);
      setCompleteNoteInput('');
      setNowMs(Date.now());
      notify(`Condition marked completed by ${scopedCitizen.username}. Access stopped (INVALID).`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not mark condition completed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelStop = async (doc: LegalDocRecord) => {
    const info = getLegalDocStopStatus(doc, Date.now());
    if (info.state !== 'stopping') {
      notify('This document can no longer be resumed — its stop timer has already finished.', 'info');
      return;
    }
    const clearedDoc: LegalDocRecord = {
      ...doc,
      stopRequestedAt: undefined,
      stopEffectiveAt: undefined,
      stopRequestedByMark: undefined,
      stopReason: undefined,
      status: 'Invalid_Incomplete',
    };
    const report = evaluateLegalDocValidity(clearedDoc, Date.now());
    clearedDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc(
        'legalDocs',
        doc.id,
        sanitizeLegalDocForFirestore(clearedDoc),
        false
      );
      setNowMs(Date.now());
      notify(`Stop timer canceled for ${doc.docId || doc.title}. Document remains active.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not cancel stop timer.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeStoppedDoc = async (doc: LegalDocRecord) => {
    const nextDoc: LegalDocRecord = { ...doc, status: 'Revoked' };
    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      setNowMs(Date.now());
      notify(`Legal Doc ${doc.docId || doc.title} finalized as INVALID · Stopped.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not finalize stopped status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCzPreCheckSign = async (doc: LegalDocRecord, signer: LegalDocSigner) => {
    if (portalMode !== 'cz_app' || !scopedCitizen || signer.citizenDocId !== scopedCitizen.docId) {
      notify('Only the matching citizen inside the CZ App can run the sign pre-checker.', 'error');
      return;
    }
    const key = `${doc.id}:${signer.citizenDocId}`;
    const entered = (preCheckInputs[key] || '').trim();
    if (!entered) {
      notify('Enter the words you wrote in the physical book to check.', 'info');
      return;
    }
    const result = compareCzSignPreCheck(entered, signer.exactSignWords || '');
    const nowIso = new Date().toISOString();
    const updatedSigners: LegalDocSigner[] = (doc.requiredSigners || []).map((s) =>
      s.citizenDocId === signer.citizenDocId
        ? {
            ...s,
            czSignCheckStatus: result,
            czSignCheckedAt: nowIso,
            czSignCheckedText: entered.slice(0, 2000),
          }
        : s
    );
    const nextDoc: LegalDocRecord = { ...doc, requiredSigners: updatedSigners };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      notify(
        result === 'Matched'
          ? 'Sign check matched the words recorded from the physical book.'
          : 'Mismatch flagged — book marked Not Validated / Verification Pending for review.',
        result === 'Matched' ? 'success' : 'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save sign check.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDisputePhysicalSign = async (doc: LegalDocRecord, signer: LegalDocSigner) => {
    if (portalMode !== 'cz_app' || !scopedCitizen || signer.citizenDocId !== scopedCitizen.docId) {
      notify('Only the listed citizen inside the CZ App can dispute their physical sign.', 'error');
      return;
    }
    const win = getPhysicalDisputeWindow(doc);
    if (!win.isOpen) {
      notify('The 3-day dispute window for this physical document has closed.', 'info');
      return;
    }
    const nowIso = new Date().toISOString();
    const updatedSigners: LegalDocSigner[] = (doc.requiredSigners || []).map((s) =>
      s.citizenDocId === signer.citizenDocId
        ? {
            ...s,
            disputedBySigner: true,
            disputedAt: nowIso,
            ...(disputeReason.trim() ? { disputeReason: disputeReason.trim().slice(0, 400) } : {}),
          }
        : s
    );
    const nextDoc: LegalDocRecord = { ...doc, requiredSigners: updatedSigners };
    const report = evaluateLegalDocValidity(nextDoc);
    nextDoc.status = report.computedStatus;

    setBusy(true);
    try {
      await upsertDoc('legalDocs', doc.id, sanitizeLegalDocForFirestore(nextDoc), false);
      setDisputeTargetKey(null);
      setDisputeReason('');
      notify('Dispute recorded ("Not My Sign"). This document is no longer Valid.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit dispute.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = (val: string, label: string) => {
    navigator.clipboard?.writeText(val).then(
      () => notify(`Copied ${label}: ${val}`, 'success'),
      () => notify(`Copy failed — ${val}`, 'info')
    );
  };

  const canRevoke = (doc: LegalDocRecord): boolean => {
    if (doc.status === 'Revoked') return false;
    if (portalMode === 'gov_office' && isGovOperator) return true;
    if (portalMode === 'cz_app' && scopedCitizen && doc.creatorType === 'citizen' && doc.creatorId === scopedCitizen.docId) {
      return true;
    }
    if (portalMode === 'business' && scopedMerchant && doc.creatorType === 'business' && doc.creatorId === scopedMerchant.docId) {
      return true;
    }
    return false;
  };

  return (
    <div className={compact ? 'space-y-4' : 'space-y-5'}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                Legal Docs
              </h2>
              <p className="text-xs text-slate-500">
                {portalMode === 'cz_app' &&
                  'Sign E-Sign agreements exclusively in the CZ App & verify your linked documents.'}
                {portalMode === 'gov_office' &&
                  'Register Physical Sign book pages (GO Office), create E-Sign docs, and verify Gov-linked docs.'}
                {portalMode === 'business' &&
                  `Create E-Sign business agreements & verify linked docs owned by ${scopedMerchant?.businessName || 'your business'}.`}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateTab}
          className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>New Legal Doc</span>
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2.5">
        <button
          type="button"
          onClick={() => setSubTab('all')}
          className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
            subTab === 'all'
              ? 'bg-slate-900 text-white border-slate-900'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          All Docs ({relevantDocs.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('action')}
          className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
            subTab === 'action'
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <span>Needs Action</span>
          <span
            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
              subTab === 'action'
                ? 'bg-white/20 text-white'
                : actionDocsCount > 0
                ? 'bg-amber-100 text-amber-900'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {actionDocsCount}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            if (subTab !== 'create') openCreateTab();
          }}
          className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
            subTab === 'create'
              ? 'bg-indigo-700 text-white border-indigo-700'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          {editingDoc ? 'Edit Physical Doc' : 'Create Doc'}
        </button>
        <button
          type="button"
          onClick={() => setSubTab('verify')}
          className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
            subTab === 'verify'
              ? 'bg-emerald-700 text-white border-emerald-700'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Verify by Full ID</span>
        </button>
      </div>

      {/* Rules banner */}
      {portalMode !== 'gov_office' && subTab !== 'create' && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-start gap-2.5 text-xs text-slate-700">
          <Lock className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
          <p>
            <strong className="text-slate-900">Signing Policy:</strong> E-Sign documents can{' '}
            <strong>only</strong> be signed by the citizen inside the <strong>CZ App</strong>.
            Physical Sign book pages must be entered online by a{' '}
            <strong>Gov Worker in a Gov Office Building</strong> and remain{' '}
            <strong>INVALID</strong> until all 6 requirements &amp; owner verifications are complete.
          </p>
        </div>
      )}

      {/* Create / Edit View */}
      {subTab === 'create' && (
        <form
          onSubmit={(e) => void handleSaveLegalDoc(e)}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {editingDoc
                  ? `Update Physical Book Legal Doc${editingDoc.docId ? ` · ${editingDoc.docId}` : ' (Draft)'}`
                  : 'Create New Legal Document'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {formSignMode === 'e_sign'
                  ? 'Electronic agreement — signatures can only be added by citizens in the CZ App.'
                  : 'Physical book entry — remains INVALID until all 6 Gov Office & owner checks are complete.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setSubTab('all');
              }}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              aria-label="Cancel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Mode Toggle */}
          {!editingDoc && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFormSignMode('e_sign')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  formSignMode === 'e_sign'
                    ? 'bg-indigo-50 border-indigo-400 text-indigo-950'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-xs">
                  <FileSignature className="w-4 h-4 text-indigo-700" />
                  <span>E-Sign (CZ App Only)</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1">
                  Can be created here. Signatures can only be added by each citizen in the CZ App.
                </p>
              </button>

              {portalMode === 'gov_office' ? (
                <button
                  type="button"
                  onClick={() => {
                    setFormSignMode('physical');
                    ensureAutoPhysicalIds();
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    formSignMode === 'physical'
                      ? 'bg-amber-50 border-amber-400 text-amber-950'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs">
                    <BookOpenCheck className="w-4 h-4 text-amber-700" />
                    <span>Physical Sign (Book Entry)</span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1">
                    Gov Office Worker entry. Stays INVALID until all 6 requirements &amp; linked owner verifications pass.
                  </p>
                </button>
              ) : (
                <div className="p-3.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-500">
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-700">
                    <Lock className="w-4 h-4" />
                    <span>Physical Sign (Gov Office Only)</span>
                  </div>
                  <p className="text-[11px] mt-1">
                    Physical book documents must be entered online by a Gov Worker inside a Gov Office Building.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Core Agreement Details */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Document Title *
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g., Shop Access Agreement — Central Market"
                className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">
                Legal Doc Type (Parties) *
              </label>
              <select
                value={formLegalType}
                onChange={(e) => setFormLegalType(e.target.value as LegalDocPartyType)}
                className="w-full min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {(['one_side', 'two_side', 'multiple'] as LegalDocPartyType[]).map((key) => (
                  <option key={key} value={key}>
                    {LEGAL_DOC_PARTY_META[key].label} — {LEGAL_DOC_PARTY_META[key].hint}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Main Terms / Summary *
                </label>
                <span className="text-[10px] text-slate-500">
                  {formInfo.length}/2000 · Summary or full text if short
                </span>
              </div>
              <textarea
                required
                rows={3}
                maxLength={2000}
                value={formInfo}
                onChange={(e) => setFormInfo(e.target.value)}
                placeholder='Summarised terms (or full text if short), e.g., "I agree to give access to Plot PL-012 till 2027-06-30."'
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Full Terms <span className="font-normal text-slate-500">(Optional)</span>
                </label>
                <span className="text-[10px] text-slate-500">
                  {formFullTerms.length}/10000 · Leave empty if short text above is already complete
                </span>
              </div>
              <textarea
                rows={4}
                maxLength={10000}
                value={formFullTerms}
                onChange={(e) => setFormFullTerms(e.target.value)}
                placeholder="Paste or write the complete detailed terms and conditions if longer than the main summary above..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {/* Required Validity Date / Condition / None */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  <span>Validity Date / Condition *</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { mode: 'date', label: 'Exact Date' },
                      { mode: 'text', label: 'Text Condition' },
                      { mode: 'none', label: 'None (No Expiry)' },
                    ] as { mode: LegalDocValidityMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.mode}
                      type="button"
                      onClick={() => {
                        setFormValidityMode(opt.mode);
                        if (opt.mode === 'none') setFormValidityValue('');
                      }}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        formValidityMode === opt.mode
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              {formValidityMode === 'date' && (
                <input
                  type="date"
                  required
                  value={formValidityValue}
                  onChange={(e) => setFormValidityValue(e.target.value)}
                  className="w-full sm:w-auto min-w-[200px] min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                />
              )}
              {formValidityMode === 'text' && (
                <div className="space-y-3">
                  <input
                    type="text"
                    required
                    maxLength={200}
                    value={formValidityValue}
                    onChange={(e) => setFormValidityValue(e.target.value)}
                    placeholder='e.g., "till shop construction is completed"'
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-slate-800">
                      Selected CZ Who Must Mark Condition Completed (Required) *
                    </label>
                    <select
                      required
                      value={formCompletionApproverCzId}
                      onChange={(e) => setFormCompletionApproverCzId(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                    >
                      <option value="">Select Citizen (CZ) who confirms completion...</option>
                      {citizens.map((c) => (
                        <option key={c.id} value={c.docId}>
                          {c.username} · {c.docId}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-slate-500">
                      Only this CZ inside their <strong>CZ App</strong> can mark the condition completed to stop access.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-bold text-slate-700">Manual Stop Setting:</span>
                    <button
                      type="button"
                      onClick={() => setFormTextCanBeStopped(true)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        formTextCanBeStopped
                          ? 'bg-orange-700 text-white border-orange-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Stoppable with Timer
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormTextCanBeStopped(false)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        !formTextCanBeStopped
                          ? 'bg-slate-800 text-white border-slate-800'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Non-Stoppable (Completion Only)
                    </button>
                  </div>
                </div>
              )}
              {formValidityMode === 'none' && (
                <p className="text-[11px] text-slate-500">
                  Marked as <strong>No expiry (None)</strong>. This doc can be stopped using the wait timer below.
                </p>
              )}
            </div>

            {/* Stop Wait Time — only for 'none' or stoppable 'text' docs */}
            {formValidityMode === 'date' ? (
              <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-300 text-xs text-slate-700 flex items-start gap-2">
                <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                <p className="break-words">
                  <strong>Exact-Date Docs Cannot Be Stopped Early:</strong> This document remains active until its chosen end date and has no manual Stop button.
                </p>
              </div>
            ) : formValidityMode === 'text' && !formTextCanBeStopped ? (
              <div className="p-3.5 rounded-xl bg-slate-100 border border-slate-300 text-xs text-slate-700 flex items-start gap-2">
                <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                <p className="break-words">
                  <strong>Non-Stoppable Text Condition:</strong> Access can only be stopped when the selected CZ marks this condition completed inside their CZ App.
                </p>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-orange-50/50 border border-orange-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-orange-950 flex items-center gap-1.5">
                    <StopCircle className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                    <span>Stop Wait Time (Required before becoming INVALID) *</span>
                  </label>
                  <span className="text-[11px] font-semibold text-orange-900">
                    Current: {formatStopDelayLabel(formStopDelayMinutes)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {STOP_DELAY_PRESETS.map((preset) => (
                    <button
                      key={preset.minutes}
                      type="button"
                      onClick={() => setFormStopDelayMinutes(preset.minutes)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                        formStopDelayMinutes === preset.minutes
                          ? 'bg-orange-700 text-white border-orange-700'
                          : 'bg-white text-slate-700 border-orange-200 hover:bg-orange-50'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="text-[11px] font-medium text-slate-700" htmlFor="stop-delay-custom-min">
                    Custom (minutes):
                  </label>
                  <input
                    id="stop-delay-custom-min"
                    type="number"
                    min={0}
                    max={MAX_STOP_DELAY_MINUTES}
                    value={formStopDelayMinutes}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setFormStopDelayMinutes(
                        Number.isFinite(n) ? Math.max(0, Math.min(MAX_STOP_DELAY_MINUTES, Math.round(n))) : 0
                      );
                    }}
                    className="w-28 min-h-[34px] px-2.5 py-1 text-xs font-mono bg-white border border-orange-300 rounded-lg"
                  />
                  <span className="text-[11px] text-slate-600">
                    To make this doc invalid later, click <strong>Stop</strong> and wait this duration.
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Physical Book Requirements (Gov Office Only) */}
          {formSignMode === 'physical' && (
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-4">
              <div className="flex items-start gap-2">
                <BookOpenCheck className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-bold text-amber-950">
                    Physical Sign Book Details (6-Point Validity Gate)
                  </h4>
                  <p className="text-[11px] text-amber-900/80">
                    You may save an incomplete draft now. It will stay marked{' '}
                    <strong>INVALID · Incomplete</strong> until all 6 fields &amp; linked owner verifications are done.
                  </p>
                </div>
              </div>

              {/* Auto-Generated Locked Digital IDs Notice */}
              <div className="bg-white border border-amber-300 rounded-xl p-3 flex items-start gap-2 text-[11px] text-amber-950">
                <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p className="break-words">
                  <strong>Write these auto-generated IDs into the Physical Book:</strong> Doc ID, Creator ID, Creator Legal Doc ID, and Doc APR ID are auto-generated and{' '}
                  <strong>permanently locked (non-changeable)</strong> once entered in the system.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="space-y-1 min-w-0">
                  <label className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-700">
                    <span className="truncate">1. Doc ID (Auto · Locked)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(formDocId, 'Doc ID')}
                      className="text-indigo-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={formDocId}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-100 text-slate-800 border border-slate-300 rounded-xl cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    2. Gov Office Building (GO)
                  </label>
                  <select
                    value={formGovBuildingId}
                    onChange={(e) => setFormGovBuildingId(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="">Select Gov Office Building...</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.docId} · {b.name} ({b.officialMark})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Physical Book &amp; Page Ref
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={formBookRef}
                    onChange={(e) => setFormBookRef(e.target.value)}
                    placeholder="e.g., Book Vol. 3 · Page 19"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <label className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-700">
                    <span className="truncate">5a. Creator ID (Locked)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(formCreatorId, 'Creator ID')}
                      className="text-indigo-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={formCreatorId}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-100 text-slate-800 border border-slate-300 rounded-xl cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <label className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-700">
                    <span className="truncate">5b. Creator Legal Doc ID (Auto · Locked)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(formCreatorLegalDocId, 'Creator Legal Doc ID')}
                      className="text-indigo-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={formCreatorLegalDocId}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-100 text-slate-800 border border-slate-300 rounded-xl cursor-not-allowed"
                  />
                </div>

                <div className="space-y-1 min-w-0">
                  <label className="flex items-center justify-between gap-1 text-[11px] font-semibold text-slate-700">
                    <span className="truncate">5c. Creator Doc APR ID (Auto · Locked)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(formCreatorDocAprId, 'Creator Doc APR ID')}
                      className="text-indigo-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={formCreatorDocAprId}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-slate-100 text-slate-800 border border-slate-300 rounded-xl cursor-not-allowed"
                  />
                </div>
              </div>

              {formEnteredInSystemAt && (
                <p className="text-[11px] text-slate-600 font-mono break-all">
                  System Entry Stamp (Immutable · starts 3-day dispute window): {formatDateTime(formEnteredInSystemAt)} ({formEnteredInSystemAt})
                </p>
              )}

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700">
                  Whole-Page Header / Extra Text from Physical Book <span className="font-normal text-slate-500">(Optional — enter each person&apos;s exact sign words in Required Signers below)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={4000}
                  value={formExactLetters}
                  onChange={(e) => setFormExactLetters(e.target.value)}
                  placeholder="Optional: any shared heading or body text written on the physical book page..."
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>
          )}

          {/* Required Signers Builder */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-slate-900">
                  Required Signers ({formSigners.length})
                </h4>
                <p className="text-[11px] text-slate-500">
                  {LEGAL_DOC_PARTY_META[formLegalType].hint}
                </p>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoLinkSignerCz}
                  onChange={(e) => setAutoLinkSignerCz(e.target.checked)}
                />
                <span>Also add signer CZ ID to Linked Docs</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-5">
                <select
                  value={pickSignerCzId}
                  onChange={(e) => setPickSignerCzId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  <option value="">Select Citizen (CZ)...</option>
                  {citizens.map((c) => (
                    <option key={c.id} value={c.docId}>
                      {c.username} · {c.docId}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <input
                  type="text"
                  value={pickSignerRole}
                  onChange={(e) => setPickSignerRole(e.target.value)}
                  placeholder="Role label (optional, e.g. Buyer)"
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="button"
                  onClick={handleAddSigner}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 rounded-xl cursor-pointer"
                >
                  + Add Signer
                </button>
              </div>
            </div>

            {formSignMode === 'physical' && (
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-amber-900">
                  3. Exact words in this person&apos;s sign (from physical book)
                </label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={pickSignerExactWords}
                  onChange={(e) => setPickSignerExactWords(e.target.value)}
                  placeholder="Exact word-for-word text written inside this person's sign section in the physical book (can also be filled in below after adding)..."
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-amber-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            )}

            {formSigners.length > 0 && (
              <div className="space-y-2">
                {formSigners.map((s) => (
                  <div
                    key={s.citizenDocId}
                    className="p-3 rounded-xl bg-white border border-slate-200 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <UserCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                        <span className="font-semibold text-slate-900 break-words">{s.username}</span>
                        <span className="font-mono text-[11px] text-slate-500 break-all">{s.citizenDocId}</span>
                        {s.roleLabel && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {s.roleLabel}
                          </span>
                        )}
                        {formSignMode === 'physical' && (
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                              s.exactSignWords?.trim()
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {s.exactSignWords?.trim() ? 'Book words recorded' : 'Missing book sign words'}
                          </span>
                        )}
                      </div>
                      {!s.signed || formSignMode === 'physical' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setFormSigners((prev) =>
                              prev.filter((item) => item.citizenDocId !== s.citizenDocId)
                            )
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                          aria-label={`Remove signer ${s.username}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>

                    {formSignMode === 'physical' && (
                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                          Exact words written in physical book for {s.username}&apos;s sign
                        </label>
                        <textarea
                          rows={2}
                          maxLength={2000}
                          value={s.exactSignWords || ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormSigners((prev) =>
                              prev.map((item) =>
                                item.citizenDocId === s.citizenDocId
                                  ? {
                                      ...item,
                                      exactSignWords: val,
                                      signed: val.trim().length > 0,
                                      signedVia: 'physical_book',
                                    }
                                  : item
                              )
                            );
                          }}
                          placeholder={`Enter the exact words from ${s.username}'s sign section in the physical book...`}
                          className="w-full px-3 py-1.5 text-xs font-mono bg-amber-50/40 border border-amber-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Docs Builder (Single Entry: Symbol + ID Type + CZ ID + Doc ID) */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900">
                Linked Documents ({formLinkedDocs.length})
              </h4>
              <p className="text-[11px] text-slate-500 break-words">
                Pick Symbol → ID Type → CZ ID (auto-fills from Doc ID) → Doc ID (optional for <code className="font-mono bg-white px-1 rounded">*#</code> &amp; <code className="font-mono bg-white px-1 rounded">*-#</code>). Saved as <strong>one single entry</strong> in Linked IDs.
              </p>
            </div>

            {/* Step 1: Symbol selector */}
            <div className="space-y-1.5">
              <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-600">
                1. Link Symbol
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(['-', '*', '*#', '*-#', '*&_'] as LegalDocLinkSymbol[]).map((sym) => {
                  const meta = LINK_SYMBOL_META[sym];
                  const active = pickLinkSymbol === sym;
                  return (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setPickLinkSymbol(sym)}
                      className={`min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer transition-colors ${
                        active
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {meta.shortLabel}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5 break-words">
                <strong className="font-mono">{pickLinkSymbol}</strong>: {LINK_SYMBOL_META[pickLinkSymbol].hint}
              </p>
            </div>

            {/* Steps 2-4: ID Type, CZ ID (auto-fill), Doc ID (filtered) */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-3 space-y-1 min-w-0">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  2. ID Type
                </label>
                <select
                  value={pickLinkType}
                  onChange={(e) => {
                    setPickLinkType(e.target.value as LegalDocLinkedType);
                    setPickLinkId('');
                  }}
                  className="w-full min-h-[38px] px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  {LINK_ID_TYPE_CODES.map((opt) => (
                    <option key={opt.code} value={opt.docType}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4 space-y-1 min-w-0">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  3. CZ ID <span className="font-normal normal-case text-slate-400">(auto-fills from Doc ID)</span>
                </label>
                <select
                  value={pickLinkCzId}
                  onChange={(e) => {
                    setPickLinkCzId(e.target.value);
                    setPickLinkId('');
                  }}
                  className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                >
                  <option value="">Any Citizen (All CZ)</option>
                  {citizens.map((c) => (
                    <option key={c.id} value={c.docId}>
                      {c.docId} · {c.username}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-5 space-y-1 min-w-0">
                <label className="block text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  4. Doc ID{' '}
                  {!LINK_SYMBOL_META[pickLinkSymbol].requiresDocId && (
                    <span className="font-normal normal-case text-indigo-700">(optional for {pickLinkSymbol})</span>
                  )}
                </label>
                <input
                  list="legal-doc-link-suggestions"
                  type="text"
                  value={pickLinkId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setPickLinkId(nextId);
                    const foundCz = findOwningCitizenDocIdForDoc(pickLinkType, nextId, registryData);
                    if (foundCz) {
                      setPickLinkCzId(foundCz);
                    }
                  }}
                  placeholder={
                    LINK_SYMBOL_META[pickLinkSymbol].requiresDocId
                      ? `Pick/type ${LINK_ID_TYPE_CODES.find((t) => t.docType === pickLinkType)?.code || 'ID'} (${linkedDocSuggestions.length} matches)...`
                      : `Not needed for ${pickLinkSymbol} (leave blank)`
                  }
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                />
                <datalist id="legal-doc-link-suggestions">
                  {linkedDocSuggestions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-9">
                <input
                  type="text"
                  value={pickLinkLabel}
                  onChange={(e) => setPickLinkLabel(e.target.value)}
                  placeholder="Optional custom label for this linked entry..."
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="button"
                  onClick={handleAddLinkedDoc}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white hover:bg-indigo-800 rounded-xl cursor-pointer whitespace-nowrap"
                >
                  + Add Link Entry
                </button>
              </div>
            </div>

            {pickLinkType === 'Other' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={pickLinkOwnerType}
                  onChange={(e) => setPickLinkOwnerType(e.target.value as LegalDocOwnerType)}
                  className="w-full min-h-[36px] px-3 py-1 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  <option value="citizen">Owner: Citizen (CZ App verification)</option>
                  <option value="business">Owner: Business</option>
                  <option value="government">Owner: Government (Gov Office verification)</option>
                </select>
                {pickLinkOwnerType === 'citizen' && (
                  <select
                    value={pickLinkOwnerCzId}
                    onChange={(e) => setPickLinkOwnerCzId(e.target.value)}
                    className="w-full min-h-[36px] px-3 py-1 text-xs bg-white border border-slate-300 rounded-xl"
                  >
                    <option value="">Select Owner CZ...</option>
                    {citizens.map((c) => (
                      <option key={c.id} value={c.docId}>
                        {c.username} · {c.docId}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {formLinkedDocs.length > 0 && (
              <div className="space-y-1.5">
                {formLinkedDocs.map((ld) => {
                  const sym: LegalDocLinkSymbol = ld.linkSymbol || (ld.noAccessOnlyConnected ? '*' : '-');
                  const symMeta = LINK_SYMBOL_META[sym];
                  return (
                    <div
                      key={ld.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <Link2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5 break-words">
                            <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${symMeta.badgeClass}`}>
                              {symMeta.shortLabel}
                            </span>
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {ld.targetIdCode || ld.docType}
                            </span>
                            <span>{ld.label}</span>
                          </p>
                          <p className="text-[11px] text-slate-500 break-all">
                            Entry ID: <span className="font-mono">{ld.docId}</span> · Owner ({ld.ownerType}): {ld.ownerLabel}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveLinkedDoc(ld.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        aria-label={`Remove linked doc ${ld.docId}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Notes (Optional)
            </label>
            <input
              type="text"
              maxLength={400}
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              placeholder="Any filing notes or remarks..."
              className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setSubTab('all');
              }}
              className="min-h-[40px] px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] px-5 py-2 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-xl cursor-pointer"
            >
              {busy
                ? 'Saving...'
                : editingDoc
                ? 'Save Physical Doc Update'
                : formSignMode === 'e_sign'
                ? 'Issue E-Sign Legal Doc'
                : 'Save Physical Sign Entry'}
            </button>
          </div>
        </form>
      )}

      {/* Verify by Exact Full ID Sub-Tab (Strict Exact Match ONLY) */}
      {subTab === 'verify' && (() => {
        const matchedDoc = verifySubmittedId
          ? findLegalDocByExactId(legalDocs, verifySubmittedId)
          : null;
        const matchedReport = matchedDoc ? evaluateLegalDocValidity(matchedDoc, nowMs) : null;
        const matchedBadge = matchedReport ? getLegalDocStatusBadge(matchedReport.computedStatus) : null;
        const matchedWindow = matchedDoc?.signMode === 'physical' ? getPhysicalDisputeWindow(matchedDoc) : null;
        return (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Verify Legal Doc by Exact Full ID</span>
              </h3>
              <p className="text-xs text-slate-500 break-words">
                Enter the complete, exact Legal Doc ID (for example <code className="font-mono bg-slate-100 px-1 rounded">LG-PHY-...</code> or <code className="font-mono bg-slate-100 px-1 rounded">LG-ESN-...</code>). Partial searches and browsing are disabled to keep documents private.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                setVerifySubmittedId(verifyInput.trim());
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                autoComplete="off"
                value={verifyInput}
                onChange={(e) => {
                  setVerifyInput(e.target.value);
                  if (!e.target.value.trim()) setVerifySubmittedId('');
                }}
                placeholder="Paste exact full Legal Doc ID..."
                className="flex-1 min-w-0 min-h-[42px] px-3.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <button
                type="submit"
                className="min-h-[42px] px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl cursor-pointer whitespace-nowrap shrink-0"
              >
                Check Validity
              </button>
            </form>

            {verifySubmittedId && !matchedDoc && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
                <XCircle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <p className="break-words">
                  No Legal Doc found matching the exact full ID <span className="font-mono font-semibold">{verifySubmittedId}</span>. Double-check every character.
                </p>
              </div>
            )}

            {matchedDoc && matchedReport && matchedBadge && (
              <div className="border border-slate-200 rounded-2xl p-4 space-y-3 bg-slate-50/60">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${matchedBadge.className}`}>
                    {matchedBadge.label}
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                    {matchedDoc.signMode === 'physical' ? 'Physical Sign Book' : 'E-Sign (CZ App)'}
                  </span>
                  {matchedReport.hasSignMismatchFlag && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                      Not Validated · Verification Pending
                    </span>
                  )}
                  {matchedReport.hasDisputedSigner && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-red-100 text-red-900 border border-red-300">
                      Disputed ("Not My Sign")
                    </span>
                  )}
                </div>

                <div className="space-y-0.5">
                  <p className="text-sm font-bold text-slate-900 break-words">{matchedDoc.title}</p>
                  <p className="text-[11px] font-mono text-slate-600 break-all">
                    Doc ID: {matchedDoc.docId} · Creator: {matchedDoc.creatorName} ({matchedDoc.creatorId})
                  </p>
                  {matchedDoc.signMode === 'physical' && (
                    <p className="text-[11px] font-mono text-slate-500 break-all">
                      Legal Ref: {matchedDoc.creatorLegalDocId || '—'} · APR: {matchedDoc.creatorDocAprId || '—'}
                    </p>
                  )}
                  <p className="text-[11px] font-semibold text-slate-700 flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-indigo-700 shrink-0" />
                    <span>{formatValidityDisplay(matchedDoc)}</span>
                  </p>
                  {(() => {
                    const mStop = getLegalDocStopStatus(matchedDoc, nowMs);
                    if (mStop.state === 'stopping') {
                      return (
                        <p className="text-[11px] font-bold text-orange-800 flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" />
                          <span>{mStop.label} (at {formatDateTime(mStop.effectiveAt)})</span>
                        </p>
                      );
                    }
                    if (mStop.state === 'stopped') {
                      return (
                        <p className="text-[11px] font-bold text-slate-700">{mStop.label}</p>
                      );
                    }
                    return (
                      <p className="text-[11px] text-slate-500">{mStop.label}</p>
                    );
                  })()}
                  {matchedWindow && (
                    <p className={`text-[11px] font-semibold ${matchedWindow.isOpen ? 'text-amber-800' : 'text-slate-600'}`}>
                      {matchedWindow.label}
                    </p>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Main Terms / Summary</p>
                  <p className="text-xs text-slate-900 whitespace-pre-wrap break-words">{matchedDoc.info}</p>
                </div>

                {matchedDoc.status !== 'Revoked' && matchedReport.checks.length > 0 && (
                  <div className="space-y-1.5">
                    {matchedReport.checks.map((ck) => (
                      <div
                        key={ck.key}
                        className={`flex items-start gap-2 p-2 rounded-lg border text-xs ${
                          ck.passed
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                            : 'bg-red-50/60 border-red-200 text-red-950'
                        }`}
                      >
                        {ck.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="font-semibold break-words">{ck.label}</p>
                          <p className="text-[11px] opacity-85 break-words">{ck.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Search & Filter List */}
      {subTab !== 'create' && subTab !== 'verify' && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, Doc ID, creator, exact text, linked doc..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="min-h-[40px] px-3 py-2 text-xs bg-white border border-slate-200 rounded-xl"
            >
              <option value="all">All Types &amp; Statuses</option>
              <option value="physical">Physical Sign Only</option>
              <option value="e_sign">E-Sign Only</option>
              <option value="Valid">Fully Valid</option>
              <option value="Stopping">Stopping (Timer Running)</option>
              <option value="Pending_Signatures">Pending E-Sign</option>
              <option value="Pending_Verification">Awaiting Verifications</option>
              <option value="Invalid_Incomplete">Invalid · Incomplete</option>
              <option value="Declined">Declined</option>
              <option value="Revoked">Invalid · Stopped</option>
            </select>
          </div>

          {filteredDocs.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                {subTab === 'action'
                  ? 'No Legal Docs need your action right now.'
                  : 'No Legal Docs found.'}
              </p>
              <p className="text-xs text-slate-500">
                {subTab === 'action'
                  ? 'Pending e-signatures and linked document verifications will appear here.'
                  : 'Create a new E-Sign agreement or register a Physical Sign book page to get started.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDocs.map((doc) => {
                const report = evaluateLegalDocValidity(doc, nowMs);
                const badge = getLegalDocStatusBadge(report.computedStatus);
                const stopInfo = getLegalDocStopStatus(doc, nowMs);
                const isExpanded = expandedDocId === doc.id;
                const signerForMe = canSignerESignHere({
                  doc,
                  portalMode,
                  activeCitizen: scopedCitizen,
                });
                const verifiableCount = (doc.linkedDocs || []).filter((ld) =>
                  canVerifyLinkedDocHere({
                    linkedDoc: ld,
                    portalMode,
                    activeCitizen: scopedCitizen,
                    scopedMerchant,
                    merchants,
                    isGovOperator,
                  })
                ).length;

                return (
                  <div
                    key={doc.id}
                    className={`bg-white border rounded-2xl overflow-hidden transition-colors ${
                      report.isFullyValid
                        ? 'border-emerald-200'
                        : doc.status === 'Revoked' || report.computedStatus === 'Declined'
                        ? 'border-slate-300 opacity-90'
                        : signerForMe || verifiableCount > 0
                        ? 'border-amber-300'
                        : 'border-slate-200'
                    }`}
                  >
                    {/* Card Header */}
                    <button
                      type="button"
                      onClick={() => setExpandedDocId(isExpanded ? null : doc.id)}
                      className="w-full p-4 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1">
                            {doc.signMode === 'physical' ? (
                              <>
                                <BookOpenCheck className="w-3 h-3" />
                                <span>Physical Book</span>
                              </>
                            ) : (
                              <>
                                <FileSignature className="w-3 h-3" />
                                <span>E-Sign</span>
                              </>
                            )}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200">
                            {LEGAL_DOC_PARTY_META[doc.legalType].shortLabel}
                          </span>
                          {stopInfo.state === 'stopping' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-orange-100 text-orange-950 border border-orange-300 inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{stopInfo.label}</span>
                            </span>
                          )}
                          {(signerForMe || verifiableCount > 0) && stopInfo.state !== 'stopped' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500 text-white">
                              Action Required
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 break-words">
                          {doc.title}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {doc.docId ? doc.docId : 'No Doc ID yet (INVALID)'} · Creator: {doc.creatorName} ({doc.creatorId})
                        </p>
                        <p className="text-[11px] text-slate-600 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-indigo-700 shrink-0" />
                          <span className="break-words">{formatValidityDisplay(doc)}</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-[11px] text-slate-600">
                        <div className="text-right">
                          <p className="font-semibold text-slate-800">
                            {doc.signMode === 'e_sign'
                              ? `${report.signedCount}/${report.totalSigners} Signed`
                              : `${report.checks.length - report.missingCount}/${report.checks.length} Valid Checks`}
                          </p>
                          <p className="text-slate-500">
                            {report.verifiedDocsCount}/{report.totalLinkedDocs} Linked Verified
                          </p>
                        </div>
                      </div>
                    </button>

                    {/* Expanded Details */}
                    {isExpanded && (
                      <div className="border-t border-slate-200 p-4 sm:p-5 space-y-4 bg-slate-50/50">
                        {/* Quick Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2">
                          {doc.docId && (
                            <button
                              type="button"
                              onClick={() => handleCopy(doc.docId, 'Legal Doc ID')}
                              className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-slate-50"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy ID</span>
                            </button>
                          )}
                          {portalMode === 'gov_office' &&
                            doc.signMode === 'physical' &&
                            stopInfo.state !== 'stopped' && (
                              <button
                                type="button"
                                onClick={() => openEditPhysicalDoc(doc)}
                                className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-amber-600 text-white rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-amber-700"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Edit Book Entry</span>
                              </button>
                            )}
                          {canRevoke(doc) && stopInfo.state === 'none' && stopInfo.canStopManually && (
                            confirmRevokeKey === doc.id ? (
                              <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl bg-orange-50 border border-orange-300">
                                <div className="text-[11px] text-orange-950 space-y-0.5 min-w-0">
                                  <p className="font-bold">
                                    Stop Timer: {formatStopDelayLabel(stopInfo.delayMinutes)}
                                  </p>
                                  <p className="opacity-85">
                                    {stopInfo.delayMinutes === 0
                                      ? 'Becomes INVALID immediately.'
                                      : `Stays active until wait finishes, then becomes INVALID.`}
                                  </p>
                                </div>
                                <input
                                  type="text"
                                  maxLength={300}
                                  value={stopReasonInput}
                                  onChange={(e) => setStopReasonInput(e.target.value)}
                                  placeholder="Optional reason..."
                                  className="min-h-[34px] px-2.5 py-1 text-xs bg-white border border-orange-300 rounded-lg min-w-0 sm:w-44"
                                />
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRequestStop(doc)}
                                    className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-orange-700 hover:bg-orange-800 text-white rounded-lg cursor-pointer whitespace-nowrap"
                                  >
                                    Confirm Stop
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmRevokeKey(null);
                                      setStopReasonInput('');
                                    }}
                                    className="min-h-[34px] px-2.5 py-1 text-xs text-slate-600 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRevokeKey(doc.id);
                                  setStopReasonInput('');
                                }}
                                className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-white border border-orange-300 text-orange-800 rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-orange-50"
                              >
                                <StopCircle className="w-3.5 h-3.5" />
                                <span>Stop ({formatStopDelayLabel(stopInfo.delayMinutes)})</span>
                              </button>
                            )
                          )}
                          {stopInfo.state === 'none' && !stopInfo.canStopManually && (
                            <span className="min-h-[34px] px-3 py-1 text-[11px] font-semibold bg-slate-100 border border-slate-300 text-slate-700 rounded-lg inline-flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 shrink-0" />
                              <span className="break-words">{stopInfo.cannotStopReason}</span>
                            </span>
                          )}
                          {doc.validityMode === 'text' &&
                            !doc.conditionCompleted &&
                            stopInfo.state !== 'stopped' &&
                            portalMode === 'cz_app' &&
                            scopedCitizen &&
                            doc.completionApproverCitizenDocId === scopedCitizen.docId && (
                              confirmCompleteKey === doc.id ? (
                                <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl bg-emerald-50 border border-emerald-300">
                                  <input
                                    type="text"
                                    maxLength={300}
                                    value={completeNoteInput}
                                    onChange={(e) => setCompleteNoteInput(e.target.value)}
                                    placeholder="Optional completion note..."
                                    className="min-h-[34px] px-2.5 py-1 text-xs bg-white border border-emerald-300 rounded-lg min-w-0 sm:w-48"
                                  />
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleMarkConditionCompleted(doc)}
                                      className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer whitespace-nowrap"
                                    >
                                      Confirm Completed (Stop Access)
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmCompleteKey(null);
                                        setCompleteNoteInput('');
                                      }}
                                      className="min-h-[34px] px-2 py-1 text-xs text-slate-600 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmCompleteKey(doc.id);
                                    setCompleteNoteInput('');
                                  }}
                                  className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Mark Condition Completed (Stop Access)</span>
                                </button>
                              )
                            )}
                          {canRevoke(doc) && stopInfo.state === 'stopping' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleCancelStop(doc)}
                              className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-white border border-emerald-300 text-emerald-800 rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-emerald-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Cancel Stop Timer</span>
                            </button>
                          )}
                          {canRevoke(doc) && stopInfo.state === 'stopped' && doc.status !== 'Revoked' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleFinalizeStoppedDoc(doc)}
                              className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-slate-800 text-white rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-slate-900"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>Finalize Invalid Status</span>
                            </button>
                          )}
                        </div>

                        {doc.validityMode === 'text' && !doc.conditionCompleted && doc.completionApproverCitizenDocId && (
                          <div className="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-200 text-[11px] text-indigo-950 flex flex-wrap items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                            <span>
                              Condition Completion Approver:{' '}
                              <strong>{doc.completionApproverUsername || doc.completionApproverCitizenDocId}</strong>{' '}
                              <span className="font-mono text-indigo-800">({doc.completionApproverCitizenDocId})</span> — must mark completed in CZ App to stop access.
                            </span>
                          </div>
                        )}

                        {/* Active Stop Countdown or Completed Stop Banner */}
                        {stopInfo.state === 'stopping' && (
                          <div className="p-3 rounded-xl bg-orange-50 border border-orange-300 text-xs text-orange-950 flex items-start gap-2.5">
                            <Clock className="w-4 h-4 text-orange-700 shrink-0 mt-0.5" />
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-bold break-words">
                                {stopInfo.label} — becomes INVALID at {formatDateTime(stopInfo.effectiveAt)}
                              </p>
                              <p className="text-[11px] opacity-90 break-words">
                                Requested by {doc.stopRequestedByMark || 'Authorized Party'}
                                {doc.stopReason ? ` · Reason: "${doc.stopReason}"` : ''}
                              </p>
                            </div>
                          </div>
                        )}
                        {stopInfo.state === 'stopped' && (
                          <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-xs text-slate-800 flex items-start gap-2.5">
                            <Ban className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                            <div className="space-y-0.5 min-w-0">
                              <p className="font-bold break-words">{stopInfo.label}</p>
                              {doc.conditionCompleted && doc.conditionCompletedAt && (
                                <p className="text-[11px] text-slate-600 break-words">
                                  Completed {formatDateTime(doc.conditionCompletedAt)}
                                  {doc.conditionCompletionNote ? ` · Note: "${doc.conditionCompletionNote}"` : ''}
                                </p>
                              )}
                              {!doc.conditionCompleted && doc.stopEffectiveAt && (
                                <p className="text-[11px] text-slate-600 break-words">
                                  Effective {formatDateTime(doc.stopEffectiveAt)}
                                  {doc.stopRequestedByMark ? ` · Requested by ${doc.stopRequestedByMark}` : ''}
                                  {doc.stopReason ? ` · Reason: "${doc.stopReason}"` : ''}
                                </p>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Info Box */}
                        {/* Main Terms / Summary + Optional Full Terms */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-3">
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              {doc.fullTerms?.trim() ? 'Main Terms (Summary)' : 'Main Terms / Agreement Info'}
                            </p>
                            <p className="text-xs text-slate-900 whitespace-pre-wrap break-words leading-relaxed">
                              {doc.info}
                            </p>
                          </div>

                          {doc.fullTerms?.trim() && (
                            <div className="pt-2.5 border-t border-slate-200 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">
                                  Full Terms
                                </p>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedFullTermsIds((prev) => ({
                                      ...prev,
                                      [doc.id]: !prev[doc.id],
                                    }))
                                  }
                                  className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                                >
                                  {expandedFullTermsIds[doc.id] ? 'Hide Full Terms' : 'Read Full Terms'}
                                </button>
                              </div>
                              {expandedFullTermsIds[doc.id] ? (
                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 whitespace-pre-wrap break-words leading-relaxed max-h-96 overflow-y-auto">
                                  {doc.fullTerms}
                                </div>
                              ) : (
                                <p className="text-[11px] text-slate-500">
                                  Full terms attached ({doc.fullTerms.trim().length.toLocaleString()} characters). Click &ldquo;Read Full Terms&rdquo; to expand.
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Physical Sign Book Metadata & Optional Page Text */}
                        {doc.signMode === 'physical' && (() => {
                          const disputeWin = getPhysicalDisputeWindow(doc);
                          return (
                          <div className="bg-white border border-amber-200 rounded-xl p-3.5 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-amber-100 text-[11px]">
                              <span className="inline-flex items-center gap-1 font-semibold text-amber-950">
                                <Lock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                <span>Digital IDs locked &amp; non-changeable</span>
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border font-semibold ${
                                  disputeWin.isOpen
                                    ? 'bg-amber-50 text-amber-900 border-amber-300'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {disputeWin.label}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase text-slate-500">Gov Office Building</p>
                                <p className="font-semibold text-slate-900 break-words">
                                  {doc.govBuildingDocId || doc.govBuildingName || 'Missing'}
                                </p>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase text-slate-500">Book / Page Ref</p>
                                <p className="font-semibold text-slate-900 break-words">{doc.bookRef || '—'}</p>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase text-slate-500">Creator Legal Doc ID</p>
                                <p className="font-mono text-slate-900 break-all">{doc.creatorLegalDocId || 'Missing'}</p>
                              </div>
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase text-slate-500">Creator Doc APR ID</p>
                                <p className="font-mono text-slate-900 break-all">{doc.creatorDocAprId || 'Missing'}</p>
                              </div>
                            </div>

                            {(doc.exactPageLetters?.trim() || (doc.requiredSigners || []).length === 0) && (
                              <div className="space-y-1">
                                <p className="text-[10px] font-bold uppercase text-amber-800">
                                  {doc.exactPageLetters?.trim()
                                    ? 'Whole-Page Physical Book Text'
                                    : 'Exact Letters from Physical Signing Page'}
                                </p>
                                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-mono text-slate-900 whitespace-pre-wrap break-words">
                                  {doc.exactPageLetters?.trim()
                                    ? doc.exactPageLetters
                                    : 'MISSING — Add each signer below with the exact words from their sign section in the physical book (or enter page text).'}
                                </div>
                              </div>
                            )}
                          </div>
                          );
                        })()}

                        {/* Validity Checklist */}
                        {stopInfo.state !== 'stopped' && (
                          <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                {report.isFullyValid ? (
                                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                                ) : (
                                  <ShieldAlert className="w-4 h-4 text-amber-700" />
                                )}
                                <span>
                                  {doc.signMode === 'physical'
                                    ? '6-Point Physical Sign Validity Checklist'
                                    : 'E-Sign Validity Checklist'}
                                </span>
                              </p>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.className}`}
                              >
                                {report.isFullyValid ? 'ALL PASSED' : `${report.missingCount} Remaining`}
                              </span>
                            </div>
                            <div className="space-y-1.5">
                              {report.checks.map((ck) => (
                                <div
                                  key={ck.key}
                                  className={`flex items-start gap-2 p-2 rounded-lg border text-xs ${
                                    ck.passed
                                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                                      : 'bg-red-50/60 border-red-200 text-red-950'
                                  }`}
                                >
                                  {ck.passed ? (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                                  ) : (
                                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                                  )}
                                  <div className="min-w-0">
                                    <p className="font-semibold">{ck.label}</p>
                                    <p className="text-[11px] opacity-85 break-words">{ck.detail}</p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Signers & E-Sign Control */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold text-slate-900">
                              Signers ({report.signedCount}/{report.totalSigners})
                            </p>
                            {doc.signMode === 'e_sign' && portalMode !== 'cz_app' && (
                              <span className="text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                                <Lock className="w-3 h-3" />
                                <span>E-Sign locked to CZ App only</span>
                              </span>
                            )}
                          </div>

                          {(doc.requiredSigners || []).length === 0 ? (
                            <p className="text-xs text-slate-500">No individual signers listed.</p>
                          ) : (
                            <div className="space-y-2">
                              {doc.requiredSigners.map((s) => {
                                const isMyTurnToSign =
                                  signerForMe && signerForMe.citizenDocId === s.citizenDocId;
                                return (
                                  <div
                                    key={s.citizenDocId}
                                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0 flex-1 space-y-1.5">
                                      <p className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                        <span>{s.username}</span>
                                        <span className="font-mono font-normal text-slate-500 break-all">
                                          {s.citizenDocId}
                                        </span>
                                        {s.roleLabel && (
                                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                            {s.roleLabel}
                                          </span>
                                        )}
                                      </p>
                                      {doc.signMode === 'physical' ? (
                                        <div className="space-y-2">
                                          {s.exactSignWords?.trim() ? (
                                            <div className="space-y-1">
                                              <p className="text-[10px] font-bold uppercase tracking-wide text-amber-800">
                                                Exact Physical Book Words (This Person&apos;s Sign)
                                              </p>
                                              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-mono text-slate-900 whitespace-pre-wrap break-words">
                                                {s.exactSignWords}
                                              </div>
                                            </div>
                                          ) : (
                                            <p className="text-[11px] text-red-700 font-semibold">
                                              MISSING — Exact physical book sign words not entered yet for {s.username}.
                                            </p>
                                          )}

                                          {/* Status Badges for Sign Pre-Check & 3-Day Dispute */}
                                          <div className="flex flex-wrap gap-1.5">
                                            {s.czSignCheckStatus === 'Matched' && (
                                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                                                <CheckCircle2 className="w-3 h-3" />
                                                <span>CZ Pre-Check Matched</span>
                                              </span>
                                            )}
                                            {s.czSignCheckStatus === 'Mismatch_Flagged' && (
                                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-950 border border-amber-300">
                                                <AlertTriangle className="w-3 h-3" />
                                                <span>Not Validated · Verification Pending (Sign mismatch flagged)</span>
                                              </span>
                                            )}
                                            {s.disputedBySigner && (
                                              <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-red-100 text-red-900 border border-red-300">
                                                <Flag className="w-3 h-3" />
                                                <span>
                                                  Disputed · &ldquo;Not My Sign&rdquo;
                                                  {s.disputeReason ? ` (${s.disputeReason})` : ''}
                                                </span>
                                              </span>
                                            )}
                                          </div>

                                          {/* CZ App Only: Sign Pre-Checker & 3-Day Dispute Control */}
                                          {portalMode === 'cz_app' &&
                                            scopedCitizen &&
                                            s.citizenDocId === scopedCitizen.docId &&
                                            stopInfo.state !== 'stopped' && (() => {
                                              const checkKey = `${doc.id}:${s.citizenDocId}`;
                                              const win = getPhysicalDisputeWindow(doc);
                                              const isDisputingThis = disputeTargetKey === checkKey;
                                              return (
                                                <div className="pt-2 border-t border-slate-200 space-y-2">
                                                  {s.exactSignWords?.trim() && (
                                                    <div className="space-y-1.5">
                                                      <p className="text-[10px] font-bold uppercase text-indigo-800">
                                                        CZ App Sign Pre-Checker
                                                      </p>
                                                      <div className="flex flex-col sm:flex-row gap-1.5">
                                                        <input
                                                          type="text"
                                                          value={preCheckInputs[checkKey] || ''}
                                                          onChange={(e) =>
                                                            setPreCheckInputs((prev) => ({
                                                              ...prev,
                                                              [checkKey]: e.target.value,
                                                            }))
                                                          }
                                                          placeholder="Enter the exact words you signed in the book..."
                                                          className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 text-xs font-mono bg-white border border-indigo-200 rounded-lg"
                                                        />
                                                        <button
                                                          type="button"
                                                          disabled={busy}
                                                          onClick={() => void handleCzPreCheckSign(doc, s)}
                                                          className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                                                        >
                                                          Check Sign
                                                        </button>
                                                      </div>
                                                      <p className="text-[10px] text-slate-500">
                                                        If it does not match, the book is flagged as <strong>Not Validated / Verification Pending</strong> for review.
                                                      </p>
                                                    </div>
                                                  )}

                                                  {win.isOpen && !s.disputedBySigner && (
                                                    isDisputingThis ? (
                                                      <div className="flex flex-col sm:flex-row gap-1.5 pt-1">
                                                        <input
                                                          type="text"
                                                          value={disputeReason}
                                                          onChange={(e) => setDisputeReason(e.target.value)}
                                                          placeholder="Optional note (e.g., I never visited this office)"
                                                          className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 text-xs bg-white border border-red-300 rounded-lg"
                                                        />
                                                        <button
                                                          type="button"
                                                          disabled={busy}
                                                          onClick={() => void handleDisputePhysicalSign(doc, s)}
                                                          className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-red-700 hover:bg-red-800 text-white rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                                                        >
                                                          Confirm &ldquo;Not My Sign&rdquo;
                                                        </button>
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setDisputeTargetKey(null);
                                                            setDisputeReason('');
                                                          }}
                                                          className="text-xs text-slate-600 px-2 py-1 cursor-pointer shrink-0"
                                                        >
                                                          Cancel
                                                        </button>
                                                      </div>
                                                    ) : (
                                                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                                        <span className="text-[10px] text-amber-800 font-medium">{win.label}</span>
                                                        <button
                                                          type="button"
                                                          onClick={() => {
                                                            setDisputeTargetKey(checkKey);
                                                            setDisputeReason('');
                                                          }}
                                                          className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold bg-white border border-red-300 text-red-700 hover:bg-red-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                                        >
                                                          <Flag className="w-3 h-3" />
                                                          <span>Not My Sign (Dispute)</span>
                                                        </button>
                                                      </div>
                                                    )
                                                  )}
                                                </div>
                                              );
                                            })()}
                                        </div>
                                      ) : s.signed ? (
                                        <div className="space-y-1">
                                          <p className="text-[11px] text-emerald-700 font-medium mt-0.5">
                                            Signed &ldquo;{s.signatureText || s.username}&rdquo; via{' '}
                                            {s.signedVia === 'physical_book' ? 'Physical Book' : 'CZ App'}
                                            {s.signedAt ? ` · ${formatDateTime(s.signedAt)}` : ''}
                                          </p>
                                          {portalMode === 'cz_app' &&
                                            scopedCitizen &&
                                            s.citizenDocId === scopedCitizen.docId &&
                                            stopInfo.state !== 'stopped' && (() => {
                                              const undoWin = getESignUndoWindow(s);
                                              if (!undoWin.canUndo) {
                                                return undoWin.label ? (
                                                  <p className="text-[10px] text-slate-500">{undoWin.label}</p>
                                                ) : null;
                                              }
                                              return (
                                                <button
                                                  type="button"
                                                  disabled={busy}
                                                  onClick={() => void handleUndoESign(doc, s)}
                                                  className="min-h-[30px] px-2.5 py-1 text-[11px] font-semibold bg-white border border-amber-300 text-amber-900 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                                >
                                                  <RotateCcw className="w-3 h-3" />
                                                  <span>{undoWin.label}</span>
                                                </button>
                                              );
                                            })()}
                                        </div>
                                      ) : (
                                        <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                                          <Clock className="w-3 h-3" />
                                          <span>Awaiting signature in CZ App</span>
                                        </p>
                                      )}
                                    </div>

                                    {isMyTurnToSign && (
                                      signingDocKey === doc.id ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                          <input
                                            type="text"
                                            value={signatureInput}
                                            onChange={(e) => setSignatureInput(e.target.value)}
                                            placeholder={`Type "${scopedCitizen?.username}"`}
                                            className="min-h-[36px] px-2.5 py-1 text-xs bg-white border border-indigo-300 rounded-lg"
                                          />
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => void handleConfirmESign(doc)}
                                            className="min-h-[36px] px-3 py-1 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                                          >
                                            Confirm Sign
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setSigningDocKey(null);
                                              setSignatureInput('');
                                            }}
                                            className="text-xs text-slate-600 px-2 py-1 cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSigningDocKey(doc.id);
                                            setSignatureInput(scopedCitizen?.username || '');
                                          }}
                                          className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                                        >
                                          <FileSignature className="w-3.5 h-3.5" />
                                          <span>E-Sign in CZ App</span>
                                        </button>
                                      )
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Linked Docs & Owner Verification */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                          <p className="text-xs font-bold text-slate-900">
                            Linked Docs &amp; Owner Verifications ({report.verifiedDocsCount}/{report.totalLinkedDocs})
                          </p>
                          {(doc.linkedDocs || []).length === 0 ? (
                            <p className="text-xs text-slate-500">
                              {doc.signMode === 'physical'
                                ? 'No linked docs attached yet — INVALID until at least 1 linked doc is added and verified.'
                                : 'No linked docs attached.'}
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {doc.linkedDocs.map((ld) => {
                                const canVerify = canVerifyLinkedDocHere({
                                  linkedDoc: ld,
                                  portalMode,
                                  activeCitizen: scopedCitizen,
                                  scopedMerchant,
                                  merchants,
                                  isGovOperator,
                                });
                                const isDeclining = declineKey === `${doc.id}:${ld.id}`;
                                const vStatus = ld.verified
                                  ? 'Verified'
                                  : ld.verifiedStatus || 'Pending';

                                const sym: LegalDocLinkSymbol = ld.linkSymbol || (ld.noAccessOnlyConnected ? '*' : '-');
                                const symMeta = LINK_SYMBOL_META[sym];
                                const canUndoApproval = canUndoPhysicalApprovalHere({
                                  doc,
                                  linkedDoc: ld,
                                  portalMode,
                                  activeCitizen: scopedCitizen,
                                  scopedMerchant,
                                  merchants,
                                  isGovOperator,
                                });
                                const approvalUndoWin = canUndoApproval
                                  ? getPhysicalApprovalUndoWindow(ld)
                                  : null;

                                return (
                                  <div
                                    key={ld.id}
                                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <p className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                          <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${symMeta.badgeClass}`}>
                                            {symMeta.shortLabel}
                                          </span>
                                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300">
                                            {ld.targetIdCode || ld.docType}
                                          </span>
                                          <span className="break-words">{ld.label}</span>
                                        </p>
                                        <p className="text-[11px] text-slate-600 mt-0.5 break-all">
                                          Entry ID: <span className="font-mono">{ld.docId}</span> · Owner ({ld.ownerType}):{' '}
                                          {ld.ownerLabel}
                                          {ld.ownerType === 'government' && (
                                            <span className="ml-1.5 inline-flex items-center gap-0.5 text-indigo-700 font-semibold">
                                              <Building2 className="w-3 h-3" />
                                              Gov Office
                                            </span>
                                          )}
                                        </p>
                                        {ld.noAccessOnlyConnected && (
                                          <p className="text-[10px] font-semibold text-purple-800 mt-0.5">
                                            Connected only — no access granted (*)
                                          </p>
                                        )}
                                        {vStatus === 'Verified' && (
                                          <div className="mt-1 flex flex-wrap items-center gap-2">
                                            <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1">
                                              <CheckCircle2 className="w-3.5 h-3.5" />
                                              <span>
                                                Verified by {ld.verifiedByMark || 'Owner'}
                                                {ld.verifiedAt ? ` · ${formatDateTime(ld.verifiedAt)}` : ''}
                                              </span>
                                            </p>
                                            {canUndoApproval && approvalUndoWin && (
                                              <button
                                                type="button"
                                                disabled={busy}
                                                onClick={() => void handleUndoPhysicalApproval(doc, ld)}
                                                className="min-h-[28px] px-2 py-0.5 text-[10px] font-semibold bg-white border border-amber-300 text-amber-900 hover:bg-amber-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                              >
                                                <RotateCcw className="w-3 h-3" />
                                                <span>{approvalUndoWin.label}</span>
                                              </button>
                                            )}
                                          </div>
                                        )}
                                        {vStatus === 'Declined' && (
                                          <p className="text-[11px] text-red-700 font-semibold mt-0.5 flex items-center gap-1">
                                            <XCircle className="w-3.5 h-3.5" />
                                            <span>
                                              Declined by {ld.verifiedByMark || 'Owner'}
                                              {ld.verifyNote ? ` — "${ld.verifyNote}"` : ''}
                                            </span>
                                          </p>
                                        )}
                                      </div>

                                      {canVerify && stopInfo.state !== 'stopped' && !isDeclining && (
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() =>
                                              void handleVerifyLinkedDoc(doc, ld, 'Verified')
                                            }
                                            className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                                          >
                                            Verify
                                          </button>
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => {
                                              setDeclineKey(`${doc.id}:${ld.id}`);
                                              setDeclineNote('');
                                            }}
                                            className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-white border border-red-200 text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                                          >
                                            Decline
                                          </button>
                                        </div>
                                      )}
                                    </div>

                                    {isDeclining && (
                                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200">
                                        <input
                                          type="text"
                                          value={declineNote}
                                          onChange={(e) => setDeclineNote(e.target.value)}
                                          placeholder="Reason for declining (optional)..."
                                          className="flex-1 min-w-0 sm:min-w-[180px] w-full sm:w-auto min-h-[34px] px-2.5 py-1 text-xs bg-white border border-red-300 rounded-lg"
                                        />
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() =>
                                            void handleVerifyLinkedDoc(doc, ld, 'Declined', declineNote)
                                          }
                                          className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-red-700 text-white rounded-lg cursor-pointer"
                                        >
                                          Confirm Decline
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setDeclineKey(null)}
                                          className="text-xs text-slate-600 px-2 py-1 cursor-pointer"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Verify All My Linked Docs button at the end of the doc */}
                          {stopInfo.state !== 'stopped' && verifiableCount > 0 && (
                            <div className="pt-2.5 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[11px] text-slate-600">
                                {verifiableCount} pending linked doc{verifiableCount === 1 ? '' : 's'} can be verified by you here.
                              </p>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleVerifyAllLinkedDocs(doc)}
                                className="min-h-[36px] px-4 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <CheckCheck className="w-4 h-4" />
                                <span>Verify All ({verifiableCount})</span>
                              </button>
                            </div>
                          )}
                          {/* Persisted Wildcard Auto-Link Rules & Live Future Matches (*-#) */}
                          {(doc.wildcardRules || []).length > 0 && (() => {
                            const liveFutureMatches = getLiveFutureMatchesForDoc(doc, registryData);
                            return (
                              <div className="pt-2.5 border-t border-slate-200 space-y-2">
                                <p className="text-[10px] font-bold uppercase text-indigo-800 flex items-center gap-1">
                                  <Sparkles className="w-3 h-3" />
                                  <span>Auto-Link Wildcard Rules ({doc.wildcardRules!.length})</span>
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {doc.wildcardRules!.map((wr) => (
                                    <span
                                      key={wr.id}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-[10px] text-indigo-950 max-w-full"
                                    >
                                      <span className="font-mono font-bold text-indigo-700 shrink-0">{wr.mode}</span>
                                      <span className="truncate">{wr.expression}</span>
                                    </span>
                                  ))}
                                </div>
                                {liveFutureMatches.length > 0 && (
                                  <div className="p-2.5 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-1.5">
                                    <p className="text-[10px] font-bold text-indigo-900">
                                      Live Auto-Linked Future Matches ({liveFutureMatches.length})
                                    </p>
                                    <div className="space-y-1 max-h-40 overflow-y-auto">
                                      {liveFutureMatches.map((m) => (
                                        <p key={`${m.docType}:${m.docId}`} className="text-[11px] text-indigo-950 break-words">
                                          <span className="font-mono text-[10px] px-1 py-0.5 mr-1 rounded bg-white border border-indigo-200">
                                            {m.docType}
                                          </span>
                                          <span className="font-semibold">{m.label}</span>{' '}
                                          <span className="font-mono text-[10px] text-indigo-700">({m.docId})</span>
                                        </p>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {doc.notes && (
                          <p className="text-[11px] text-slate-600 break-words">
                            <strong className="text-slate-800">Notes:</strong> {doc.notes}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
