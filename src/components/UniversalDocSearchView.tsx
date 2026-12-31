import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Copy,
  FileSearch,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { formatMat } from '../lib/currency';
import {
  buildTransactionUndoPlan,
  executeTransactionUndoPlan,
  TransactionUndoPlan,
} from '../lib/transactionUndo';
import { getPassUsageSummary, isPassFullyUsed, isPassReadyForUse } from '../lib/transit';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';

type SearchCategory =
  | 'all'
  | 'citizens'
  | 'legal_docs'
  | 'bills'
  | 'passes'
  | 'plots'
  | 'finance'
  | 'staff'
  | 'network'
  | 'messages';

export type GovTargetTab =
  | 'overview'
  | 'doc_search'
  | 'vip_lane'
  | 'routes'
  | 'citizens'
  | 'plots'
  | 'transit'
  | 'passes'
  | 'queue_staff'
  | 'bank'
  | 'all_bills'
  | 'legal_docs'
  | 'merchants'
  | 'requests_alerts';

type DeleteTarget =
  | { mode: 'collection'; subcollection: string; id: string }
  | { mode: 'civicRecord'; citizenId: string; recordDocId: string }
  | { mode: 'transaction'; bankId: string; txEntryId: string; txId: string }
  | { mode: 'depositCheck'; depositCheckId: string; depositTxId?: string }
  | { mode: 'unsupported'; reason: string };

interface IndexedDocument {
  key: string;
  docId: string;
  prefix: string;
  typeLabel: string;
  category: Exclude<SearchCategory, 'all'>;
  title: string;
  subtitle: string;
  status?: string;
  statusTone?: 'emerald' | 'amber' | 'red' | 'slate';
  amountIon?: number;
  madeByMark?: string;
  approvedByMark?: string;
  approvalStatus?: string;
  targetTab?: GovTargetTab;
  deleteTarget?: DeleteTarget;
  searchTokens: string;
  details: { label: string; value: string; mono?: boolean; jumpDocId?: string }[];
  notes?: string[];
}

interface UniversalDocSearchViewProps {
  initialQuery?: string;
  onNavigateTab?: (tab: GovTargetTab) => void;
}

