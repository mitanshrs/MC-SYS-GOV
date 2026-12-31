import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpenCheck,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  FileSignature,
  FileText,
  Link2,
  Lock,
  Plus,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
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
  LegalDocOwnerType,
  LegalDocPartyType,
  LegalDocRecord,
  LegalDocSignMode,
  LegalDocSigner,
  LegalDocStatus,
} from '../types/civic';
import { generateDocId } from '../lib/currency';
import {
  canSignerESignHere,
  canVerifyLinkedDocHere,
  evaluateLegalDocValidity,
  getLegalDocStatusBadge,
  LEGAL_DOC_PARTY_META,
  LegalDocPortalMode,
  resolveLinkedDocMetadata,
  sanitizeLegalDocForFirestore,
} from '../lib/legalDocs';

interface LegalDocsViewProps {
  portalMode: LegalDocPortalMode;
  scopedCitizen?: Citizen | null;
  scopedMerchant?: FinanceRecord | null;
  compact?: boolean;
}

type SubTab = 'all' | 'action' | 'create';

const LINKED_TYPE_OPTIONS: { value: LegalDocLinkedType; label: string }[] = [
  { value: 'CZ', label: 'Citizen ID (CZ)' },
  { value: 'Plot', label: 'Property / Plot' },
  { value: 'Business', label: 'Business / Merchant' },
  { value: 'Transaction', label: 'Bank Transaction' },
  { value: 'Bill', label: 'Bill / Receipt' },
  { value: 'BankAccount', label: 'Bank Account' },
  { value: 'Card', label: 'Bank Card' },
  { value: 'Pass', label: 'Transit Pass' },
  { value: 'Gov', label: 'Government Office / Approval' },
  { value: 'Other', label: 'Other Document' },
];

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
  const [formBookRef, setFormBookRef] = useState('');
  const [formExactLetters, setFormExactLetters] = useState('');
  const [formGovBuildingId, setFormGovBuildingId] = useState('');
  const [formCreatorId, setFormCreatorId] = useState('');
  const [formCreatorLegalDocId, setFormCreatorLegalDocId] = useState('');
  const [formCreatorDocAprId, setFormCreatorDocAprId] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formSigners, setFormSigners] = useState<LegalDocSigner[]>([]);
  const [formLinkedDocs, setFormLinkedDocs] = useState<LegalDocLinkedDoc[]>([]);

  // Signer picker state
  const [pickSignerCzId, setPickSignerCzId] = useState('');
  const [pickSignerRole, setPickSignerRole] = useState('');
  const [autoLinkSignerCz, setAutoLinkSignerCz] = useState(true);

  // Linked doc picker state
  const [pickLinkType, setPickLinkType] = useState<LegalDocLinkedType>('CZ');
  const [pickLinkId, setPickLinkId] = useState('');
  const [pickLinkLabel, setPickLinkLabel] = useState('');
  const [pickLinkOwnerType, setPickLinkOwnerType] = useState<LegalDocOwnerType>('citizen');
  const [pickLinkOwnerCzId, setPickLinkOwnerCzId] = useState('');

  // Signing modal / inline input
  const [signingDocKey, setSigningDocKey] = useState<string | null>(null);
  const [signatureInput, setSignatureInput] = useState('');
  const [confirmRevokeKey, setConfirmRevokeKey] = useState<string | null>(null);

  // Decline note state keyed by `${docKey}:${linkedDocId}`
  const [declineKey, setDeclineKey] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState('');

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
    if (doc.status === 'Revoked') return false;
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
      return canSign || canVerify;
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
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'physical' &&
        statusFilter !== 'e_sign' &&
        doc.status !== statusFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = [
        doc.docId,
        doc.title,
        doc.info,
        doc.creatorId,
        doc.creatorName,
        doc.creatorLegalDocId,
        doc.creatorDocAprId,
        doc.bookRef,
        doc.exactPageLetters,
        ...(doc.requiredSigners || []).map((s) => `${s.username} ${s.citizenDocId}`),
        ...(doc.linkedDocs || []).map((l) => `${l.docId} ${l.label} ${l.ownerLabel}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [relevantDocs, subTab, statusFilter, searchQuery, portalMode, scopedCitizen, scopedMerchant, merchants, isGovOperator]);

  // Suggestions for linked doc picker
  const linkedDocSuggestions = useMemo(() => {
    if (pickLinkType === 'CZ') {
      return citizens.slice(0, 60).map((c) => ({ id: c.docId, label: `${c.username} (${c.docId})` }));
    }
    if (pickLinkType === 'Plot') {
      return plots.slice(0, 60).map((p) => ({ id: p.docId, label: `${p.name} (${p.docId})` }));
    }
    if (pickLinkType === 'Business') {
      return merchants.slice(0, 60).map((m) => ({ id: m.docId, label: `${m.businessName || m.docId} (${m.docId})` }));
    }
    if (pickLinkType === 'BankAccount') {
      return bankAccounts.slice(0, 60).map((b) => ({ id: b.docId, label: `${b.accountLabel || b.accountType || 'Bank'} (${b.docId})` }));
    }
    if (pickLinkType === 'Card') {
      return bankCards.slice(0, 60).map((c) => ({ id: c.docId, label: `Card •••• ${c.cardLast4 || c.docId} (${c.docId})` }));
    }
    if (pickLinkType === 'Pass') {
      return passes.slice(0, 60).map((p) => ({ id: p.docId, label: `${p.citizenUsername} (${p.docId})` }));
    }
    if (pickLinkType === 'Bill') {
      return bills.slice(0, 60).map((b) => ({ id: b.docId, label: `${b.buyerUsername} · ${b.totalEmr} EMR (${b.docId})` }));
    }
    if (pickLinkType === 'Transaction') {
      const out: { id: string; label: string }[] = [];
      for (const bk of bankAccounts) {
        for (const tx of bk.transactions || []) {
          if (tx.txId && out.length < 60) {
            out.push({ id: tx.txId, label: `${tx.txId} (${tx.type})` });
          }
        }
      }
      return out;
    }
    return [];
  }, [pickLinkType, citizens, plots, merchants, bankAccounts, bankCards, passes, bills]);

  const resetForm = (nextMode?: LegalDocSignMode) => {
    setEditingDoc(null);
    const mode = nextMode || (portalMode === 'gov_office' ? 'physical' : 'e_sign');
    setFormSignMode(mode);
    setFormDocId('');
    setFormLegalType('two_side');
    setFormTitle('');
    setFormInfo('');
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
    setFormCreatorLegalDocId('');
    setFormCreatorDocAprId('');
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
    setPickSignerCzId('');
    setPickSignerRole('');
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
    setFormDocId(doc.docId || '');
    setFormLegalType(doc.legalType);
    setFormTitle(doc.title);
    setFormInfo(doc.info);
    setFormBookRef(doc.bookRef || '');
    setFormExactLetters(doc.exactPageLetters || '');
    setFormGovBuildingId(doc.govBuildingId || defaultGovBuilding?.id || '');
    setFormCreatorId(doc.creatorId || '');
    setFormCreatorLegalDocId(doc.creatorLegalDocId || '');
    setFormCreatorDocAprId(doc.creatorDocAprId || '');
    setFormNotes(doc.notes || '');
    setFormSigners(doc.requiredSigners || []);
    setFormLinkedDocs(doc.linkedDocs || []);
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
    const signer: LegalDocSigner = {
      citizenDocId: cz.docId,
      username: cz.username,
      roleLabel: pickSignerRole.trim() || undefined,
      signed: false,
    };
    setFormSigners((prev) => [...prev, signer]);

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
    const rawId = pickLinkId.trim();
    if (!rawId) {
      notify('Enter or select a document ID to link.', 'info');
      return;
    }
    const exists = formLinkedDocs.some(
      (l) => l.docType === pickLinkType && l.docId.toLowerCase() === rawId.toLowerCase()
    );
    if (exists) {
      notify(`${pickLinkType} ${rawId} is already linked.`, 'info');
      return;
    }
    const meta = resolveLinkedDocMetadata({
      docType: pickLinkType,
      docId: rawId,
      citizens,
      plots,
      merchants,
      bankAccounts,
      bankCards,
      passes,
      bills,
      customLabel: pickLinkLabel.trim() || undefined,
      customOwnerType: pickLinkOwnerType,
      customOwnerCitizenDocId: pickLinkOwnerCzId.trim() || undefined,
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
    setPickLinkId('');
    setPickLinkLabel('');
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

    const finalDocId =
      formSignMode === 'e_sign'
        ? editingDoc?.docId || generateDocId('LG', 'ESN')
        : formDocId.trim();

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
      status: editingDoc?.status === 'Revoked' ? 'Revoked' : 'Invalid_Incomplete',
      creatorType,
      creatorId,
      creatorName,
      creatorLegalDocId: formCreatorLegalDocId.trim() || undefined,
      creatorDocAprId: formCreatorDocAprId.trim() || undefined,
      enteredByGovWorker:
        formSignMode === 'physical'
          ? Boolean(editingDoc?.enteredByGovWorker || isGovOperator)
          : undefined,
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
      madeByMark,
      approvedByMark: editingDoc?.approvedByMark,
      notes: formNotes.trim() || undefined,
    };

    const report = evaluateLegalDocValidity(draftRecord);
    draftRecord.status = report.computedStatus;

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

  const handleRevokeDoc = async (doc: LegalDocRecord) => {
    setBusy(true);
    try {
      const nextDoc: LegalDocRecord = {
        ...doc,
        status: 'Revoked',
      };
      await upsertDoc(
        'legalDocs',
        doc.id,
        sanitizeLegalDocForFirestore(nextDoc),
        false
      );
      setConfirmRevokeKey(null);
      notify(`Legal Doc ${doc.docId || doc.title} has been revoked.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not revoke Legal Doc.', 'error');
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
                  onClick={() => setFormSignMode('physical')}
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

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Agreement Info / Terms *
            </label>
            <textarea
              required
              rows={3}
              maxLength={2000}
              value={formInfo}
              onChange={(e) => setFormInfo(e.target.value)}
              placeholder='e.g., "I agree to give access to Plot PL-012 till 2027-06-30 under the agreed terms."'
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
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

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    1. Completed Doc ID (optional while drafting)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={formDocId}
                    onChange={(e) => setFormDocId(e.target.value)}
                    placeholder="e.g., LG-PHY-0042"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div className="space-y-1">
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

                <div className="space-y-1">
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

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    5a. Creator ID
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={formCreatorId}
                    onChange={(e) => setFormCreatorId(e.target.value)}
                    placeholder="e.g., CZ-001 or GO-MC01"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    5b. Creator Legal Doc ID
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={formCreatorLegalDocId}
                    onChange={(e) => setFormCreatorLegalDocId(e.target.value)}
                    placeholder="e.g., LG-CREATOR-01"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    5c. Creator Doc APR ID
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={formCreatorDocAprId}
                    onChange={(e) => setFormCreatorDocAprId(e.target.value)}
                    placeholder="e.g., APR-2026-009"
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700">
                  3. Exact Letters from the Signing Page (Verbatim)
                </label>
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={formExactLetters}
                  onChange={(e) => setFormExactLetters(e.target.value)}
                  placeholder="Type the exact letters written on the physical signing book page word-for-word..."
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

            {formSigners.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {formSigners.map((s) => (
                  <div
                    key={s.citizenDocId}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-indigo-700" />
                    <span className="font-semibold text-slate-900">{s.username}</span>
                    <span className="font-mono text-[11px] text-slate-500">{s.citizenDocId}</span>
                    {s.roleLabel && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {s.roleLabel}
                      </span>
                    )}
                    {!s.signed && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormSigners((prev) =>
                            prev.filter((item) => item.citizenDocId !== s.citizenDocId)
                          )
                        }
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label={`Remove signer ${s.username}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Docs Builder */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900">
                Linked Documents ({formLinkedDocs.length})
              </h4>
              <p className="text-[11px] text-slate-500">
                Link every related doc (signer CZ IDs, plots, businesses, transactions, bills, etc.).
                Every linked doc owner must verify it before the Legal Doc becomes Fully Valid.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-3">
                <select
                  value={pickLinkType}
                  onChange={(e) => {
                    setPickLinkType(e.target.value as LegalDocLinkedType);
                    setPickLinkId('');
                  }}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                >
                  {LINKED_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-4">
                <input
                  list="legal-doc-link-suggestions"
                  type="text"
                  value={pickLinkId}
                  onChange={(e) => setPickLinkId(e.target.value)}
                  placeholder="Enter or pick Doc ID..."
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
              <div className="sm:col-span-3">
                <input
                  type="text"
                  value={pickLinkLabel}
                  onChange={(e) => setPickLinkLabel(e.target.value)}
                  placeholder="Custom label (optional)"
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-xl"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddLinkedDoc}
                  className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-indigo-700 text-white hover:bg-indigo-800 rounded-xl cursor-pointer"
                >
                  + Link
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
                {formLinkedDocs.map((ld) => (
                  <div
                    key={ld.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Link2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          <span className="font-mono text-[11px] px-1.5 py-0.5 mr-1.5 rounded bg-slate-100 text-slate-700">
                            {ld.docType}
                          </span>
                          {ld.label}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          ID: <span className="font-mono">{ld.docId}</span> · Owner ({ld.ownerType}): {ld.ownerLabel}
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
                ))}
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

      {/* Search & Filter List */}
      {subTab !== 'create' && (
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
              <option value="Pending_Signatures">Pending E-Sign</option>
              <option value="Pending_Verification">Awaiting Verifications</option>
              <option value="Invalid_Incomplete">Invalid · Incomplete</option>
              <option value="Declined">Declined</option>
              <option value="Revoked">Revoked</option>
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
                const report = evaluateLegalDocValidity(doc);
                const badge = getLegalDocStatusBadge(report.computedStatus);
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
                          {(signerForMe || verifiableCount > 0) && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-500 text-white">
                              Action Required
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {doc.title}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {doc.docId ? doc.docId : 'No Doc ID yet (INVALID)'} · Creator: {doc.creatorName} ({doc.creatorId})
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
                            doc.status !== 'Revoked' && (
                              <button
                                type="button"
                                onClick={() => openEditPhysicalDoc(doc)}
                                className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-amber-600 text-white rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-amber-700"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Edit Book Entry</span>
                              </button>
                            )}
                          {canRevoke(doc) && (
                            confirmRevokeKey === doc.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRevokeDoc(doc)}
                                  className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-red-700 text-white rounded-lg cursor-pointer"
                                >
                                  Confirm Revoke
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRevokeKey(null)}
                                  className="min-h-[34px] px-2.5 py-1 text-xs text-slate-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRevokeKey(doc.id)}
                                className="min-h-[34px] px-3 py-1 text-xs font-semibold bg-white border border-red-200 text-red-700 rounded-lg flex items-center gap-1.5 cursor-pointer hover:bg-red-50"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Revoke</span>
                              </button>
                            )
                          )}
                        </div>

                        {/* Info Box */}
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-1.5">
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            Agreement Info
                          </p>
                          <p className="text-xs text-slate-900 whitespace-pre-wrap leading-relaxed">
                            {doc.info}
                          </p>
                        </div>

                        {/* Physical Sign Book Metadata & Verbatim Letters */}
                        {doc.signMode === 'physical' && (
                          <div className="bg-white border border-amber-200 rounded-xl p-3.5 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                              <div>
                                <p className="text-[10px] font-bold uppercase text-slate-500">Gov Office Building</p>
                                <p className="font-semibold text-slate-900">
                                  {doc.govBuildingDocId || doc.govBuildingName || 'Missing'}
                                </p>
                              </div>
                              <div>
                                <p className="text-[10px] font-bold uppercase text-slate-500">Book / Page Ref</p>
                                <p className="font-semibold text-slate-900">{doc.bookRef || '—'}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-bold uppercase text-slate-500">Creator Legal Doc ID</p>
                                <p className="font-mono text-slate-900">{doc.creatorLegalDocId || 'Missing'}</p>
                              </div>
                              <div>
                                <p className="text-[10px] font-bold uppercase text-slate-500">Creator Doc APR ID</p>
                                <p className="font-mono text-slate-900">{doc.creatorDocAprId || 'Missing'}</p>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <p className="text-[10px] font-bold uppercase text-amber-800">
                                Exact Letters from Physical Signing Page
                              </p>
                              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs font-mono text-slate-900 whitespace-pre-wrap">
                                {doc.exactPageLetters?.trim()
                                  ? doc.exactPageLetters
                                  : 'MISSING — Must be entered verbatim by a Gov Worker before this document can become valid.'}
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Validity Checklist */}
                        {doc.status !== 'Revoked' && (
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
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                        <span>{s.username}</span>
                                        <span className="font-mono font-normal text-slate-500">
                                          {s.citizenDocId}
                                        </span>
                                        {s.roleLabel && (
                                          <span className="text-[10px] font-normal px-1.5 py-0.5 rounded bg-white border border-slate-200">
                                            {s.roleLabel}
                                          </span>
                                        )}
                                      </p>
                                      {s.signed ? (
                                        <p className="text-[11px] text-emerald-700 font-medium mt-0.5">
                                          Signed "{s.signatureText || s.username}" via{' '}
                                          {s.signedVia === 'physical_book' ? 'Physical Book' : 'CZ App'}
                                          {s.signedAt ? ` · ${formatDateTime(s.signedAt)}` : ''}
                                        </p>
                                      ) : (
                                        <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                                          <Clock className="w-3 h-3" />
                                          <span>
                                            {doc.signMode === 'e_sign'
                                              ? 'Awaiting signature in CZ App'
                                              : 'Physical book signature recorded'}
                                          </span>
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

                                return (
                                  <div
                                    key={ld.id}
                                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2"
                                  >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <p className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-300">
                                            {ld.docType}
                                          </span>
                                          <span>{ld.label}</span>
                                        </p>
                                        <p className="text-[11px] text-slate-600 mt-0.5">
                                          ID: <span className="font-mono">{ld.docId}</span> · Owner ({ld.ownerType}):{' '}
                                          {ld.ownerLabel}
                                          {ld.ownerType === 'government' && (
                                            <span className="ml-1.5 inline-flex items-center gap-0.5 text-indigo-700 font-semibold">
                                              <Building2 className="w-3 h-3" />
                                              Gov Office
                                            </span>
                                          )}
                                        </p>
                                        {vStatus === 'Verified' && (
                                          <p className="text-[11px] text-emerald-700 font-semibold mt-0.5 flex items-center gap-1">
                                            <CheckCircle2 className="w-3.5 h-3.5" />
                                            <span>
                                              Verified by {ld.verifiedByMark || 'Owner'}
                                              {ld.verifiedAt ? ` · ${formatDateTime(ld.verifiedAt)}` : ''}
                                            </span>
                                          </p>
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

                                      {canVerify && doc.status !== 'Revoked' && !isDeclining && (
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
                                          className="flex-1 min-w-[180px] min-h-[34px] px-2.5 py-1 text-xs bg-white border border-red-300 rounded-lg"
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
                        </div>

                        {doc.notes && (
                          <p className="text-[11px] text-slate-600">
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
