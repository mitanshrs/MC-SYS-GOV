import React, { useMemo, useState } from 'react';
import {
  Ban,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  generateAgentAccessCode,
  generateDocId,
  generateSetupCode,
} from '../lib/currency';
import { ProvenanceStamp } from './ProvenanceFooter';
import { Citizen } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';

export function CitizensAndBansView() {
  const {
    territories,
    citizens,
    plots,
    passes,
    branches,
    bankAccounts,
    operatorSession,
    upsertDoc,
    revokePermanentAgentAccess,
    notify,
  } = useCivic();

  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const isAgent = operatorSession?.type === 'agent';

  // CZ Maker Form
  const [username, setUsername] = useState('');
  const [homeAreaCode, setHomeAreaCode] = useState(areas[0]?.fullCode || 'MC-01');
  const [alsoOpenBank, setAlsoOpenBank] = useState(true);
  const [lastCreatedCz, setLastCreatedCz] = useState<{
    docId: string;
    username: string;
    setupCode: string;
    agentAccessCode: string;
  } | null>(null);

  // Agent External CZ Lookup (requires Fixed Agent Access Code)
  const [agentLookupCzId, setAgentLookupCzId] = useState('');
  const [agentLookupAuthorized, setAgentLookupAuthorized] = useState(false);

  // Directory Find Bar & Civic History Find Bar
  const [citizenFind, setCitizenFind] = useState('');
  const [historyFind, setHistoryFind] = useState('');

  // Directory visible to current operator:
  // Gov workers see all citizens; Agents see CZs they created, CZs with permanent access granted, + any CZ unlocked via code
  const visibleCitizens = useMemo(() => {
    if (!isAgent || !operatorSession) return citizens;
    const markLower = operatorSession.officialMark.toLowerCase();
    const ownOrPermanent = citizens.filter(
      (c) =>
        c.madeByMark.toLowerCase() === markLower ||
        (c.authorizedAgentGrants || []).some(
          (g) => g.officialMark.toLowerCase() === markLower
        )
    );
    if (agentLookupCzId && agentLookupAuthorized) {
      const ext = citizens.find((c) => c.docId === agentLookupCzId);
      if (ext && !ownOrPermanent.some((o) => o.id === ext.id)) {
        return [ext, ...ownOrPermanent];
      }
    }
    return ownOrPermanent;
  }, [isAgent, operatorSession, citizens, agentLookupCzId, agentLookupAuthorized]);

  const filteredCitizens = useMemo(() => {
    const q = citizenFind.trim().toLowerCase();
    if (!q) return visibleCitizens;
    return visibleCitizens.filter((c) =>
      [
        c.docId,
        c.username,
        c.homeAreaCode,
        c.standing,
        c.setupCode,
        c.bannedCityCodes.join(' '),
        c.madeByMark,
        c.approvedByMark,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [visibleCitizens, citizenFind]);

  // Selected Citizen Inspector
  const [selectedId, setSelectedId] = useState<string>('');
  const selectedCitizen: Citizen | undefined =
    filteredCitizens.find((c) => c.id === selectedId) || filteredCitizens[0];

  const filteredCivicRecords = useMemo(() => {
    if (!selectedCitizen) return [];
    const q = historyFind.trim().toLowerCase();
    if (!q) return selectedCitizen.civicRecords;
    return selectedCitizen.civicRecords.filter((rec) =>
      [rec.docId, rec.type, rec.cityCode || '', rec.reason, rec.date, rec.madeByMark, rec.approvedByMark]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [selectedCitizen, historyFind]);

  // Ban Form (Gov Workers only)
  const [banCityCode, setBanCityCode] = useState(areas[1]?.fullCode || 'MC-02');
  const [banReason, setBanReason] = useState('');

  const handleMakeCitizen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    if (citizens.some((c) => c.username.toLowerCase() === username.trim().toLowerCase())) {
      notify('A Citizen ID already exists for that Minecraft username.', 'error');
      return;
    }

    const docId = generateDocId('CZ', homeAreaCode);
    const setupCode = generateSetupCode();
    const agentAccessCode = generateAgentAccessCode();
    const id = `cz_${Date.now()}`;
    const isInstant = Boolean(operatorSession?.instantApproval);
    const madeByMark = operatorSession?.officialMark || 'MC-01-GOV-D3 (028)';
    const approvalStatus = isInstant ? 'Approved' : 'Pending_Gov_Worker';
    const approvedByMark = isInstant ? madeByMark : 'Pending Gov Worker';

    await upsertDoc(
      'citizens',
      id,
      {
        docId,
        username: username.trim(),
        setupCode,
        setupClaimed: false,
        agentAccessCode,
        homeAreaCode,
        standing: 'Good Standing',
        bannedCityCodes: [],
        civicRecords: [],
        madeByMark,
        approvedByMark,
        approvalStatus,
      },
      true
    );

    if (!isInstant) {
      await upsertDoc(
        'approvals',
        `apr_${Date.now()}`,
        {
          docType: 'CZ',
          targetCollection: 'citizens',
          targetDocKey: id,
          targetDocId: docId,
          summary: `New Citizen ID registration for ${username.trim()} (${homeAreaCode})`,
          citizenDocId: docId,
          amountIon: 20,
          madeByMark,
          isAgentSubmission: Boolean(isAgent),
          shopId: operatorSession?.shopId,
          requiredRank: 'Gov Worker',
          status: 'Pending',
        },
        true
      );
    }

    if (alsoOpenBank) {
      const matchedBranch =
        branches.find((br) => br.areaCode === homeAreaCode) || branches[0];
      await upsertDoc(
        'finance',
        `fin_bk_${Date.now()}`,
        {
          kind: 'bank',
          docId: generateDocId('BK', homeAreaCode),
          citizenDocId: docId,
          branchCode: matchedBranch?.branchCode || matchedBranch?.docId || 'BR-MC01-MAIN',
          branchName: matchedBranch?.branchName || 'Marcus Central Main Branch',
          areaCode: homeAreaCode,
          accountType: 'Savings',
          accountLabel: 'Primary Personal Savings',
          upiIds: [],
          isDefaultUsernameReceive: true,
          emeraldBalance: 0,
          matVaultIon: 0,
          transactions: [],
          status: 'Active',
          madeByMark,
          approvedByMark,
          approvalStatus,
        },
        true
      );
    }

    setLastCreatedCz({
      docId,
      username: username.trim(),
      setupCode,
      agentAccessCode,
    });
    setSelectedId(id);
    setUsername('');
    notify(`Created ${docId} — Hand Setup Code ${setupCode} to ${username.trim()}`, 'success');
  };

  const handleRegenerateSetupCode = async (cz: Citizen) => {
    if (isAgent) return;
    const nextCode = generateSetupCode();
    await upsertDoc(
      'citizens',
      cz.id,
      {
        setupCode: nextCode,
        setupClaimed: false,
        passwordHash: '',
        passwordSet: false,
      },
      false
    );
    notify(`Reset password & issued new Setup Code for ${cz.username}: ${nextCode}`, 'success');
  };

  const handleAddBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAgent || !selectedCitizen || !banCityCode || !banReason.trim()) return;
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3 (028)';
    const nextBans = selectedCitizen.bannedCityCodes.includes(banCityCode)
      ? selectedCitizen.bannedCityCodes
      : [...selectedCitizen.bannedCityCodes, banCityCode];
    const nextRecords = [
      {
        docId: generateDocId('CR', 'BAN'),
        date: new Date().toISOString().slice(0, 10),
        type: 'Ban' as const,
        cityCode: banCityCode,
        reason: banReason.trim(),
        madeByMark: mark,
        approvedByMark: mark,
      },
      ...selectedCitizen.civicRecords,
    ].slice(0, 40);

    await upsertDoc(
      'citizens',
      selectedCitizen.id,
      {
        standing: 'Restricted',
        bannedCityCodes: nextBans,
        civicRecords: nextRecords,
      },
      false
    );
    setBanReason('');
    notify(`Barred ${selectedCitizen.username} from entering ${banCityCode}`, 'info');
  };

  const handleLiftBan = async (cz: Citizen, cityCode: string) => {
    if (isAgent) return;
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3 (028)';
    const nextBans = cz.bannedCityCodes.filter((c) => c !== cityCode);
    const nextRecords = [
      {
        docId: generateDocId('CR', 'CLR'),
        date: new Date().toISOString().slice(0, 10),
        type: 'Clearance' as const,
        cityCode,
        reason: `Entry restriction for ${cityCode} lifted.`,
        madeByMark: mark,
        approvedByMark: mark,
      },
      ...cz.civicRecords,
    ].slice(0, 40);

    await upsertDoc(
      'citizens',
      cz.id,
      {
        standing: nextBans.length === 0 ? 'Good Standing' : 'Restricted',
        bannedCityCodes: nextBans,
        civicRecords: nextRecords,
      },
      false
    );
    notify(`Lifted ${cityCode} entry restriction for ${cz.username}`, 'success');
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text);
    notify(`Copied ${text}`, 'info');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          CZ Maker, Setup Codes &amp; Citizen History (CZ / CR)
        </h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Issue official Citizen IDs with Setup Codes and Fixed Agent Access Codes, inspect linked documents, and manage city entry restrictions.
        </p>
      </div>

      {/* CZ Maker Form */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Issue New Citizen ID (CZ Maker)
            </h3>
          </div>
          <span className="text-xs font-mono text-slate-500">
            Made By Stamp: <strong className="text-slate-900">{operatorSession?.officialMark}</strong>
          </span>
        </div>

        <form onSubmit={(e) => void handleMakeCitizen(e)} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Minecraft Username
            </label>
            <input
              type="text"
              required
              autoComplete="off"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. SteveArchitect"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Home Area Code
            </label>
            <select
              value={homeAreaCode}
              onChange={(e) => setHomeAreaCode(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.fullCode}>
                  {a.fullCode} — {a.name}
                </option>
              ))}
            </select>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-2 cursor-pointer">
            <input
              type="checkbox"
              checked={alsoOpenBank}
              onChange={(e) => setAlsoOpenBank(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Also open Civic Bank (BK)</span>
          </label>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Generate CZ &amp; Setup Code</span>
          </button>
        </form>

        {lastCreatedCz && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs space-y-1">
              <p className="font-semibold text-emerald-900">
                Give these credentials to {lastCreatedCz.username}:
              </p>
              <p className="font-mono text-sm text-emerald-950">
                CZ ID: <strong>{lastCreatedCz.docId}</strong> · Setup Code:{' '}
                <strong>{lastCreatedCz.setupCode}</strong>
              </p>
              <p className="font-mono text-xs text-emerald-900">
                Fixed Agent Access Code: <strong>{lastCreatedCz.agentAccessCode}</strong>{' '}
                <span className="font-sans text-emerald-800">(Citizen shares this to authorize external agents)</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(
                  `${lastCreatedCz.docId} | Setup: ${lastCreatedCz.setupCode} | Agent Code: ${lastCreatedCz.agentAccessCode}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Credentials</span>
            </button>
          </div>
        )}
      </div>

      {/* Agent External CZ Access Box */}
      {isAgent && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Lookup External Citizen CZ (Fixed Agent Access Code Required)
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            By default you can view CZ IDs you created. To inspect or create documents under a CZ created by someone else, enter their exact CZ ID/username and their Fixed Agent Access Code below.
          </p>
          <CitizenCodeInput
            label="External Citizen CZ ID or Exact MC Username"
            value={agentLookupCzId}
            onChange={(czId, cz, authorized) => {
              setAgentLookupCzId(czId);
              setAgentLookupAuthorized(authorized);
              if (cz && authorized) {
                setSelectedId(cz.id);
              }
            }}
          />
        </div>
      )}

      {/* Citizens Directory + Dossier Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <FindBar
            value={citizenFind}
            onChange={setCitizenFind}
            placeholder="Find citizens by CZ ID, username, area, ban, or mark..."
            matchCount={filteredCitizens.length}
            totalCount={visibleCitizens.length}
            compact
          />
          {filteredCitizens.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              {citizenFind.trim()
                ? 'No citizens match your search filter.'
                : isAgent
                ? 'No CZ IDs created by your Seller Mark yet. Create a new CZ above or unlock an external CZ using their Fixed Agent Access Code.'
                : 'No Citizen IDs recorded yet.'}
            </div>
          ) : (
            filteredCitizens.map((c) => {
              const active = selectedCitizen?.id === c.id;
              return (
                <div
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-slate-900">{c.username}</p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5">
                        {c.docId} · Home {c.homeAreaCode}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        c.standing === 'Good Standing'
                          ? 'text-emerald-700'
                          : c.standing === 'Restricted'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {c.standing}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs font-mono text-slate-600">
                    <span>
                      {c.passwordSet ? 'Private Password: Set (Hidden)' : `Setup: ${c.setupCode}`}
                    </span>
                    <span>{c.passwordSet ? 'Protected' : c.setupClaimed ? 'Claimed' : 'Unclaimed'}</span>
                  </div>
                  <ProvenanceStamp
                    madeByMark={c.madeByMark}
                    approvedByMark={c.approvedByMark}
                    approvalStatus={c.approvalStatus}
                  />
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selectedCitizen ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <p className="text-xs font-mono text-blue-700">{selectedCitizen.docId}</p>
                  <h3 className="text-lg font-bold text-slate-900">{selectedCitizen.username}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Home: <strong className="font-mono text-slate-800">{selectedCitizen.homeAreaCode}</strong> · Plots:{' '}
                    {plots.filter((p) => p.citizenDocId === selectedCitizen.docId).length} · Passes/Plans:{' '}
                    {passes.filter((p) => p.citizenDocId === selectedCitizen.docId).length} · Bank Accounts:{' '}
                    {bankAccounts.filter((b) => b.citizenDocId === selectedCitizen.docId).length}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedCitizen.passwordSet ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Private Password Set (Hidden)</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => copyText(selectedCitizen.setupCode)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Setup: {selectedCitizen.setupCode}</span>
                    </button>
                  )}
                  {!isAgent && (
                    <button
                      type="button"
                      onClick={() => void handleRegenerateSetupCode(selectedCitizen)}
                      title="Reset password & issue a new one-time Setup Code"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-300 rounded-md cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reset Code</span>
                    </button>
                  )}
                </div>
              </div>

              {!isAgent && selectedCitizen.agentAccessCode && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <span className="text-slate-500">Citizen Fixed Agent Access Code: </span>
                    <strong className="font-mono text-slate-900">{selectedCitizen.agentAccessCode}</strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(selectedCitizen.agentAccessCode!)}
                    className="text-blue-700 hover:underline font-medium cursor-pointer"
                  >
                    Copy
                  </button>
                </div>
              )}

              {(selectedCitizen.authorizedAgentGrants || []).length > 0 && (
                <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 space-y-2 text-xs">
                  <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Permanent Agent Access Grants ({selectedCitizen.authorizedAgentGrants!.length})</span>
                  </p>
                  <div className="space-y-1.5">
                    {selectedCitizen.authorizedAgentGrants!.map((grant) => (
                      <div
                        key={grant.officialMark}
                        className="flex flex-wrap items-center justify-between gap-2 bg-white border border-emerald-200 rounded-md px-3 py-1.5"
                      >
                        <div className="font-mono text-[11px] text-slate-800">
                          <strong>{grant.officialMark}</strong>
                          {grant.agentUsername ? ` · ${grant.agentUsername}` : ''}
                          {grant.shopName ? ` (${grant.shopName})` : ''}
                          <span className="text-slate-400"> · Granted {grant.grantedAt}</span>
                        </div>
                        {!isAgent && (
                          <button
                            type="button"
                            onClick={() => void revokePermanentAgentAccess(selectedCitizen, grant.officialMark)}
                            className="text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* City Entry Restrictions */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Ban className="w-3.5 h-3.5 text-red-700" />
                  <span>City Entry Restrictions (Auto-Declines Passes &amp; Checkpoints)</span>
                </h4>

                {selectedCitizen.bannedCityCodes.length === 0 ? (
                  <p className="text-xs text-emerald-700 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Cleared for entry into all cities.</span>
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {selectedCitizen.bannedCityCodes.map((code) => (
                      <div
                        key={code}
                        className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-mono bg-red-50 text-red-800 border border-red-200 rounded-lg"
                      >
                        <span>Barred: {code}</span>
                        {!isAgent && (
                          <button
                            type="button"
                            onClick={() => void handleLiftBan(selectedCitizen, code)}
                            className="text-red-700 hover:underline font-sans cursor-pointer"
                          >
                            Lift
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {!isAgent && (
                  <form onSubmit={(e) => void handleAddBan(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2">
                    <select
                      value={banCityCode}
                      onChange={(e) => setBanCityCode(e.target.value)}
                      className="sm:col-span-3 px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    >
                      {areas.map((a) => (
                        <option key={a.id} value={a.fullCode}>
                          {a.fullCode}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={banReason}
                      onChange={(e) => setBanReason(e.target.value)}
                      placeholder="History reason for declining city entry..."
                      className="sm:col-span-6 px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-3 px-3 py-2 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 cursor-pointer whitespace-nowrap"
                    >
                      Issue Entry Ban
                    </button>
                  </form>
                )}
              </div>

              {/* Civic History */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">Civic History Log (CR)</h4>
                </div>
                {selectedCitizen.civicRecords.length > 0 && (
                  <FindBar
                    value={historyFind}
                    onChange={setHistoryFind}
                    placeholder="Find CR ID, city code, reason, or mark..."
                    matchCount={filteredCivicRecords.length}
                    totalCount={selectedCitizen.civicRecords.length}
                    compact
                  />
                )}
                {filteredCivicRecords.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    {selectedCitizen.civicRecords.length === 0
                      ? 'No history entries.'
                      : 'No civic history entries match your filter.'}
                  </p>
                ) : (
                  filteredCivicRecords.map((rec) => (
                    <div key={rec.docId} className="border border-slate-200 rounded-lg p-3 text-xs">
                      <div className="flex justify-between font-mono">
                        <span className="font-semibold text-slate-900">
                          {rec.docId} · {rec.type} {rec.cityCode ? `(${rec.cityCode})` : ''}
                        </span>
                        <span className="text-slate-400">{rec.date}</span>
                      </div>
                      <p className="text-slate-600 mt-1">{rec.reason}</p>
                      <ProvenanceStamp
                        madeByMark={rec.madeByMark}
                        approvedByMark={rec.approvedByMark}
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Select or create a Citizen ID (CZ) to view linked documents.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