export function UniversalDocSearchView({
  initialQuery = '',
  onNavigateTab,
}: UniversalDocSearchViewProps) {
  const {
    registry,
    roles,
    territories,
    citizens,
    plots,
    mapFeatures,
    stations,
    railLines,
    highways,
    passes,
    buildings,
    workers,
    shops,
    approvals,
    branches,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    merchants,
    quickPayCodes,
    paymentRequests,
    depositChecks,
    cardCashbacks,
    cardGambles,
    taxBills,
    scanLogs,
    bills,
    legalDocs,
    messages,
    operatorSession,
    isRegistryOwner,
    upsertDoc,
    removeDoc,
    hasTool,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<SearchCategory>('all');
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [showManualDeleter, setShowManualDeleter] = useState(false);
  const [manualDeleteId, setManualDeleteId] = useState('');
  const [manualDeleteAck, setManualDeleteAck] = useState(false);
  const [inspectorConfirmId, setInspectorConfirmId] = useState('');
  const [deletingDoc, setDeletingDoc] = useState(false);

  const canUseUniversalDeleter = Boolean(
    operatorSession &&
      operatorSession.type !== 'agent' &&
      (operatorSession.canDeleteOrTransfer || isRegistryOwner)
  );

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      setCategory('all');
    }
  }, [initialQuery]);

  // Build unified index of EVERY Doc ID and registry code across Firestore
  const allDocs = useMemo<IndexedDocument[]>(() => {
    const items: IndexedDocument[] = [];

    // 1. Citizens (CZ) & Embedded Civic Records (CR)
    for (const c of citizens) {
      const citizenBankAccts = bankAccounts.filter((b) => b.citizenDocId === c.docId);
      items.push({
        key: `cz:${c.id}`,
        docId: c.docId,
        prefix: 'CZ',
        typeLabel: 'Citizen ID',
        category: 'citizens',
        title: c.username,
        subtitle: `Home ${c.homeAreaCode} · ${c.standing}${c.bannedCityCodes.length > 0 ? ` · Barred: ${c.bannedCityCodes.join(', ')}` : ''}`,
        status: c.standing,
        statusTone:
          c.standing === 'Good Standing'
            ? 'emerald'
            : c.standing === 'Restricted'
            ? 'red'
            : 'amber',
        madeByMark: c.madeByMark,
        approvedByMark: c.approvedByMark,
        approvalStatus: c.approvalStatus,
        targetTab: 'citizens',
        deleteTarget: { mode: 'collection', subcollection: 'citizens', id: c.id },
        searchTokens: [
          c.docId,
          c.username,
          c.homeAreaCode,
          c.passwordSet ? '' : c.setupCode,
          c.agentAccessCode || '',
          c.standing,
          c.bannedCityCodes.join(' '),
          c.madeByMark,
          c.approvedByMark,
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Citizen Doc ID', value: c.docId, mono: true },
          { label: 'Minecraft Username', value: c.username, mono: true },
          { label: 'Home Area', value: c.homeAreaCode, mono: true },
          { label: 'Civic Standing', value: c.standing },
          {
            label: 'Login Security',
            value: c.passwordSet
              ? `Private Password Set (Hidden)${c.passkeys?.length ? ` · ${c.passkeys.length} Passkey${c.passkeys.length === 1 ? '' : 's'}` : ''}`
              : `Setup Code: ${c.setupCode} (${c.setupClaimed ? 'Claimed' : 'Unclaimed'})${c.passkeys?.length ? ` · ${c.passkeys.length} Passkey${c.passkeys.length === 1 ? '' : 's'}` : ''}`,
            mono: !c.passwordSet,
          },
          { label: 'Fixed Agent Access Code', value: c.agentAccessCode || 'Not generated', mono: true },
          {
            label: 'City Entry Bans',
            value: c.bannedCityCodes.length > 0 ? c.bannedCityCodes.join(', ') : 'None (All Cities Cleared)',
            mono: true,
          },
          {
            label: 'Linked Holdings',
            value: `${plots.filter((p) => p.citizenDocId === c.docId).length} plots · ${passes.filter((p) => p.citizenDocId === c.docId).length} passes · ${citizenBankAccts.length > 0 ? `${citizenBankAccts.length} BK (${citizenBankAccts.map((b) => b.docId).join(', ')})` : 'No BK'} · ${legalDocs.filter((ld) => ld.creatorId === c.docId || ld.requiredSigners.some((s) => s.citizenDocId === c.docId)).length} legal docs`,
            mono: true,
          },
        ],
        notes: c.civicRecords.map(
          (r) => `${r.docId} [${r.date}] ${r.type}${r.cityCode ? ` (${r.cityCode})` : ''}: ${r.reason}`
        ),
      });

      for (const rec of c.civicRecords) {
        items.push({
          key: `cr:${c.id}:${rec.docId}`,
          docId: rec.docId,
          prefix: 'CR',
          typeLabel: `Civic Record (${rec.type})`,
          category: 'citizens',
          title: `${rec.type}${rec.cityCode ? ` — ${rec.cityCode}` : ''} · ${c.username}`,
          subtitle: rec.reason,
          status: rec.type,
          statusTone: rec.type === 'Ban' ? 'red' : rec.type === 'Clearance' ? 'emerald' : 'amber',
          madeByMark: rec.madeByMark,
          approvedByMark: rec.approvedByMark,
          targetTab: 'citizens',
          deleteTarget: { mode: 'civicRecord', citizenId: c.id, recordDocId: rec.docId },
          searchTokens: [
            rec.docId,
            rec.type,
            rec.cityCode || '',
            rec.reason,
            rec.date,
            c.docId,
            c.username,
            rec.madeByMark,
            rec.approvedByMark,
          ]
            .join(' ')
            .toLowerCase(),
          details: [
            { label: 'Record Doc ID', value: rec.docId, mono: true },
            { label: 'Subject Citizen', value: `${c.username} (${c.docId})`, mono: true, jumpDocId: c.docId },
            { label: 'Record Type', value: rec.type },
            { label: 'City Code', value: rec.cityCode || 'All / General', mono: true },
            { label: 'Date Logged', value: rec.date, mono: true },
            { label: 'Details', value: rec.reason },
          ],
        });
      }
    }

    // 2. Plots (PL)
    for (const p of plots) {
      const owner = citizens.find((c) => c.docId === p.citizenDocId);
      items.push({
        key: `pl:${p.id}`,
        docId: p.docId,
        prefix: 'PL',
        typeLabel: 'Plot Deed',
        category: 'plots',
        title: p.name,
        subtitle: `${p.areaCode} · Owner ${owner ? `${owner.username} (${p.citizenDocId})` : p.citizenDocId} · ${p.blocks.length} blocks`,
        status: p.approvalStatus.replace(/_/g, ' '),
        statusTone:
          p.approvalStatus === 'Approved'
            ? 'emerald'
            : p.approvalStatus === 'Declined'
            ? 'red'
            : 'amber',
        amountIon: p.totalIon,
        madeByMark: p.madeByMark,
        approvedByMark: p.approvedByMark,
        approvalStatus: p.approvalStatus,
        targetTab: 'plots',
        deleteTarget: { mode: 'collection', subcollection: 'plots', id: p.id },
        searchTokens: [
          p.docId,
          p.name,
          p.plotCode || '',
          p.housingPrefix || '',
          p.areaCode,
          p.districtName || '',
          p.streetAddress || '',
          p.pinCode || '',
          p.apartmentComplexName || '',
          p.blockName || '',
          p.flatNumber || '',
          p.linkedMapFeatureDocId || '',
          p.ownershipType || '',
          p.ownerBusinessDocId || '',
          p.ownerBusinessName || '',
          p.ownerGroupLabel || '',
          p.citizenDocId,
          owner?.username || '',
          `${p.minX} ${p.maxX} ${p.minY} ${p.minZ} ${p.maxZ}`,
          p.madeByMark,
          p.approvedByMark,
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Plot Doc ID', value: p.docId, mono: true },
          { label: 'Plot Name', value: `${p.name}${p.plotCode ? ` (${p.plotCode})` : ''}` },
          { label: 'Area Code', value: `${p.areaCode}${p.pinCode ? ` · PIN ${p.pinCode}` : ''}`, mono: true },
          {
            label: 'Owner Citizen',
            value: owner ? `${owner.username} (${p.citizenDocId})` : p.citizenDocId,
            mono: true,
            jumpDocId: p.citizenDocId,
          },
          ...(p.ownerBusinessName || p.ownerBusinessDocId || p.ownerGroupLabel || p.ownershipType
            ? [
                {
                  label: 'Ownership Type / Entity',
                  value: `${p.ownershipType || 'Personal'}${p.ownerBusinessName ? ` · ${p.ownerBusinessName}` : ''}${p.ownerBusinessDocId ? ` (${p.ownerBusinessDocId})` : ''}${p.ownerGroupLabel ? ` · ${p.ownerGroupLabel}` : ''}`,
                  jumpDocId: p.ownerBusinessDocId || undefined,
                },
              ]
            : []),
          ...(p.apartmentComplexName || p.blockName || p.flatNumber
            ? [
                {
                  label: 'Complex / Block / Flat',
                  value: [p.apartmentComplexName, p.blockName, p.flatNumber ? `Flat ${p.flatNumber}` : '']
                    .filter(Boolean)
                    .join(' · '),
                },
              ]
            : []),
          ...(p.linkedMapFeatureDocId
            ? [
                {
                  label: 'Linked Map Feature',
                  value: `${p.linkedMapFeatureName || p.linkedMapFeatureDocId} (${p.linkedMapFeatureDocId})`,
                  mono: true,
                  jumpDocId: p.linkedMapFeatureDocId,
                },
              ]
            : []),
          {
            label: 'Bounding Box',
            value: `X[${p.minX}..${p.maxX}] Y[${p.minY}..${p.maxY}] Z[${p.minZ}..${p.maxZ}]`,
            mono: true,
          },
          { label: 'Total Purchased Blocks', value: `${p.blocks.length} blocks (default ${p.defaultRateIon} ION/blk)`, mono: true },
        ],
      });
    }

    // 2b. World Map Features (MAP)
    for (const mf of mapFeatures) {
      const owner = mf.ownerCitizenDocId
        ? citizens.find((c) => c.docId === mf.ownerCitizenDocId)
        : undefined;
      items.push({
        key: `map:${mf.id}`,
        docId: mf.docId,
        prefix: 'MAP',
        typeLabel: `Map Place (${mf.kind})`,
        category: 'plots',
        title: mf.name,
        subtitle: `${mf.kind}${mf.areaCode ? ` · ${mf.areaCode}` : ''}${mf.streetAddress ? ` · ${mf.streetAddress}` : mf.districtName ? ` · ${mf.districtName}` : ''}`,
        status: mf.status || (mf.isClaimed ? 'Claimed' : 'Mapped'),
        statusTone: mf.status === 'Active' || mf.isClaimed ? 'emerald' : 'slate',
        madeByMark: mf.madeByMark,
        approvedByMark: mf.approvedByMark,
        targetTab: 'plots',
        deleteTarget: { mode: 'collection', subcollection: 'mapFeatures', id: mf.id },
        searchTokens: [
          mf.docId,
          mf.name,
          mf.kind,
          mf.areaCode || '',
          mf.districtName || '',
          mf.sectionName || '',
          mf.roadName || '',
          mf.streetAddress || '',
          mf.pinCode || '',
          mf.plotCode || '',
          mf.merchantDocId || '',
          mf.branchCode || '',
          mf.ownerCitizenDocId || '',
          mf.ownerBusinessDocId || '',
          mf.ownerBusinessName || '',
          mf.ownerGroupLabel || '',
          owner?.username || '',
          mf.chainGroup || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Map Feature Doc ID', value: mf.docId, mono: true },
          { label: 'Name & Kind', value: `${mf.name} (${mf.kind})` },
          {
            label: 'Area / District / PIN',
            value: [mf.areaCode, mf.districtName, mf.pinCode ? `PIN ${mf.pinCode}` : ''].filter(Boolean).join(' · ') || '—',
            mono: true,
          },
          {
            label: 'Coordinates',
            value: `X[${mf.minX}..${mf.maxX}] Y[${mf.minY}..${mf.maxY}] Z[${mf.minZ}..${mf.maxZ}]`,
            mono: true,
          },
          ...(mf.ownerCitizenDocId
            ? [
                {
                  label: 'Owner Citizen',
                  value: owner ? `${owner.username} (${mf.ownerCitizenDocId})` : mf.ownerCitizenDocId,
                  mono: true,
                  jumpDocId: mf.ownerCitizenDocId,
                },
              ]
            : []),
          ...(mf.merchantDocId
            ? [
                {
                  label: 'Linked Merchant',
                  value: mf.ownerBusinessName ? `${mf.ownerBusinessName} (${mf.merchantDocId})` : mf.merchantDocId,
                  mono: true,
                  jumpDocId: mf.merchantDocId,
                },
              ]
            : []),
          ...(mf.branchCode
            ? [{ label: 'Linked Branch', value: mf.branchCode, mono: true, jumpDocId: mf.branchCode }]
            : []),
        ],
        notes: mf.notes ? [mf.notes] : undefined,
      });
    }

    // 3. Transit Passes, Postpaid & Memberships (TR / HW / IC / PP / MB)
    for (const ps of passes) {
      const prefix = ps.docId.split('-')[0] || 'PS';
      const typeLabel =
        ps.kind === 'postpaid'
          ? 'Postpaid Account'
          : ps.kind === 'membership'
          ? 'Recurring Membership'
          : prefix === 'IC'
          ? 'Inter-City Pass'
          : prefix === 'TR'
          ? 'Train / Cart Pass'
          : 'Walking Highway Pass';
      const unpaidTripsIon = (ps.trips || [])
        .filter((t) => !t.settled)
        .reduce((s, t) => s + t.feeIon, 0);
      const usage = getPassUsageSummary(ps, scanLogs);
      const isFullyUsed = isPassFullyUsed(ps, scanLogs, highways);
      const readyForUse = isPassReadyForUse(ps);
      const useStateLabel = isFullyUsed
        ? 'USED'
        : ps.status === 'Active'
        ? readyForUse
          ? 'IN USE'
          : 'NOT TO BE USED (EMERGENCY HOLD)'
        : ps.status.toUpperCase();

      items.push({
        key: `ps:${ps.id}`,
        docId: ps.docId,
        prefix,
        typeLabel,
        category: 'passes',
        title: `${ps.citizenUsername} — ${ps.originAreaCode || 'ANY'} → ${ps.destinationAreaCode || 'ANY'}`,
        subtitle:
          ps.kind === 'postpaid'
            ? `${readyForUse ? 'IN USE' : 'EMERGENCY HOLD (NOT IN USE)'} · Credit Limit ${(ps.creditLimitIon ?? 2000).toLocaleString()} ION · Unpaid ${unpaidTripsIon} ION (${(ps.trips || []).length} trips)`
            : ps.kind === 'membership'
            ? `${useStateLabel} · ${ps.ticketsPerCycle} ticket(s)/${ps.scheduleDay || ps.cadence} · ${ps.ticketsUsed ?? 0}/${ps.totalTickets ?? 0} used${ps.laneName ? ` · ${ps.laneName}` : ''}`
            : `${useStateLabel} · ${ps.mode === 'train' ? 'Train/Cart' : 'Highway'}${ps.laneName ? ` · ${ps.laneName}` : ''}${ps.coveredCheckpointCodes?.length ? ` · CP: ${ps.coveredCheckpointCodes.join(', ')}` : ''}`,
        status: isFullyUsed
          ? 'Used'
          : ps.status === 'Active' && !readyForUse
          ? 'Emergency Hold (Not In Use)'
          : ps.status,
        statusTone: isFullyUsed
          ? 'slate'
          : ps.status === 'Active'
          ? readyForUse
            ? 'emerald'
            : 'amber'
          : ps.status === 'Declined' || ps.status === 'Revoked'
          ? 'red'
          : 'amber',
        amountIon: ps.kind === 'postpaid' ? unpaidTripsIon : ps.priceIon,
        madeByMark: ps.madeByMark,
        approvedByMark: ps.approvedByMark,
        approvalStatus: ps.approvalStatus,
        targetTab: 'passes',
        deleteTarget: { mode: 'collection', subcollection: 'passes', id: ps.id },
        searchTokens: [
          ps.docId,
          ps.kind,
          ps.citizenDocId,
          ps.citizenUsername,
          ps.mode,
          ps.tier || '',
          ps.laneCode || '',
          ps.laneName || '',
          ps.originAreaCode || '',
          ps.destinationAreaCode || '',
          (ps.coveredCheckpointCodes || []).join(' '),
          (ps.homeCityExemptCheckpoints || []).join(' '),
          isFullyUsed ? 'used claimed completed' : 'active unused fresh',
          readyForUse ? 'in use ready' : 'not to be used emergency hold locked',
          usage.bypassClaimedCheckpoints.length > 0 ? 'bypass claim' : '',
          usage.claimedCheckpoints.join(' '),
          ps.status,
          ps.madeByMark,
          ps.approvedByMark,
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Pass Doc ID', value: ps.docId, mono: true },
          {
            label: 'Holder Citizen',
            value: `${ps.citizenUsername} (${ps.citizenDocId})`,
            mono: true,
            jumpDocId: ps.citizenDocId,
          },
          { label: 'Mode & Tier', value: `${ps.mode.toUpperCase()} · ${ps.tier || 'Standard'}` },
          { label: 'Route', value: `${ps.originAreaCode || 'ANY'} → ${ps.destinationAreaCode || 'ANY'}`, mono: true },
          {
            label: 'Highway Lane',
            value: ps.laneName ? `${ps.laneName} (${ps.laneCode || ''})` : 'N/A',
            mono: true,
          },
          {
            label: 'Checkpoints Covered',
            value:
              ps.coveredCheckpointCodes && ps.coveredCheckpointCodes.length > 0
                ? ps.coveredCheckpointCodes.join(', ')
                : ps.kind === 'postpaid'
                ? 'All Network Checkpoints'
                : 'Rail / Direct',
            mono: true,
          },
          {
            label: 'Home-City Free Checkpoints',
            value:
              ps.homeCityExemptCheckpoints && ps.homeCityExemptCheckpoints.length > 0
                ? ps.homeCityExemptCheckpoints.join(', ')
                : 'None',
            mono: true,
          },
          {
            label: 'Usage & Claim Status',
            value: `${isFullyUsed ? 'USED' : 'UNUSED'} (${usage.usageLabel})`,
            mono: true,
          },
          {
            label: 'Use Switch',
            value: isFullyUsed
              ? 'Archived (Used)'
              : readyForUse
              ? 'In Use (Ready at Gates)'
              : 'Not To Be Used (Emergency Hold)',
          },
          { label: 'Payment & Status', value: `${ps.paidCurrency} · ${isFullyUsed ? 'Used' : ps.status}` },
        ],
        notes:
          ps.kind === 'postpaid' && ps.trips?.length
            ? ps.trips.slice(0, 8).map(
                (t) =>
                  `${t.timestamp} · ${t.checkpointCode} (${t.fromArea}→${t.toArea}) · ${t.feeIon} ION · ${t.settled ? 'Settled' : 'Unpaid'} · Worker ${t.workerMark}`
              )
            : usage.claimEvents.length > 0
            ? usage.claimEvents.slice(0, 8).map(
                (ev) =>
                  `${ev.timestamp} · ${ev.checkpointCode} · ${ev.kind === 'Bypass' ? 'Bypass Claim' : ev.kind} · ${ev.detail} · ${ev.workerMark}`
              )
            : ps.declineReason
            ? [`Declined Reason: ${ps.declineReason}`]
            : undefined,
      });
    }

    // 4a. Civic Bank Branches (BR)
    for (const br of branches) {
      const branchAccts = bankAccounts.filter((b) => b.branchCode === br.branchCode);
      items.push({
        key: `br:${br.id}`,
        docId: br.docId,
        prefix: 'BR',
        typeLabel: 'Civic Bank Branch',
        category: 'finance',
        title: br.branchName || br.docId,
        subtitle: `Branch ${br.branchCode || br.docId} · Area ${br.areaCode || '—'} · ${branchAccts.length} linked accounts`,
        status: br.status || 'Active',
        statusTone: 'emerald',
        madeByMark: br.madeByMark,
        approvedByMark: br.approvedByMark,
        approvalStatus: br.approvalStatus,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: br.id },
        searchTokens: [
          br.docId,
          br.branchCode || '',
          br.branchName || '',
          br.areaCode || '',
          br.status || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Branch Doc ID', value: br.docId, mono: true },
          { label: 'Branch Code', value: br.branchCode || br.docId, mono: true },
          { label: 'Branch Name', value: br.branchName || '—' },
          { label: 'City Area', value: br.areaCode || '—', mono: true },
          { label: 'Linked Accounts', value: `${branchAccts.length} bank accounts` },
        ],
      });
    }

    // 4b. Civic Bank Accounts (BK) + Indexed Deposit (DP), Withdrawal (WD) & UPI (UP) Receipts
    for (const bk of bankAccounts) {
      const owner = citizens.find((c) => c.docId === bk.citizenDocId);
      const acctType = bk.accountType || 'Savings';
      const upiList = bk.upiIds || [];
      items.push({
        key: `bk:${bk.id}`,
        docId: bk.docId,
        prefix: 'BK',
        typeLabel: `Civic Bank (${acctType})`,
        category: 'finance',
        title: `${owner ? owner.username : bk.citizenDocId || bk.docId}${bk.accountLabel ? ` — ${bk.accountLabel}` : ''}`,
        subtitle: `${acctType} · ${(bk.emeraldBalance ?? 0).toLocaleString()} EMR · Vault ${formatMat(bk.matVaultIon ?? 0)}${bk.branchCode ? ` · ${bk.branchCode}` : ''}`,
        status: bk.status || 'Active',
        statusTone: 'emerald',
        amountIon: bk.matVaultIon ?? 0,
        madeByMark: bk.madeByMark,
        approvedByMark: bk.approvedByMark,
        approvalStatus: bk.approvalStatus,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: bk.id },
        searchTokens: [
          bk.docId,
          bk.citizenDocId || '',
          owner?.username || '',
          acctType,
          bk.accountLabel || '',
          bk.branchCode || '',
          bk.branchName || '',
          upiList.join(' '),
          bk.status || '',
          bk.madeByMark || '',
          bk.approvedByMark || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Bank Doc ID', value: bk.docId, mono: true },
          {
            label: 'Account Holder',
            value: owner ? `${owner.username} (${bk.citizenDocId})` : bk.citizenDocId || '—',
            mono: true,
            jumpDocId: bk.citizenDocId,
          },
          {
            label: 'Account Type & Label',
            value: `${acctType}${bk.accountLabel ? ` · ${bk.accountLabel}` : ''}${bk.isDefaultUsernameReceive ? ' (Default Username Pay)' : ''}`,
          },
          {
            label: 'Home Bank Branch',
            value: bk.branchCode ? `${bk.branchCode}${bk.branchName ? ` — ${bk.branchName}` : ''}` : 'Central Registry',
            mono: true,
            jumpDocId: bk.branchCode,
          },
          { label: 'Emerald Balance', value: `${(bk.emeraldBalance ?? 0).toLocaleString()} EMR`, mono: true },
          { label: 'Mat Currency Vault', value: `${formatMat(bk.matVaultIon ?? 0)} (${(bk.matVaultIon ?? 0).toLocaleString()} ION)`, mono: true },
          {
            label: 'Reward Points',
            value: `${(bk.rewardPoints ?? 0).toLocaleString()} pts (Earned ${(bk.totalRewardPointsEarned ?? 0).toLocaleString()} · Redeemed ${(bk.totalRewardPointsRedeemed ?? 0).toLocaleString()})`,
            mono: true,
          },
          {
            label: 'Limits & Interest',
            value: `UPI Max ${(bk.upiPayLimitEmr ?? 0).toLocaleString()} EMR · Big Alert ${(bk.bigPaymentAlertEmr ?? 0).toLocaleString()} EMR · Int ${(bk.totalInterestEarnedEmr ?? 0).toLocaleString()} EMR`,
            mono: true,
          },
          {
            label: 'UPI Handles',
            value: upiList.length > 0 ? upiList.join(', ') : 'None registered',
            mono: true,
          },
          { label: 'Ledger Entries', value: `${(bk.transactions || []).length} transactions` },
        ],
        notes: (bk.transactions || []).slice(0, 10).map(
          (tx) =>
            `${tx.txId ? `[${tx.txId}] ` : ''}${tx.timestamp} · ${tx.type}${tx.branchCode ? ` @ ${tx.branchCode}` : ''}${tx.billDocId ? ` · Bill ${tx.billDocId}` : ''} · ${tx.amountEmr !== undefined ? `${tx.amountEmr >= 0 ? '+' : ''}${tx.amountEmr} EMR ` : ''}${tx.amountIon !== undefined ? `${tx.amountIon >= 0 ? '+' : ''}${tx.amountIon} ION ` : ''}— ${tx.note}`
        ),
      });

      for (const tx of bk.transactions || []) {
        if (!tx.txId) continue;
        const txPrefix = tx.txId.split('-')[0] || 'TXN';
        const txTypeLabel =
          txPrefix === 'DP'
            ? tx.type === 'InterestPayout'
              ? 'Bank Interest Receipt'
              : 'Bank Deposit Receipt'
            : txPrefix === 'WD'
            ? 'Bank Withdrawal Receipt'
            : txPrefix === 'CC'
            ? tx.type === 'CreditCardBill'
              ? 'Credit Card Bill Receipt'
              : 'Credit Card Receipt'
            : txPrefix === 'QP'
            ? 'Quick Pay Receipt'
            : txPrefix === 'PN'
            ? 'Payment Number Receipt'
            : txPrefix === 'PR'
            ? 'Priority Queue Fee Receipt'
            : txPrefix === 'MR'
            ? 'Merchant Tax Receipt'
            : txPrefix === 'RF'
            ? tx.type === 'DepositReversal'
              ? 'Deposit Reversal Receipt'
              : 'Fraud Refund Receipt'
            : txPrefix === 'TR'
            ? 'Bank Transfer Receipt'
            : txPrefix === 'IN'
            ? 'Interest Payout Receipt'
            : txPrefix === 'CB'
            ? 'Card Cashback Receipt'
            : txPrefix === 'RW'
            ? 'Reward / Points Receipt'
            : txPrefix === 'GM'
            ? 'Mastercard Gamble Receipt'
            : txPrefix === 'UP'
            ? 'Instant UPI Receipt'
            : `${tx.type} Receipt`;
        items.push({
          key: `btx:${bk.id}:${tx.id}`,
          docId: tx.txId,
          prefix: txPrefix,
          typeLabel: txTypeLabel,
          category: 'finance',
          title: `${tx.type} · ${owner ? owner.username : bk.citizenDocId || bk.docId}`,
          subtitle: `${bk.docId}${tx.branchCode ? ` · Branch ${tx.branchCode}` : ''}${tx.counterparty ? ` · ${tx.counterparty}` : ''} · ${tx.timestamp}`,
          status:
            txPrefix === 'WD'
              ? 'Withdrawn'
              : txPrefix === 'DP'
              ? 'Deposited'
              : txPrefix === 'RF'
              ? 'Reversed'
              : 'Settled',
          statusTone: txPrefix === 'WD' || txPrefix === 'RF' ? 'amber' : 'emerald',
          amountIon: tx.amountIon !== undefined ? Math.abs(tx.amountIon) : undefined,
          madeByMark: tx.tellerMark,
          targetTab: 'bank',
          deleteTarget: {
            mode: 'transaction',
            bankId: bk.id,
            txEntryId: tx.id,
            txId: tx.txId,
          },
          searchTokens: [
            tx.txId,
            tx.type,
            bk.docId,
            bk.citizenDocId || '',
            owner?.username || '',
            tx.branchCode || '',
            tx.branchName || '',
            tx.tellerMark || '',
            tx.counterparty || '',
            tx.billDocId || '',
            tx.merchantDocId || '',
            tx.merchantName || '',
            tx.cardLast4 || '',
            tx.paymentMethod || '',
            tx.refundOfTxId || '',
            tx.note,
          ]
            .join(' ')
            .toLowerCase(),
          details: [
            { label: 'Receipt ID', value: tx.txId, mono: true },
            { label: 'Bank Account', value: bk.docId, mono: true, jumpDocId: bk.docId },
            {
              label: 'Account Holder',
              value: owner ? `${owner.username} (${bk.citizenDocId})` : bk.citizenDocId || '—',
              mono: true,
              jumpDocId: bk.citizenDocId,
            },
            {
              label: 'Branch / Counterparty',
              value: tx.branchCode
                ? `${tx.branchCode}${tx.branchName ? ` — ${tx.branchName}` : ''}`
                : tx.counterparty || 'Instant UPI Network',
              mono: true,
              jumpDocId: tx.branchCode,
            },
            {
              label: 'Amount',
              value: `${tx.amountEmr !== undefined ? `${tx.amountEmr >= 0 ? '+' : ''}${tx.amountEmr} EMR` : ''}${tx.amountEmr !== undefined && tx.amountIon !== undefined ? ' · ' : ''}${tx.amountIon !== undefined ? `${tx.amountIon >= 0 ? '+' : ''}${tx.amountIon} ION` : ''}`,
              mono: true,
            },
            ...(tx.billDocId
              ? [{ label: 'Linked Bill', value: tx.billDocId, mono: true, jumpDocId: tx.billDocId }]
              : []),
            ...(tx.merchantDocId
              ? [
                  {
                    label: 'Merchant',
                    value: tx.merchantName ? `${tx.merchantName} (${tx.merchantDocId})` : tx.merchantDocId,
                    mono: true,
                    jumpDocId: tx.merchantDocId,
                  },
                ]
              : []),
            ...(tx.cardLast4 || tx.paymentMethod
              ? [
                  {
                    label: 'Method / Card',
                    value: `${tx.paymentMethod || tx.type}${tx.cardLast4 ? ` · ${tx.cardNetwork || 'Card'} •••• ${tx.cardLast4}` : ''}${tx.cardTaxEmr ? ` (Tax ${tx.cardTaxEmr} EMR)` : ''}`,
                    mono: true,
                  },
                ]
              : []),
            ...(tx.refunded || tx.refundOfTxId
              ? [
                  {
                    label: 'Refund Status',
                    value: tx.refundOfTxId ? `Refund of ${tx.refundOfTxId}` : 'Refunded',
                    mono: true,
                    jumpDocId: tx.refundOfTxId || undefined,
                  },
                ]
              : []),
            { label: 'Timestamp & Note', value: `${tx.timestamp} — ${tx.note}` },
          ],
        });
      }
    }

    // 4c. Debit & Credit Cards (CD)
    for (const cd of bankCards) {
      const owner = citizens.find((c) => c.docId === cd.citizenDocId);
      items.push({
        key: `cd:${cd.id}`,
        docId: cd.docId,
        prefix: 'CD',
        typeLabel: `${cd.cardNetwork || 'Civic'} ${cd.cardType || 'Debit'} Card`,
        category: 'finance',
        title: `${cd.cardNetwork} ${cd.cardType} •••• ${cd.cardLast4 || ''} — ${owner ? owner.username : cd.citizenDocId || ''}`,
        subtitle: `Account ${cd.bankDocId || '—'} · Branch ${cd.branchCode || '—'}${cd.cardType === 'Credit' ? ` · Credit Used ${cd.creditUsedEmr ?? 0}/${cd.creditLimitEmr ?? 0} EMR` : ` · Withdraw Limit ${cd.cardWithdrawalLimitEmr ?? 800} EMR`}`,
        status: cd.status || 'Active',
        statusTone: cd.status === 'Frozen' ? 'red' : 'emerald',
        madeByMark: cd.madeByMark,
        approvedByMark: cd.approvedByMark,
        approvalStatus: cd.approvalStatus,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: cd.id },
        searchTokens: [
          cd.docId,
          cd.cardNumber || '',
          (cd.cardNumber || '').replace(/\s+/g, ''),
          cd.cardLast4 || '',
          cd.cardNetwork || '',
          cd.cardType || '',
          cd.bankDocId || '',
          cd.branchCode || '',
          cd.citizenDocId || '',
          owner?.username || '',
          cd.status || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Card Doc ID', value: cd.docId, mono: true },
          { label: 'Card Number', value: cd.cardNumber || `•••• ${cd.cardLast4 || ''}`, mono: true },
          { label: 'Network & Type', value: `${cd.cardNetwork} ${cd.cardType}${cd.upiCreditEnabled ? ' (UPI Credit Enabled)' : ''}` },
          { label: 'Linked Bank Account', value: cd.bankDocId || '—', mono: true, jumpDocId: cd.bankDocId },
          { label: 'Account Holder', value: owner ? `${owner.username} (${cd.citizenDocId})` : cd.citizenDocId || '—', mono: true, jumpDocId: cd.citizenDocId },
          { label: 'Home Branch', value: cd.branchCode || '—', mono: true, jumpDocId: cd.branchCode },
          ...(cd.cardTierName || cd.rewardTierName || cd.rewardBoostPct
            ? [
                {
                  label: 'Tier & Rewards',
                  value: `${cd.cardTierName || 'Standard'} · ${cd.rewardTierName || 'Base'}${cd.rewardBoostPct ? ` (+${cd.rewardBoostPct}% boost)` : ''}${cd.pointsPerEmr !== undefined ? ` · ${cd.pointsPerEmr} pts/EMR` : ''}`,
                },
              ]
            : []),
          {
            label: 'Quick Pay / Limits',
            value: `QuickPay ${cd.quickPayEnabled ? `ON (max ${(cd.quickPayLimitEmr ?? 0).toLocaleString()} EMR)` : 'OFF'} · UPI Max ${(cd.upiPayLimitEmr ?? 0).toLocaleString()} EMR${cd.creditInterestAccruedEmr ? ` · Accrued Int ${cd.creditInterestAccruedEmr} EMR` : ''}`,
            mono: true,
          },
        ],
      });
    }

    // 4d. Branch Transfer (BTR), Fraud Dispute (FRD), Agent Access (AAC) & Withdrawal OTP Requests
    for (const rq of bankRequests) {
      const owner = citizens.find((c) => c.docId === rq.citizenDocId);
      const isTransfer = rq.requestType === 'BranchTransfer';
      const isFraud = rq.requestType === 'FraudDispute';
      const isAgentAccess = rq.requestType === 'AgentAccess';
      const reqPrefix = isTransfer
        ? 'BTR'
        : isFraud
        ? 'FRD'
        : isAgentAccess
        ? 'AAC'
        : 'OTP';
      const reqTypeLabel = isTransfer
        ? 'Branch Transfer Request'
        : isFraud
        ? 'Fraud Dispute'
        : isAgentAccess
        ? 'Agent Access Verification'
        : 'Bank App Withdrawal Code';
      items.push({
        key: `brq:${rq.id}`,
        docId: rq.docId,
        prefix: reqPrefix,
        typeLabel: reqTypeLabel,
        category: 'finance',
        title: isTransfer
          ? `${rq.bankDocId || ''} (${rq.fromBranchCode || '—'} → ${rq.toBranchCode || '—'})`
          : isFraud
          ? `Fraud Dispute · ${rq.disputedTxId || rq.merchantName || rq.bankDocId || ''}`
          : isAgentAccess
          ? `Agent Access Request · ${owner ? owner.username : rq.citizenDocId || ''}`
          : `Withdrawal Verification · ${rq.bankDocId || ''}`,
        subtitle: `${owner ? owner.username : rq.citizenDocId || ''} · Status ${rq.status || 'Pending'}${rq.requestedAmountEmr ? ` · ${rq.requestedAmountEmr} EMR` : ''}${rq.disputedAmountEmr ? ` · Disputed ${rq.disputedAmountEmr} EMR` : ''}`,
        status: rq.status || 'Pending',
        statusTone:
          rq.status === 'Approved' || rq.status === 'Used' || rq.status === 'Refunded'
            ? 'emerald'
            : rq.status === 'Declined' || rq.status === 'Expired'
            ? 'red'
            : 'amber',
        madeByMark: rq.madeByMark,
        approvedByMark: rq.approvedByMark,
        approvalStatus: rq.approvalStatus,
        targetTab: 'requests_alerts',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: rq.id },
        searchTokens: [
          rq.docId,
          rq.requestType || '',
          rq.bankDocId || '',
          rq.citizenDocId || '',
          owner?.username || '',
          rq.fromBranchCode || '',
          rq.toBranchCode || '',
          rq.branchCode || '',
          rq.disputedTxId || '',
          rq.merchantDocId || '',
          rq.merchantName || '',
          rq.status || '',
          rq.reason || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Request Doc ID', value: rq.docId, mono: true },
          { label: 'Bank Account', value: rq.bankDocId || '—', mono: true, jumpDocId: rq.bankDocId },
          { label: 'Citizen', value: owner ? `${owner.username} (${rq.citizenDocId})` : rq.citizenDocId || '—', mono: true, jumpDocId: rq.citizenDocId },
          isTransfer
            ? { label: 'Branch Move', value: `${rq.fromBranchCode || '—'} → ${rq.toBranchCode || '—'}`, mono: true }
            : isFraud
            ? { label: 'Disputed Tx', value: `${rq.disputedTxId || '—'} (${rq.disputedAmountEmr ?? 0} EMR)`, mono: true, jumpDocId: rq.disputedTxId }
            : { label: 'Verification Code', value: '•••••• (Citizen Bank App Only)', mono: true },
          ...(rq.merchantDocId
            ? [{ label: 'Merchant', value: `${rq.merchantName || ''} (${rq.merchantDocId})`, mono: true, jumpDocId: rq.merchantDocId }]
            : []),
          { label: 'Status', value: rq.status || 'Pending' },
          { label: 'Notes', value: rq.reason || rq.fraudProof || '—' },
        ],
      });
    }

    // 4e. Big Payment & Banking Alerts (ALR)
    for (const al of bankAlerts) {
      const owner = citizens.find((c) => c.docId === al.citizenDocId);
      items.push({
        key: `alr:${al.id}`,
        docId: al.docId,
        prefix: 'ALR',
        typeLabel: `Banking Alert (${al.alertType || 'Info'})`,
        category: 'finance',
        title: al.title || 'Banking Alert',
        subtitle: `${al.bankDocId || ''} · ${owner ? owner.username : al.citizenDocId || ''}${al.amountEmr ? ` · ${al.amountEmr} EMR` : ''}`,
        status: al.read ? 'Read' : 'Unread',
        statusTone: al.severity === 'high' ? 'red' : al.severity === 'warning' ? 'amber' : 'slate',
        madeByMark: al.madeByMark,
        targetTab: 'requests_alerts',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: al.id },
        searchTokens: [
          al.docId,
          al.alertType || '',
          al.title || '',
          al.message || '',
          al.bankDocId || '',
          al.branchCode || '',
          al.citizenDocId || '',
          owner?.username || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Alert Doc ID', value: al.docId, mono: true },
          { label: 'Bank Account', value: al.bankDocId || '—', mono: true, jumpDocId: al.bankDocId },
          { label: 'Citizen', value: owner ? `${owner.username} (${al.citizenDocId})` : al.citizenDocId || '—', mono: true, jumpDocId: al.citizenDocId },
          { label: 'Alert Type', value: `${al.alertType || 'Info'} (${al.severity || 'info'})` },
          { label: 'Details', value: al.message || '—' },
        ],
      });
    }

    // 5. Tax Bills (TX)
    for (const tx of taxBills) {
      const owner = citizens.find((c) => c.docId === tx.citizenDocId);
      items.push({
        key: `tx:${tx.id}`,
        docId: tx.docId,
        prefix: 'TX',
        typeLabel: `${tx.category || 'Civic'} Tax Bill`,
        category: 'finance',
        title: `${tx.category || 'Civic'} Tax · ${owner ? owner.username : tx.citizenDocId || ''}`,
        subtitle: `${tx.citizenDocId || ''}${tx.linkedPlotDocId ? ` · Plot ${tx.linkedPlotDocId}` : ''} · ${tx.status || 'Unpaid'}`,
        status: tx.status || 'Unpaid',
        statusTone: tx.status === 'Paid' ? 'emerald' : tx.status === 'Overdue' ? 'red' : 'amber',
        amountIon: tx.amountIon ?? 0,
        madeByMark: tx.madeByMark,
        approvedByMark: tx.approvedByMark,
        approvalStatus: tx.approvalStatus,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: tx.id },
        searchTokens: [
          tx.docId,
          tx.citizenDocId || '',
          owner?.username || '',
          tx.category || '',
          tx.linkedPlotDocId || '',
          tx.status || '',
          tx.madeByMark || '',
          tx.approvedByMark || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Tax Doc ID', value: tx.docId, mono: true },
          {
            label: 'Taxpayer',
            value: owner ? `${owner.username} (${tx.citizenDocId})` : tx.citizenDocId || '—',
            mono: true,
            jumpDocId: tx.citizenDocId,
          },
          { label: 'Category', value: tx.category || 'Civic' },
          {
            label: 'Linked Plot',
            value: tx.linkedPlotDocId || 'N/A',
            mono: true,
            jumpDocId: tx.linkedPlotDocId,
          },
          { label: 'Status', value: `${tx.status || 'Unpaid'}${tx.paidCurrency ? ` via ${tx.paidCurrency}` : ''}` },
        ],
      });
    }

    // 6. Checkpoint Scan Logs (SC)
    for (const sc of scanLogs) {
      items.push({
        key: `sc:${sc.id}`,
        docId: sc.docId,
        prefix: 'SC',
        typeLabel: 'Checkpoint Scan Log',
        category: 'finance',
        title: `${sc.travelerUsername || 'Unknown'} at ${sc.checkpointCode || '—'}`,
        subtitle: `${sc.passCode || 'No Ticket'} · ${sc.lane || 'Standard'} · ${sc.verdict || ''}`,
        status: (sc.verdict || '').startsWith('ALLOW') || (sc.verdict || '').startsWith('CLEAR') ? 'Allowed' : 'Refused',
        statusTone:
          (sc.verdict || '').startsWith('ALLOW') || (sc.verdict || '').startsWith('CLEAR')
            ? 'emerald'
            : 'red',
        madeByMark: sc.workerMark,
        targetTab: 'vip_lane',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: sc.id },
        searchTokens: [
          sc.docId,
          sc.checkpointCode || '',
          sc.lane || '',
          sc.travelerUsername || '',
          sc.passCode || '',
          sc.workerUsername || '',
          sc.workerMark || '',
          sc.fromArea || '',
          sc.toArea || '',
          sc.verdict || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Scan Doc ID', value: sc.docId, mono: true },
          { label: 'Checkpoint', value: `${sc.checkpointCode || '—'} (${sc.fromArea || ''} → ${sc.toArea || ''})`, mono: true },
          { label: 'Working Lane', value: sc.lane || '—' },
          { label: 'Traveler', value: sc.travelerUsername || '—', mono: true },
          {
            label: 'Ticket / Pass Checked',
            value: sc.passCode || 'None',
            mono: true,
            jumpDocId: sc.passCode && sc.passCode !== 'None' && sc.passCode !== 'HOME-CITIZEN-FREE' ? sc.passCode : undefined,
          },
          {
            label: 'Inspecting Worker',
            value: `${sc.workerUsername || ''} (${sc.workerMark || ''})`,
            mono: true,
            jumpDocId: sc.workerMark,
          },
          { label: 'Verdict', value: sc.verdict || '—' },
        ],
      });
    }

    // 7. Gov Buildings (GO), Gov Workers (WK), Agent Shops (SH) & Approval Requests (APR)
    for (const b of buildings) {
      items.push({
        key: `go:${b.id}`,
        docId: b.docId,
        prefix: 'GO',
        typeLabel: 'Gov Office Building',
        category: 'staff',
        title: b.name,
        subtitle: `${b.officialMark} · Area ${b.areaCode}${b.instantApproval ? ' · Instant Approval' : ''}`,
        status: b.active ? 'Active' : 'Inactive',
        statusTone: b.active ? 'emerald' : 'slate',
        targetTab: 'queue_staff',
        deleteTarget: { mode: 'collection', subcollection: 'staff', id: b.id },
        searchTokens: [b.docId, b.officialMark, b.name, b.areaCode, b.code].join(' ').toLowerCase(),
        details: [
          { label: 'Building Doc ID', value: b.docId, mono: true },
          { label: 'Official Stamp Prefix', value: b.officialMark, mono: true },
          { label: 'Building Name', value: b.name },
          { label: 'City Area', value: b.areaCode, mono: true },
          { label: 'Instant Approval', value: b.instantApproval ? 'Yes' : 'No' },
          { label: 'Inter-City Clearance', value: b.handlesIntercity ? 'Authorized' : 'Local Only' },
        ],
      });
    }

    for (const w of workers) {
      const roleObj = roles.find((r) => r.id === w.roleId);
      items.push({
        key: `wk:${w.id}`,
        docId: w.docId,
        prefix: 'WK',
        typeLabel: 'Gov Worker',
        category: 'staff',
        title: `${w.name} (${w.username || ''})`,
        subtitle: `${w.officialMark} · ${roleObj?.name || w.rank}${w.assignedCheckpointCode ? ` · CP ${w.assignedCheckpointCode}` : ''}`,
        status: w.active ? 'Active' : 'Inactive',
        statusTone: w.active ? 'emerald' : 'slate',
        targetTab: 'queue_staff',
        deleteTarget: { mode: 'collection', subcollection: 'staff', id: w.id },
        searchTokens: [
          w.docId,
          w.officialMark,
          w.name,
          w.username || '',
          w.rank || '',
          w.linkedCitizenDocId || '',
          w.assignedCheckpointCode || '',
          roleObj?.name || '',
          roleObj?.code || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Worker Doc ID', value: w.docId, mono: true },
          { label: 'Official Mark', value: w.officialMark, mono: true },
          { label: 'Name / Username', value: `${w.name} · ${w.username || ''}` },
          {
            label: 'Linked Citizen CZ',
            value: w.linkedCitizenDocId || 'Not linked',
            mono: true,
            jumpDocId: w.linkedCitizenDocId,
          },
          { label: 'Assigned Role', value: roleObj ? `${roleObj.name} (${roleObj.code})` : w.rank || 'Gov Worker' },
          { label: 'Assigned Checkpoint', value: w.assignedCheckpointCode || 'Unrestricted / Office', mono: true },
        ],
      });
    }

    for (const s of shops) {
      items.push({
        key: `sh:${s.id}`,
        docId: s.docId,
        prefix: 'SH',
        typeLabel: 'Agent Shop',
        category: 'staff',
        title: s.name,
        subtitle: `${s.officialMark} · Owner ${s.ownerCitizenDocId || '—'} · ${(s.sellers || []).length} sellers`,
        status: s.active ? 'Active' : 'Inactive',
        statusTone: s.active ? 'emerald' : 'slate',
        amountIon: s.commissionEarnedIon ?? 0,
        targetTab: 'queue_staff',
        deleteTarget: { mode: 'collection', subcollection: 'staff', id: s.id },
        searchTokens: [
          s.docId,
          s.officialMark,
          s.name,
          s.areaCode,
          s.ownerCitizenDocId || '',
          ...(s.sellers || []).flatMap((sl) => [sl.officialMark, sl.username, sl.linkedCitizenDocId || '']),
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Shop Doc ID', value: s.docId, mono: true },
          { label: 'Shop Official Mark', value: s.officialMark, mono: true },
          {
            label: 'Owner Citizen CZ',
            value: s.ownerCitizenDocId || '—',
            mono: true,
            jumpDocId: s.ownerCitizenDocId,
          },
          {
            label: 'Cash Collected / Remitted',
            value: `${s.cashCollectedIon ?? 0} ION collected · ${s.cashRemittedIon ?? 0} ION remitted (${Math.max(0, (s.cashCollectedIon ?? 0) - (s.cashRemittedIon ?? 0))} ION owed)`,
            mono: true,
          },
          {
            label: 'Online Sales (Direct to Gov)',
            value: `${s.onlineSalesIon ?? 0} ION`,
            mono: true,
          },
          {
            label: '5% Commission Earned / Paid',
            value: `${s.commissionEarnedIon ?? 0} ION earned · ${s.commissionPaidIon ?? 0} ION paid`,
            mono: true,
          },
        ],
        notes: (s.sellers || []).map(
          (sl) => `${sl.officialMark} · ${sl.username}${sl.linkedCitizenDocId ? ` (CZ ${sl.linkedCitizenDocId})` : ''}`
        ),
      });
    }

    for (const a of approvals) {
      const hasPrio = Boolean(a.isPriority || (a.priorityFeeIon ?? 0) > 0);
      items.push({
        key: `apr:${a.id}`,
        docId: `APR-${a.targetDocId}`,
        prefix: 'APR',
        typeLabel: `Approval (${a.docType})`,
        category: 'staff',
        title: a.summary,
        subtitle: `Target ${a.targetDocId} · Citizen ${a.citizenDocId} · Requires ${a.requiredRank}${hasPrio ? ` · PRIORITY +${a.priorityFeeIon ?? 0} ION` : ''}`,
        status: a.status,
        statusTone: a.status === 'Approved' ? 'emerald' : a.status === 'Declined' ? 'red' : 'amber',
        amountIon: a.amountIon,
        madeByMark: a.madeByMark,
        approvedByMark: a.approvedByMark || `Pending ${a.requiredRank}`,
        targetTab: 'queue_staff',
        deleteTarget: { mode: 'collection', subcollection: 'approvals', id: a.id },
        searchTokens: [
          a.id,
          a.targetDocId,
          a.docType,
          a.citizenDocId,
          a.summary,
          a.madeByMark,
          a.approvedByMark || '',
          a.status,
          a.requiredRank,
          a.priorityTier || '',
          a.payerCitizenDocId || '',
          a.paymentChoice || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Target Document ID', value: a.targetDocId, mono: true, jumpDocId: a.targetDocId },
          { label: 'Subject Citizen', value: a.citizenDocId, mono: true, jumpDocId: a.citizenDocId },
          { label: 'Required Authority', value: a.requiredRank },
          { label: 'Review Status', value: a.status },
          {
            label: 'Queue Priority',
            value: hasPrio
              ? `${a.priorityTier || 'Priority'} (+${a.priorityFeeIon ?? 0} ION)`
              : 'Standard',
          },
          {
            label: 'Payment Source',
            value: a.paymentChoice
              ? `${a.paymentChoice}${a.payerCardLast4 ? ` •••• ${a.payerCardLast4}` : ''}${a.payerCitizenDocId && a.payerCitizenDocId !== a.citizenDocId ? ` (Sponsor ${a.payerCitizenDocId})` : ''}`
              : a.paymentMethod || '—',
          },
          { label: 'Summary', value: a.summary },
        ],
      });
    }

    for (const mr of merchants) {
      const owner = citizens.find((c) => c.docId === mr.citizenDocId);
      items.push({
        key: `mr:${mr.id}`,
        docId: mr.docId,
        prefix: 'MR',
        typeLabel: 'Merchant Business',
        category: 'finance',
        title: mr.businessName || mr.docId,
        subtitle: `${mr.businessCategory || 'Retail'} · Owner ${owner ? `${owner.username} (${mr.citizenDocId})` : mr.citizenDocId || '—'} · UPI ${mr.businessUpiId || '—'}`,
        status: mr.fraudFlagged ? 'Fraud Flagged' : mr.status || 'Active',
        statusTone: mr.fraudFlagged ? 'red' : 'emerald',
        madeByMark: mr.madeByMark,
        approvedByMark: mr.approvedByMark,
        approvalStatus: mr.approvalStatus,
        targetTab: 'merchants',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: mr.id },
        searchTokens: [
          mr.docId,
          mr.businessName || '',
          mr.businessCategory || '',
          mr.chainGroup || '',
          mr.businessUpiId || '',
          mr.citizenDocId || '',
          ...(mr.managerCitizenDocIds || []),
          owner?.username || '',
          mr.bankDocId || '',
          mr.areaCode || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Merchant Doc ID', value: mr.docId, mono: true },
          { label: 'Business Name', value: `${mr.businessName || '—'}${mr.chainGroup ? ` (Chain: ${mr.chainGroup})` : ''}` },
          {
            label: 'Owner Citizen CZ',
            value: owner ? `${owner.username} (${mr.citizenDocId})` : mr.citizenDocId || '—',
            mono: true,
            jumpDocId: mr.citizenDocId,
          },
          ...(mr.managerCitizenDocIds?.length
            ? [{ label: 'Managers', value: mr.managerCitizenDocIds.join(', '), mono: true }]
            : []),
          { label: 'Business Bank Account', value: mr.bankDocId || '—', mono: true, jumpDocId: mr.bankDocId },
          { label: 'Business UPI ID', value: mr.businessUpiId || '—', mono: true },
          {
            label: 'Sales & Tax Ledger',
            value: `${(mr.totalSalesEmr ?? 0).toLocaleString()} EMR sales · ${(mr.totalTaxAccruedEmr ?? 0).toLocaleString()} EMR tax · Card Tax Col ${(mr.cardTaxCollectedEmr ?? 0).toLocaleString()} / Paid ${(mr.cardTaxPaidEmr ?? 0).toLocaleString()} EMR`,
            mono: true,
          },
          ...(mr.fraudFlagged && mr.fraudReason
            ? [{ label: 'Fraud Flag Reason', value: mr.fraudReason }]
            : []),
        ],
      });
    }

    for (const qp of quickPayCodes) {
      const owner = citizens.find((c) => c.docId === qp.citizenDocId);
      items.push({
        key: `qp:${qp.id}`,
        docId: qp.docId,
        prefix: 'QP',
        typeLabel: `Quick Pay (${qp.codeType || 'OneTime'})`,
        category: 'finance',
        title: `${qp.cardNetwork || 'Card'} •••• ${qp.cardLast4 || ''} — ${owner ? owner.username : qp.citizenDocId || ''}`,
        subtitle: `Code ${qp.quickPayCode || '—'} · Max ${qp.maxAmountEmr ?? 0} EMR · ${qp.status || 'Active'}`,
        status: qp.status || 'Active',
        statusTone: qp.status === 'Active' ? 'emerald' : 'slate',
        madeByMark: qp.madeByMark,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: qp.id },
        searchTokens: [
          qp.docId,
          qp.quickPayCode || '',
          qp.cardNetwork || '',
          qp.cardLast4 || '',
          qp.citizenDocId || '',
          owner?.username || '',
          qp.bankDocId || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Quick Pay Doc ID', value: qp.docId, mono: true },
          { label: 'Card', value: `${qp.cardNetwork || ''} •••• ${qp.cardLast4 || ''}`, mono: true },
          { label: 'Owner Citizen', value: owner ? `${owner.username} (${qp.citizenDocId})` : qp.citizenDocId || '—', mono: true, jumpDocId: qp.citizenDocId },
          { label: 'Max Amount', value: `${(qp.maxAmountEmr ?? 0).toLocaleString()} EMR`, mono: true },
          { label: 'Status', value: qp.status || 'Active' },
        ],
      });
    }

    for (const pr of paymentRequests) {
      const owner = citizens.find((c) => c.docId === pr.citizenDocId);
      items.push({
        key: `pn:${pr.id}`,
        docId: pr.docId,
        prefix: 'PN',
        typeLabel: 'Payment Number Request',
        category: 'finance',
        title: `${pr.payeeName || owner?.username || pr.citizenDocId || 'Seller'} — ${(pr.amountEmr ?? 0).toLocaleString()} EMR`,
        subtitle: `Pay # ${pr.paymentNumber || pr.docId} · To ${pr.payeeUpiId || pr.bankDocId || '—'}${pr.requestedFromUpiId ? ` · Requested from ${pr.requestedFromUpiId}` : ''} · ${pr.status || 'Pending'}`,
        status: pr.status || 'Pending',
        statusTone:
          pr.status === 'Paid'
            ? 'emerald'
            : pr.status === 'Cancelled' || pr.status === 'Expired'
            ? 'red'
            : 'amber',
        madeByMark: pr.madeByMark,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: pr.id },
        searchTokens: [
          pr.docId,
          pr.paymentNumber || '',
          pr.payeeName || '',
          pr.payeeUpiId || '',
          pr.merchantName || '',
          pr.merchantDocId || '',
          pr.paymentNote || '',
          pr.requestedFromUpiId || '',
          pr.requestedFromCitizenDocId || '',
          pr.paidByCitizenDocId || '',
          pr.paidTxId || '',
          pr.citizenDocId || '',
          owner?.username || '',
          pr.bankDocId || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Payment Number', value: pr.paymentNumber || pr.docId, mono: true },
          { label: 'Amount Requested', value: `${(pr.amountEmr ?? 0).toLocaleString()} EMR`, mono: true },
          { label: 'Seller / Payee', value: `${pr.payeeName || '—'} (${pr.payeeUpiId || '—'})` },
          { label: 'Receive Account', value: pr.bankDocId || '—', mono: true, jumpDocId: pr.bankDocId },
          { label: 'Note / Reason', value: pr.paymentNote || '—' },
          { label: 'Target Payer UPI / CZ', value: pr.requestedFromUpiId || pr.requestedFromCitizenDocId || 'Open / Anyone with Code', mono: true },
          {
            label: 'Settlement',
            value:
              pr.status === 'Paid'
                ? `${pr.paidByName || pr.paidByCitizenDocId || 'Paid'} via ${pr.paidMethod || 'Online'}${pr.paidTxId ? ` (${pr.paidTxId})` : ''}`
                : pr.status || 'Pending',
          },
        ],
      });
    }

    for (const dc of depositChecks) {
      const owner = citizens.find((c) => c.docId === dc.citizenDocId);
      items.push({
        key: `dck:${dc.id}`,
        docId: dc.depositTxId || dc.docId,
        prefix: 'DP',
        typeLabel: 'Deposit Check & Chest Tag',
        category: 'finance',
        title: `${dc.depositTxId || dc.docId} · ${dc.bankDocId || 'Bank'} (${dc.chestStatus || 'InChest'})`,
        subtitle: `${dc.verificationStatus || 'PendingCheck'} · ${owner ? `${owner.username} (${dc.citizenDocId})` : dc.citizenDocId || '—'}${dc.boxUsed ? ' · Boxed' : ' · Single Tag'}`,
        status: dc.verificationStatus || 'PendingCheck',
        statusTone:
          dc.verificationStatus === 'Verified' || dc.verificationStatus === 'Closed'
            ? 'emerald'
            : dc.verificationStatus === 'ReversedMismatch'
            ? 'red'
            : 'amber',
        madeByMark: dc.madeByMark,
        approvedByMark: dc.approvedByMark,
        approvalStatus: dc.approvalStatus,
        targetTab: 'bank',
        deleteTarget: {
          mode: 'depositCheck',
          depositCheckId: dc.id,
          depositTxId: dc.depositTxId,
        },
        searchTokens: [
          dc.docId,
          dc.depositTxId || '',
          dc.bankDocId || '',
          dc.branchCode || '',
          dc.citizenDocId || '',
          owner?.username || '',
          dc.chestStatus || '',
          dc.verificationStatus || '',
          dc.reversalTxId || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Deposit ID (Tag)', value: dc.depositTxId || dc.docId, mono: true },
          { label: 'Audit Record ID', value: dc.docId, mono: true },
          { label: 'Bank Account', value: dc.bankDocId || '—', mono: true, jumpDocId: dc.bankDocId },
          { label: 'Chest / Safe Location', value: dc.chestStatus || 'InChest' },
          { label: 'Verification Status', value: dc.verificationStatus || 'PendingCheck' },
          { label: 'Packaging', value: dc.boxUsed ? `Box Used (${dc.stacksUsed || 0} stacks)` : `Single Tag Only (${dc.stacksUsed || 0} stacks)` },
          ...(dc.creditedEmr ? [{ label: 'Credited EMR', value: `${dc.creditedEmr.toLocaleString()} EMR`, mono: true }] : []),
          ...(dc.creditedMatIon ? [{ label: 'Credited MAT', value: formatMat(dc.creditedMatIon), mono: true }] : []),
          ...(dc.reversalTxId ? [{ label: 'Reversal Tx ID', value: dc.reversalTxId, mono: true }] : []),
        ],
      });
    }

    // 4f. Card Cashbacks (CB) & Mastercard Gambles (GM)
    for (const cb of cardCashbacks) {
      const owner = citizens.find((c) => c.docId === cb.citizenDocId);
      items.push({
        key: `cb:${cb.id}`,
        docId: cb.docId,
        prefix: 'CB',
        typeLabel: 'Card Cashback Reward',
        category: 'finance',
        title: `${cb.ruleTitle || 'Cashback'} · ${(cb.rewardAmountEmr ?? 0).toLocaleString()} EMR`,
        subtitle: `${owner ? owner.username : cb.citizenDocId || '—'} · ${cb.cardNetwork || 'Card'} •••• ${cb.cardLast4 || ''} · ${cb.status || 'Pending'}`,
        status: cb.status || 'Pending',
        statusTone: cb.status === 'Paid' ? 'emerald' : 'amber',
        madeByMark: cb.madeByMark,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: cb.id },
        searchTokens: [
          cb.docId,
          cb.txId || '',
          cb.citizenDocId || '',
          owner?.username || '',
          cb.bankDocId || '',
          cb.merchantDocId || '',
          cb.merchantName || '',
          cb.ruleTitle || '',
          cb.status || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Cashback Doc ID', value: cb.docId, mono: true },
          { label: 'Source Tx ID', value: cb.txId || '—', mono: true, jumpDocId: cb.txId },
          { label: 'Citizen', value: owner ? `${owner.username} (${cb.citizenDocId})` : cb.citizenDocId || '—', mono: true, jumpDocId: cb.citizenDocId },
          { label: 'Bank Account', value: cb.bankDocId || '—', mono: true, jumpDocId: cb.bankDocId },
          { label: 'Reward Amount', value: `${(cb.rewardAmountEmr ?? 0).toLocaleString()} EMR (Tx ${(cb.txAmountEmr ?? 0).toLocaleString()} EMR)`, mono: true },
          { label: 'Payout Status', value: `${cb.status || 'Pending'}${cb.paidAt ? ` (${cb.paidAt})` : cb.payoutDueAt ? ` (Due ${cb.payoutDueAt})` : ''}` },
        ],
      });
    }

    for (const gm of cardGambles) {
      const owner = citizens.find((c) => c.docId === gm.citizenDocId);
      items.push({
        key: `gm:${gm.id}`,
        docId: gm.docId,
        prefix: 'GM',
        typeLabel: 'Mastercard Gamble Spin',
        category: 'finance',
        title: `${gm.outcome || 'Spin'} · ${(gm.txAmountEmr ?? 0).toLocaleString()} EMR (${gm.oddsPct ?? 0}%)`,
        subtitle: `${owner ? owner.username : gm.citizenDocId || '—'} · •••• ${gm.cardLast4 || ''}${gm.refundTxId ? ` · Refund ${gm.refundTxId}` : ''}`,
        status: gm.outcome || 'Spin',
        statusTone: gm.outcome === 'Won' ? 'emerald' : 'slate',
        madeByMark: gm.madeByMark,
        targetTab: 'bank',
        deleteTarget: { mode: 'collection', subcollection: 'finance', id: gm.id },
        searchTokens: [
          gm.docId,
          gm.txId || '',
          gm.refundTxId || '',
          gm.citizenDocId || '',
          owner?.username || '',
          gm.bankDocId || '',
          gm.outcome || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Gamble Doc ID', value: gm.docId, mono: true },
          { label: 'Source Tx ID', value: gm.txId || '—', mono: true, jumpDocId: gm.txId },
          { label: 'Citizen', value: owner ? `${owner.username} (${gm.citizenDocId})` : gm.citizenDocId || '—', mono: true, jumpDocId: gm.citizenDocId },
          { label: 'Outcome & Odds', value: `${gm.outcome || '—'} (${gm.oddsPct ?? 0}% odds)`, mono: true },
          ...(gm.refundTxId
            ? [{ label: 'Refund Tx ID', value: gm.refundTxId, mono: true, jumpDocId: gm.refundTxId }]
            : []),
        ],
      });
    }

    // 4g. Itemized Transaction Bills & Registered Cash Receipts (BL)
    for (const bl of bills) {
      items.push({
        key: `bl:${bl.id}`,
        docId: bl.docId,
        prefix: 'BL',
        typeLabel: bl.isCashRegistered ? 'Registered Cash Bill' : `Transaction Bill (${bl.paymentMode})`,
        category: 'bills',
        title: `${bl.sellerName || bl.sellerMerchantDocId || 'Seller'} — ${bl.totalEmr.toLocaleString()} EMR`,
        subtitle: `Buyer ${bl.buyerUsername} (${bl.buyerCitizenDocId}) · ${bl.items.length} item${bl.items.length === 1 ? '' : 's'} · ${bl.status}`,
        status: bl.status,
        statusTone: bl.status === 'Paid' ? 'emerald' : bl.status === 'Refunded' ? 'amber' : 'slate',
        amountIon: bl.totalIon,
        madeByMark: bl.madeByMark,
        targetTab: 'all_bills',
        deleteTarget: { mode: 'collection', subcollection: 'bills', id: bl.id },
        searchTokens: [
          bl.docId,
          bl.txId || '',
          bl.paymentMode,
          bl.isCashRegistered ? 'cash registered' : '',
          bl.buyerCitizenDocId,
          bl.buyerUsername,
          bl.sellerMerchantDocId || '',
          bl.sellerName || '',
          bl.sellerCitizenDocId || '',
          bl.branchCode || '',
          bl.status,
          bl.note || '',
          ...bl.items.map((it) => it.name),
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Bill Doc ID', value: bl.docId, mono: true },
          { label: 'Payment Mode', value: `${bl.paymentMode}${bl.isCashRegistered ? ' (Registered Cash)' : ''}` },
          ...(bl.txId ? [{ label: 'Linked Tx ID', value: bl.txId, mono: true, jumpDocId: bl.txId }] : []),
          { label: 'Buyer Citizen', value: `${bl.buyerUsername} (${bl.buyerCitizenDocId})`, mono: true, jumpDocId: bl.buyerCitizenDocId },
          {
            label: 'Seller / Merchant',
            value: `${bl.sellerName || '—'}${bl.sellerMerchantDocId ? ` (${bl.sellerMerchantDocId})` : bl.sellerCitizenDocId ? ` (${bl.sellerCitizenDocId})` : ''}`,
            mono: Boolean(bl.sellerMerchantDocId || bl.sellerCitizenDocId),
            jumpDocId: bl.sellerMerchantDocId || bl.sellerCitizenDocId || undefined,
          },
          {
            label: 'Totals',
            value: `${bl.totalEmr.toLocaleString()} EMR (Subtotal ${bl.subtotalEmr.toLocaleString()} + Tax ${bl.taxEmr.toLocaleString()}${bl.cardTaxEmr ? ` + Card Tax ${bl.cardTaxEmr.toLocaleString()}` : ''})`,
            mono: true,
          },
          ...(bl.note ? [{ label: 'Note', value: bl.note }] : []),
        ],
        notes: bl.items.map(
          (it) => `${it.qty}× ${it.name} @ ${it.unitPriceEmr.toLocaleString()} EMR = ${it.totalEmr.toLocaleString()} EMR`
        ),
      });
    }

    // 4h. Legal Docs — Physical Sign Books & CZ App E-Signs (LG / LGC)
    for (const ld of legalDocs) {
      const signedCount = ld.requiredSigners.filter((s) => s.signed).length;
      const verifiedLinks = ld.linkedDocs.filter((l) => l.verifiedStatus === 'Verified').length;
      const validitySummary =
        ld.validityMode === 'date'
          ? `Date: ${ld.validityValue || 'Unset'}`
          : ld.validityMode === 'text'
          ? `Condition: ${ld.validityValue || 'Unset'}${ld.conditionCompleted ? ' (Completed)' : ''}`
          : 'None (Manual Stop w/ Timer)';
      items.push({
        key: `lg:${ld.id}`,
        docId: ld.docId || ld.id,
        prefix: ld.signMode === 'physical' ? 'LG-PHY' : 'LG-ESN',
        typeLabel: ld.signMode === 'physical' ? 'Legal Doc (Physical Book)' : 'Legal Doc (E-Sign)',
        category: 'legal_docs',
        title: ld.title,
        subtitle: `${ld.legalType.replace('_', ' ')} · ${signedCount}/${ld.requiredSigners.length} signed · ${verifiedLinks}/${ld.linkedDocs.length} links verified · ${ld.status.replace(/_/g, ' ')}`,
        status: ld.status.replace(/_/g, ' '),
        statusTone:
          ld.status === 'Valid'
            ? 'emerald'
            : ld.status === 'Declined' || ld.status === 'Revoked' || ld.status === 'Invalid_Incomplete'
            ? 'red'
            : 'amber',
        madeByMark: ld.madeByMark,
        approvedByMark: ld.approvedByMark,
        targetTab: 'legal_docs',
        deleteTarget: { mode: 'collection', subcollection: 'legalDocs', id: ld.id },
        searchTokens: [
          ld.docId,
          ld.signMode,
          ld.legalType,
          ld.title,
          ld.info,
          ld.fullTerms || '',
          ld.validityMode || '',
          ld.validityValue || '',
          ld.completionApproverCitizenDocId || '',
          ld.completionApproverUsername || '',
          ld.status,
          ld.creatorId,
          ld.creatorName,
          ld.creatorLegalDocId || '',
          ld.creatorDocAprId || '',
          ld.govBuildingDocId || '',
          ld.govBuildingName || '',
          ld.bookRef || '',
          ...ld.requiredSigners.flatMap((s) => [s.citizenDocId, s.username, s.exactSignWords || '']),
          ...ld.linkedDocs.flatMap((l) => [l.docId, l.linkSymbol || '', l.targetIdCode || '', l.scopeCitizenDocId || '', l.label, l.ownerLabel]),
          ...(ld.wildcardRules || []).map((w) => w.expression),
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Legal Doc ID', value: ld.docId || '(Pending ID)', mono: true },
          { label: 'Mode & Type', value: `${ld.signMode === 'physical' ? 'Physical Sign Book' : 'CZ App E-Sign'} · ${ld.legalType.replace('_', ' ')}` },
          {
            label: 'Creator',
            value: `${ld.creatorName} (${ld.creatorType}: ${ld.creatorId})`,
            mono: true,
            jumpDocId: ld.creatorType === 'citizen' || ld.creatorType === 'business' ? ld.creatorId : undefined,
          },
          ...(ld.creatorLegalDocId || ld.creatorDocAprId
            ? [
                {
                  label: 'Creator / Apr IDs',
                  value: `${ld.creatorLegalDocId || '—'} · ${ld.creatorDocAprId || '—'}`,
                  mono: true,
                },
              ]
            : []),
          { label: 'Validity Rule', value: validitySummary },
          ...(ld.validityMode === 'text'
            ? [
                {
                  label: 'Text Stop & Approver',
                  value: `${ld.textCanBeStopped ? 'Stoppable w/ Timer' : 'Non-Stoppable'} · Approver: ${ld.completionApproverUsername || ld.completionApproverCitizenDocId || 'Unset'}${ld.conditionCompleted ? ' (Marked Complete)' : ''}`,
                  jumpDocId: ld.completionApproverCitizenDocId || undefined,
                },
              ]
            : []),
          {
            label: 'Stop Wait Timer',
            value: ld.stopRequestedAt
              ? `Stopping (requested ${ld.stopRequestedAt}, effective ${ld.stopEffectiveAt || '—'})`
              : `${ld.stopDelayMinutes ?? 0} min wait`,
            mono: true,
          },
          ...(ld.signMode === 'physical'
            ? [
                {
                  label: 'Gov Office / Book Ref',
                  value: `${ld.govBuildingName || ld.govBuildingDocId || '—'}${ld.bookRef ? ` · Book: ${ld.bookRef}` : ''}`,
                  jumpDocId: ld.govBuildingDocId || undefined,
                },
              ]
            : []),
          { label: 'Main Terms', value: ld.info },
          ...(ld.fullTerms ? [{ label: 'Full Terms', value: ld.fullTerms }] : []),
        ],
        notes: [
          ...ld.requiredSigners.map(
            (s) =>
              `SIGNER ${s.username} (${s.citizenDocId}): ${s.signed ? `Signed (${s.signedVia || 'app'})` : 'Pending'}${s.exactSignWords ? ` · Exact: "${s.exactSignWords}"` : ''}${s.czSignCheckStatus ? ` · Check: ${s.czSignCheckStatus}` : ''}${s.disputedBySigner ? ` · DISPUTED: ${s.disputeReason || 'Not My Sign'}` : ''}`
          ),
          ...ld.linkedDocs.map(
            (l) =>
              `LINK [${l.linkSymbol || '-'}] ${l.docId} (${l.docType}) — ${l.label} · Owner: ${l.ownerLabel} · ${l.verifiedStatus || 'Pending'}`
          ),
          ...(ld.wildcardRules || []).map((w) => `RULE [${w.mode}] ${w.expression} — ${w.label}`),
        ],
      });
    }

    // 4i. Messages (MSG) — Text, Site Item Shares & P2P Payment Receipts
    for (const msg of messages) {
      const msgTitle =
        msg.kind === 'tx_receipt' && msg.txInfo
          ? `P2P Payment: ${msg.txInfo.currency === 'MAT' ? `${(msg.txInfo.amountIon ?? 0).toFixed(1)} ION` : `${(msg.txInfo.amountEmr ?? 0).toLocaleString()} EMR`}`
          : msg.kind === 'share' && msg.sharedItem
          ? `Shared ${msg.sharedItem.itemType.replace('_', ' ')}: ${msg.sharedItem.docId}`
          : `Text: ${msg.senderUsername} → ${msg.recipientUsername}`;
      items.push({
        key: `msg:${msg.id}`,
        docId: msg.id,
        prefix: 'MSG',
        typeLabel:
          msg.kind === 'tx_receipt'
            ? 'P2P Payment Message'
            : msg.kind === 'share'
            ? 'Shared Item Message'
            : 'Text Message',
        category: 'messages',
        title: msgTitle,
        subtitle: `${msg.senderUsername} (${msg.senderCitizenDocId}) → ${msg.recipientUsername} (${msg.recipientCitizenDocId}) · ${msg.createdAtIso}`,
        status: msg.readByRecipient ? 'Read' : 'Unread',
        statusTone: msg.readByRecipient ? 'emerald' : 'amber',
        deleteTarget: { mode: 'collection', subcollection: 'messages', id: msg.id },
        searchTokens: [
          msg.id,
          msg.threadId,
          msg.kind,
          msg.senderCitizenDocId,
          msg.senderUsername,
          msg.recipientCitizenDocId,
          msg.recipientUsername,
          msg.text || '',
          msg.sharedItem?.docId || '',
          msg.sharedItem?.title || '',
          msg.txInfo?.txId || '',
          msg.txInfo?.billDocId || '',
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Message ID', value: msg.id, mono: true },
          { label: 'Thread ID', value: msg.threadId, mono: true },
          { label: 'Sender', value: `${msg.senderUsername} (${msg.senderCitizenDocId})`, mono: true, jumpDocId: msg.senderCitizenDocId },
          { label: 'Recipient', value: `${msg.recipientUsername} (${msg.recipientCitizenDocId})`, mono: true, jumpDocId: msg.recipientCitizenDocId },
          { label: 'Kind', value: msg.kind },
          { label: 'Read Status', value: msg.readByRecipient ? `Read${msg.readAt ? ` (${msg.readAt})` : ''}` : 'Unread' },
          ...(msg.sharedItem
            ? [
                {
                  label: 'Shared Item',
                  value: `${msg.sharedItem.docId} — ${msg.sharedItem.title}`,
                  mono: true,
                  jumpDocId: msg.sharedItem.docId,
                },
              ]
            : []),
          ...(msg.txInfo
            ? [
                {
                  label: 'Transaction Receipt',
                  value: `${msg.txInfo.txId} (${msg.txInfo.methodLabel})`,
                  mono: true,
                  jumpDocId: msg.txInfo.txId,
                },
              ]
            : []),
          ...(msg.text ? [{ label: 'Text', value: msg.text }] : []),
        ],
      });
    }

    for (const r of roles) {
      items.push({
        key: `role:${r.id}`,
        docId: r.code,
        prefix: 'ROLE',
        typeLabel: 'Civic Access Role',
        category: 'staff',
        title: r.name,
        subtitle: `${r.code} · ${r.allowedTools.length} tools${r.canDeleteOrTransfer ? ' · Delete/Transfer' : ''}`,
        targetTab: 'queue_staff',
        deleteTarget: { mode: 'collection', subcollection: 'roles', id: r.id },
        searchTokens: [r.id, r.code, r.name, r.description || ''].join(' ').toLowerCase(),
        details: [
          { label: 'Role Code', value: r.code, mono: true },
          { label: 'Role Name', value: r.name },
          { label: 'Allowed Tools', value: r.allowedTools.join(', ') || 'None', mono: true },
          { label: 'Delete/Transfer Permission', value: r.canDeleteOrTransfer ? 'Yes' : 'No' },
        ],
      });
    }

    // 8. Network Infrastructure (Territories, Stations, Rail Lines, Highways)
    for (const t of territories) {
      items.push({
        key: `ter:${t.id}`,
        docId: t.fullCode,
        prefix: 'AREA',
        typeLabel: `Territory (${t.kind})`,
        category: 'network',
        title: t.name,
        subtitle: `${t.fullCode}${t.parentCode ? ` · Part of ${t.parentCode}` : ''}`,
        targetTab: 'transit',
        deleteTarget: { mode: 'collection', subcollection: 'territories', id: t.id },
        searchTokens: [t.fullCode, t.code, t.name, t.kind, t.parentCode || '', t.notes || ''].join(' ').toLowerCase(),
        details: [
          { label: 'Official Area Code', value: t.fullCode, mono: true },
          { label: 'Name', value: t.name },
          { label: 'Hierarchy Level', value: t.kind },
          { label: 'Parent Territory', value: t.parentCode || 'Root', mono: true },
          { label: 'Notes', value: t.notes || '—' },
        ],
      });
    }

    for (const st of stations) {
      items.push({
        key: `st:${st.id}`,
        docId: st.code,
        prefix: 'ST',
        typeLabel: 'Transit Station',
        category: 'network',
        title: st.name,
        subtitle: `${st.code} · Area ${st.areaCode} · ${st.tiersServed.join(', ')}`,
        targetTab: 'transit',
        deleteTarget: { mode: 'collection', subcollection: 'stations', id: st.id },
        searchTokens: [st.code, st.name, st.areaCode, st.tiersServed.join(' ')].join(' ').toLowerCase(),
        details: [
          { label: 'Station Code', value: st.code, mono: true },
          { label: 'Station Name', value: st.name },
          { label: 'City Area', value: st.areaCode, mono: true },
          { label: 'Tiers Served', value: st.tiersServed.join(', ') },
        ],
      });
    }

    for (const rl of railLines) {
      items.push({
        key: `rl:${rl.id}`,
        docId: rl.code,
        prefix: 'RL',
        typeLabel: 'Rail / Cart Line',
        category: 'network',
        title: rl.name,
        subtitle: `${rl.code} · ${rl.tier} · ${rl.status}`,
        status: rl.status,
        statusTone: rl.status === 'Active' ? 'emerald' : rl.status === 'Digging' ? 'amber' : 'slate',
        targetTab: 'transit',
        deleteTarget: { mode: 'collection', subcollection: 'railLines', id: rl.id },
        searchTokens: [rl.code, rl.name, rl.tier, rl.status, rl.governingBody].join(' ').toLowerCase(),
        details: [
          { label: 'Line Code', value: rl.code, mono: true },
          { label: 'Line Name', value: rl.name },
          { label: 'Network Tier', value: rl.tier },
          { label: 'Operational Status', value: rl.status },
          { label: 'Governing Body', value: rl.governingBody },
          {
            label: 'Entry Tier Prices',
            value: rl.entryTierPrices.map((e) => `${e.tierLabel}: ${e.priceIon} ION`).join(' · '),
            mono: true,
          },
        ],
      });
    }

    for (const hw of highways) {
      items.push({
        key: `hw:${hw.id}`,
        docId: hw.code,
        prefix: 'HWY',
        typeLabel: 'Walking Highway',
        category: 'network',
        title: hw.name,
        subtitle: `${hw.code} · ${hw.orderedStops.join(' → ')} · ${hw.checkpoints.length} checkpoints`,
        targetTab: 'transit',
        deleteTarget: { mode: 'collection', subcollection: 'highways', id: hw.id },
        searchTokens: [
          hw.code,
          hw.name,
          hw.tier,
          hw.governingBody,
          hw.orderedStops.join(' '),
          hw.checkpoints.map((c) => c.code).join(' '),
        ]
          .join(' ')
          .toLowerCase(),
        details: [
          { label: 'Highway Code', value: hw.code, mono: true },
          { label: 'Highway Name', value: hw.name },
          { label: 'Tier', value: hw.tier },
          { label: 'Ordered Stops', value: hw.orderedStops.join(' → '), mono: true },
          {
            label: 'Checkpoints',
            value: hw.checkpoints
              .map((c) => {
                const mode =
                  c.gateStatus === 'FreeOpen'
                    ? 'Free Open · 0 ION'
                    : c.gateStatus === 'OffOpen'
                    ? `Off/Open · ${c.segmentPriceIon} ION`
                    : `${c.segmentPriceIon} ION`;
                return `${c.code} (${mode})`;
              })
              .join(', '),
            mono: true,
          },
        ],
      });
    }

    return items;
  }, [
    citizens,
    plots,
    mapFeatures,
    passes,
    branches,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    merchants,
    quickPayCodes,
    paymentRequests,
    depositChecks,
    cardCashbacks,
    cardGambles,
    taxBills,
    scanLogs,
    bills,
    legalDocs,
    messages,
    buildings,
    workers,
    shops,
    approvals,
    territories,
    stations,
    railLines,
    highways,
    roles,
  ]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byCat = category === 'all' ? allDocs : allDocs.filter((d) => d.category === category);
    if (!q) return byCat;

    const matched = byCat.filter(
      (d) =>
        d.docId.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        d.searchTokens.includes(q)
    );

    // Float exact Doc ID matches, then prefix Doc ID matches, then everything else
    return matched.sort((a, b) => {
      const aExact = a.docId.toLowerCase() === q ? 0 : a.docId.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.docId.toLowerCase() === q ? 0 : b.docId.toLowerCase().startsWith(q) ? 1 : 2;
      return aExact - bExact;
    });
  }, [allDocs, query, category]);

  const selectedDoc =
    results.find((d) => d.key === selectedKey) || results[0] || null;

  useEffect(() => {
    setInspectorConfirmId('');
  }, [selectedDoc?.key]);

  const manualMatchedDoc = useMemo(() => {
    const clean = manualDeleteId.trim().toLowerCase();
    if (!clean) return null;
    return allDocs.find((d) => d.docId.toLowerCase() === clean) || null;
  }, [manualDeleteId, allDocs]);

  const getUndoPlanForDoc = (docItem: IndexedDocument | null): TransactionUndoPlan | null => {
    const target = docItem?.deleteTarget;
    if (!target) return null;
    if (target.mode === 'transaction') {
      return buildTransactionUndoPlan({
        txId: target.txId,
        targetBankId: target.bankId,
        targetTxEntryId: target.txEntryId,
        bankAccounts,
        bankCards,
        merchants,
        quickPayCodes,
        paymentRequests,
        depositChecks,
        taxBills,
        cardCashbacks,
        cardGambles,
        shops,
        emrPerIon,
      });
    }
    if (target.mode === 'depositCheck') {
      return buildTransactionUndoPlan({
        txId: target.depositTxId,
        targetDepositCheckId: target.depositCheckId,
        bankAccounts,
        bankCards,
        merchants,
        quickPayCodes,
        paymentRequests,
        depositChecks,
        taxBills,
        cardCashbacks,
        cardGambles,
        shops,
        emrPerIon,
      });
    }
    return null;
  };

  const manualUndoPlan = useMemo(
    () => getUndoPlanForDoc(manualMatchedDoc),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      manualMatchedDoc,
      bankAccounts,
      bankCards,
      merchants,
      quickPayCodes,
      paymentRequests,
      depositChecks,
      taxBills,
      cardCashbacks,
      cardGambles,
      shops,
      emrPerIon,
    ]
  );

  const selectedUndoPlan = useMemo(
    () => getUndoPlanForDoc(selectedDoc),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      selectedDoc,
      bankAccounts,
      bankCards,
      merchants,
      quickPayCodes,
      paymentRequests,
      depositChecks,
      taxBills,
      cardCashbacks,
      cardGambles,
      shops,
      emrPerIon,
    ]
  );

  const executeUniversalDelete = async (
    docItem: IndexedDocument,
    typedConfirmation: string
  ) => {
    if (!canUseUniversalDeleter) {
      notify('Only Government Directors / Admins with Delete authority can delete documents.', 'error');
      return;
    }
    if (typedConfirmation.trim().toLowerCase() !== docItem.docId.toLowerCase()) {
      notify(`Type the exact Document ID (${docItem.docId}) manually to confirm deletion.`, 'error');
      return;
    }
    const target = docItem.deleteTarget;
    if (!target || target.mode === 'unsupported') {
      notify(
        target?.mode === 'unsupported'
          ? target.reason
          : 'This record cannot be deleted directly.',
        'error'
      );
      return;
    }

    setDeletingDoc(true);
    try {
      if (target.mode === 'transaction' || target.mode === 'depositCheck') {
        const plan = getUndoPlanForDoc(docItem);
        if (!plan) {
          notify('Could not build transaction undo plan.', 'error');
          return;
        }
        await executeTransactionUndoPlan(plan, {
          bankAccounts,
          bankCards,
          merchants,
          shops,
          upsertDoc,
          removeDoc,
        });
        notify(
          `Undid & deleted ${docItem.docId}: ${plan.summaryLines.slice(0, 3).join(' · ')}`,
          'success'
        );
      } else if (target.mode === 'civicRecord') {
        const cz = citizens.find((c) => c.id === target.citizenId);
        if (!cz) {
          notify('Parent Citizen record not found.', 'error');
          return;
        }
        const nextRecords = cz.civicRecords.filter(
          (r) => r.docId !== target.recordDocId
        );
        await upsertDoc(
          'citizens',
          cz.id,
          { civicRecords: nextRecords },
          false
        );
        notify(`Deleted Civic Record ${docItem.docId} from ${cz.docId}`, 'success');
      } else {
        await removeDoc(target.subcollection, target.id);
        notify(`Permanently deleted ${docItem.docId} (${docItem.typeLabel})`, 'success');
      }
      setManualDeleteId('');
      setManualDeleteAck(false);
      setInspectorConfirmId('');
      if (selectedKey === docItem.key) {
        setSelectedKey('');
      }
    } finally {
      setDeletingDoc(false);
    }
  };

  const canJumpTo = (tab?: GovTargetTab): boolean => {
    if (!tab || !onNavigateTab) return false;
    if (tab === 'queue_staff') {
      return hasTool('approvals') || hasTool('staff_roles') || hasTool('shops');
    }
    if (tab === 'bank') {
      return hasTool('bank') || hasTool('taxes');
    }
    if (tab === 'all_bills') {
      return hasTool('bank') || hasTool('taxes') || hasTool('citizens') || hasTool('doc_search');
    }
    if (tab === 'legal_docs') {
      return (
        hasTool('citizens') ||
        hasTool('approvals') ||
        hasTool('plots') ||
        hasTool('doc_search') ||
        hasTool('overview') ||
        hasTool('bank')
      );
    }
    if (tab === 'merchants') {
      return hasTool('shops') || hasTool('bank');
    }
    if (tab === 'requests_alerts') {
      return hasTool('bank') || hasTool('approvals');
    }
    return hasTool(tab);
  };

  const categories: { id: SearchCategory; label: string }[] = [
    { id: 'all', label: `All (${allDocs.length})` },
    { id: 'citizens', label: 'CZ / CR' },
    { id: 'legal_docs', label: 'Legal Docs (LG)' },
    { id: 'bills', label: 'Bills (BL)' },
    { id: 'passes', label: 'TR / HW / IC / PP / MB' },
    { id: 'plots', label: 'Plots & Map (PL/MAP)' },
    { id: 'finance', label: 'Bank / Cards / TX' },
    { id: 'staff', label: 'GO / WK / SH / APR' },
    { id: 'network', label: 'Network' },
    { id: 'messages', label: 'Messages' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900">
            Universal Document ID Searcher &amp; Deleter
          </h2>
          <p className="text-sm text-slate-600 mt-0.5 break-words">
            Admin, Management &amp; City Office lookup across every official document ID (CZ, CR, PL, MAP, LG, LGC, BL, TR, HW, IC, PP, MB, BK, BR, CD, MR, QP, PN, DP, DCK, WD, UP, CC, CB, GM, FRD, AAC, BTR, OTP, TX, SC, GO, WK, SH, APR, MSG), UPI ID, staff mark, or citizen username.
          </p>
        </div>
        {canUseUniversalDeleter && (
          <button
            type="button"
            onClick={() => {
              setShowManualDeleter((v) => !v);
              setManualDeleteId('');
              setManualDeleteAck(false);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              showManualDeleter
                ? 'bg-red-700 text-white border-red-700'
                : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{showManualDeleter ? 'Close Manual-ID Deleter' : 'Universal Doc Deleter'}</span>
          </button>
        )}
      </div>

      {/* Universal Manual-ID Document Deleter (Paste disabled to prevent accidental deletion) */}
      {canUseUniversalDeleter && showManualDeleter && (
        <div className="bg-red-50/70 border border-red-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-red-900">
                Universal Manual-ID Document Deleter
              </h3>
              <p className="text-xs text-red-800 mt-0.5">
                Type the exact Document ID manually (pasting is disabled) to verify and permanently remove any record from Firestore.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
            <div className="md:col-span-7 space-y-2">
              <label className="block text-xs font-semibold text-red-900">
                Manual Document ID Confirmation (No Paste)
              </label>
              <input
                type="text"
                value={manualDeleteId}
                onChange={(e) => {
                  setManualDeleteId(e.target.value);
                  setManualDeleteAck(false);
                }}
                onPaste={(e) => e.preventDefault()}
                onDrop={(e) => e.preventDefault()}
                autoComplete="off"
                spellCheck={false}
                placeholder="Type exact Doc ID manually, e.g. MR-MC01-1001 or PL-MC01-1002"
                className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-red-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-600/20 focus:border-red-700"
              />
              {manualDeleteId.trim() && !manualMatchedDoc && (
                <p className="text-xs text-red-700 font-mono">
                  No exact Document ID match found for “{manualDeleteId.trim()}”.
                </p>
              )}
              {manualMatchedDoc && (
                <div className="bg-white border border-red-200 rounded-lg p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-red-800">
                      {manualMatchedDoc.docId}
                    </span>
                    <span className="text-slate-500">{manualMatchedDoc.typeLabel}</span>
                  </div>
                  <p className="font-semibold text-slate-900">{manualMatchedDoc.title}</p>
                  <p className="text-slate-600">{manualMatchedDoc.subtitle}</p>
                  {manualMatchedDoc.deleteTarget?.mode === 'unsupported' && (
                    <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                      {manualMatchedDoc.deleteTarget.reason}
                    </p>
                  )}
                  {manualUndoPlan && (
                    <div className="mt-1.5 bg-amber-50 border border-amber-200 rounded px-2.5 py-2 text-[11px] text-amber-900 space-y-0.5">
                      <div className="font-bold">Full Transaction Undo Preview:</div>
                      {manualUndoPlan.summaryLines.map((line, i) => (
                        <div key={i} className="font-mono">
                          • {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-5 bg-white border border-red-200 rounded-lg p-3.5 space-y-3">
              <label className="flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualDeleteAck}
                  onChange={(e) => setManualDeleteAck(e.target.checked)}
                  disabled={
                    !manualMatchedDoc ||
                    manualMatchedDoc.deleteTarget?.mode === 'unsupported'
                  }
                  className="mt-0.5 rounded border-red-300"
                />
                <span>
                  Confirm permanent deletion of{' '}
                  <strong className="font-mono">
                    {manualMatchedDoc ? manualMatchedDoc.docId : 'matched ID'}
                  </strong>
                  . This cannot be undone.
                </span>
              </label>
              <button
                type="button"
                disabled={
                  deletingDoc ||
                  !manualMatchedDoc ||
                  manualMatchedDoc.deleteTarget?.mode === 'unsupported' ||
                  !manualDeleteAck ||
                  manualDeleteId.trim().toLowerCase() !==
                    manualMatchedDoc.docId.toLowerCase()
                }
                onClick={() =>
                  manualMatchedDoc &&
                  void executeUniversalDelete(manualMatchedDoc, manualDeleteId)
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletingDoc
                    ? 'Undoing & Deleting...'
                    : manualUndoPlan
                    ? 'Undo Transaction & Delete'
                    : 'Permanently Delete Document'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prominent Universal Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Enter any Doc ID (e.g. CZ-..., PL-..., MAP-..., LG-..., BL-..., DP-..., UP-..., name@mcbank) or username..."
            className="w-full pl-10 pr-10 py-3 text-sm font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear universal search"
              className="absolute right-3 top-3 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  category === c.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {results.length} matching document{results.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Results List + Document Dossier Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
          {results.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <FileSearch className="w-6 h-6 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-900">No Matching Documents</p>
              <p className="text-xs text-slate-500">
                Try a 2-letter prefix like <span className="font-mono">CZ-</span>,{' '}
                <span className="font-mono">HW-</span>, <span className="font-mono">PL-</span>,{' '}
                <span className="font-mono">BK-</span>, or a Minecraft username.
              </p>
            </div>
          ) : (
            results.map((docItem) => {
              const active = selectedDoc?.key === docItem.key;
              const isExact =
                query.trim().length > 0 &&
                docItem.docId.toLowerCase() === query.trim().toLowerCase();
              return (
                <button
                  key={docItem.key}
                  type="button"
                  onClick={() => setSelectedKey(docItem.key)}
                  className={`w-full text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
                    active
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-mono">
                        <span className="font-bold text-blue-700">{docItem.docId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-sans text-slate-500 truncate">{docItem.typeLabel}</span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 mt-1 truncate">
                        {docItem.title}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      {isExact && (
                        <span className="block text-[10px] font-mono font-semibold text-blue-700">
                          EXACT MATCH
                        </span>
                      )}
                      {docItem.status && (
                        <span
                          className={`text-[11px] font-medium ${
                            docItem.statusTone === 'emerald'
                              ? 'text-emerald-700'
                              : docItem.statusTone === 'red'
                              ? 'text-red-700'
                              : docItem.statusTone === 'amber'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {docItem.status}
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{docItem.subtitle}</p>
                </button>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selectedDoc ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 sticky top-20">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                <div>
                  <p className="text-xs font-mono font-semibold text-blue-700">
                    {selectedDoc.prefix} · {selectedDoc.typeLabel}
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 mt-0.5 font-mono">
                    {selectedDoc.docId}
                  </h3>
                  <p className="text-sm font-medium text-slate-700 mt-0.5">{selectedDoc.title}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedDoc.amountIon !== undefined && selectedDoc.amountIon > 0 && (
                    <div className="mr-2">
                      <DualCurrencyDisplay ion={selectedDoc.amountIon} emrPerIon={emrPerIon} />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(selectedDoc.docId);
                      notify(`Copied Doc ID ${selectedDoc.docId}`, 'info');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy ID</span>
                  </button>
                  {canJumpTo(selectedDoc.targetTab) && selectedDoc.targetTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab?.(selectedDoc.targetTab!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                    >
                      <span>Open Module</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Structured Document Fields with Cross-Reference Links */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                {selectedDoc.details.map((row) => (
                  <div
                    key={row.label}
                    className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 min-w-0"
                  >
                    <p className="text-[11px] text-slate-500">{row.label}</p>
                    {row.jumpDocId ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCategory('all');
                          setQuery(row.jumpDocId!);
                        }}
                        className={`mt-1 text-left font-semibold text-blue-700 hover:underline cursor-pointer break-words ${
                          row.mono ? 'font-mono break-all' : ''
                        }`}
                      >
                        {row.value} →
                      </button>
                    ) : (
                      <p
                        className={`mt-1 font-semibold text-slate-900 break-words whitespace-pre-wrap ${
                          row.mono ? 'font-mono' : ''
                        }`}
                      >
                        {row.value}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Embedded Logs / Sub-records */}
              {selectedDoc.notes && selectedDoc.notes.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-slate-100">
                  <p className="text-xs font-semibold text-slate-900">
                    Linked Entries &amp; Activity ({selectedDoc.notes.length})
                  </p>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {selectedDoc.notes.map((line, i) => (
                      <div
                        key={i}
                        className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200/70 rounded-md px-3 py-2 break-words"
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(selectedDoc.madeByMark || selectedDoc.approvedByMark) && (
                <ProvenanceStamp
                  docId={selectedDoc.docId}
                  madeByMark={selectedDoc.madeByMark}
                  approvedByMark={selectedDoc.approvedByMark}
                  approvalStatus={selectedDoc.approvalStatus}
                />
              )}

              {canUseUniversalDeleter && selectedDoc.deleteTarget && (
                <div className="pt-4 border-t border-slate-100">
                  {selectedDoc.deleteTarget.mode === 'unsupported' ? (
                    <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                      {selectedDoc.deleteTarget.reason}
                    </div>
                  ) : (
                    <div className="bg-red-50/70 border border-red-200 rounded-lg p-3.5 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-red-900">
                        <Trash2 className="w-3.5 h-3.5 text-red-700" />
                        <span>
                          {selectedUndoPlan
                            ? 'Undo & Delete Transaction (Manual ID Required)'
                            : 'Delete Document (Manual ID Required)'}
                        </span>
                      </div>
                      {selectedUndoPlan && (
                        <div className="bg-amber-50 border border-amber-200 rounded px-2.5 py-2 text-[11px] text-amber-900 space-y-0.5">
                          <div className="font-bold">Full Undo Preview (removes/restores balances & linked records):</div>
                          {selectedUndoPlan.summaryLines.map((line, i) => (
                            <div key={i} className="font-mono">
                              • {line}
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="text-[11px] text-red-800">
                        Type <span className="font-mono font-bold">{selectedDoc.docId}</span> manually below (paste blocked) to{' '}
                        {selectedUndoPlan
                          ? 'fully undo this transaction and delete its record.'
                          : 'permanently delete this record.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={inspectorConfirmId}
                          onChange={(e) => setInspectorConfirmId(e.target.value)}
                          onPaste={(e) => e.preventDefault()}
                          onDrop={(e) => e.preventDefault()}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={`Type ${selectedDoc.docId} manually`}
                          className="flex-1 min-w-0 sm:min-w-[200px] px-3 py-1.5 text-xs font-mono bg-white border border-red-300 rounded-md"
                        />
                        <button
                          type="button"
                          disabled={
                            deletingDoc ||
                            inspectorConfirmId.trim().toLowerCase() !==
                              selectedDoc.docId.toLowerCase()
                          }
                          onClick={() =>
                            void executeUniversalDelete(
                              selectedDoc,
                              inspectorConfirmId
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {deletingDoc
                              ? 'Undoing...'
                              : selectedUndoPlan
                              ? 'Undo & Delete'
                              : 'Confirm Delete'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Enter any document ID or select a result on the left to inspect its full government record.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
