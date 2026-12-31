import {
  Citizen,
  FinanceRecord,
  LegalDocLinkedDoc,
  LegalDocLinkedType,
  LegalDocOwnerType,
  LegalDocPartyType,
  LegalDocRecord,
  LegalDocSigner,
  LegalDocStatus,
  Plot,
  TransactionBill,
  TransitPass,
} from '../types/civic';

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
export function evaluateLegalDocValidity(doc: LegalDocRecord): LegalDocValidityReport {
  const hasDeclined = (doc.linkedDocs || []).some(
    (ld) => ld.verifiedStatus === 'Declined'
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

  if (doc.status === 'Revoked') {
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
    const hasExactLetters = Boolean(
      doc.exactPageLetters && doc.exactPageLetters.trim().length > 0
    );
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
        label: '3. Exact letters from signing page entered',
        passed: hasExactLetters,
        detail: hasExactLetters
          ? `${doc.exactPageLetters!.trim().length} characters recorded verbatim`
          : 'Missing exact page letters transcribed from physical book',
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

    const missingCount = checks.filter((c) => !c.passed).length;
    const items1to5Done = checks.slice(0, 5).every((c) => c.passed);

    let computedStatus: LegalDocStatus;
    if (hasDeclined) {
      computedStatus = 'Declined';
    } else if (missingCount === 0) {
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
  if (portalMode !== 'cz_app' || !activeCitizen) return null;
  const match = (doc.requiredSigners || []).find(
    (s) => s.citizenDocId === activeCitizen.docId && !s.signed
  );
  return match || null;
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
  const { linkedDoc, portalMode, activeCitizen, scopedMerchant, merchants, isGovOperator } = params;
  if (linkedDoc.verified || linkedDoc.verifiedStatus === 'Verified') return false;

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
    if (needsSign || needsVerify) count += 1;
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

export function sanitizeLegalDocForFirestore(
  payload: Omit<LegalDocRecord, 'id' | 'createdAt' | 'updatedAt'>
): Record<string, unknown> {
  return {
    docId: payload.docId.trim().slice(0, 40),
    signMode: payload.signMode,
    legalType: payload.legalType,
    title: payload.title.trim().slice(0, 140),
    info: payload.info.trim().slice(0, 2000),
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
    requiredSigners: (payload.requiredSigners || []).slice(0, 30),
    linkedDocs: (payload.linkedDocs || []).slice(0, 40),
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
        label: 'REVOKED',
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
