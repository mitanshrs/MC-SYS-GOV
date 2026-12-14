import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Landmark, Receipt, Send } from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  emrToIon,
  formatMat,
  generateDocId,
  ionToEmr,
  matToIon,
} from '../lib/currency';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { FinanceRecord } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';

export function CivicBankView({
  scopedCitizenDocId,
  isGovMode = false,
  readOnly = false,
}: {
  scopedCitizenDocId?: string;
  isGovMode?: boolean;
  readOnly?: boolean;
}) {
  const {
    registry,
    plots,
    bankAccounts,
    taxBills,
    operatorSession,
    hasTool,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const canUseBank = !isGovMode || hasTool('bank');
  const canIssueTaxes = !readOnly && isGovMode && hasTool('taxes');

  const visibleBanks = scopedCitizenDocId
    ? bankAccounts.filter((b) => b.citizenDocId === scopedCitizenDocId)
    : bankAccounts;
  const visibleTaxes = scopedCitizenDocId
    ? taxBills.filter((t) => t.citizenDocId === scopedCitizenDocId)
    : taxBills;

  const [lookupBankCzId, setLookupBankCzId] = useState<string>('');
  const [bankTxFind, setBankTxFind] = useState('');
  const [taxFind, setTaxFind] = useState('');

  const activeBank = scopedCitizenDocId
    ? visibleBanks[0]
    : lookupBankCzId
    ? visibleBanks.find((b) => b.citizenDocId === lookupBankCzId)
    : visibleBanks[0];

  const filteredBankTxs = useMemo(() => {
    const list = activeBank?.transactions || [];
    const q = bankTxFind.trim().toLowerCase();
    if (!q) return list;
    return list.filter((tx) =>
      [
        tx.type,
        tx.note,
        tx.counterparty || '',
        tx.timestamp,
        tx.amountEmr !== undefined ? String(tx.amountEmr) : '',
        tx.amountIon !== undefined ? String(tx.amountIon) : '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeBank?.transactions, bankTxFind]);

  const filteredTaxes = useMemo(() => {
    const q = taxFind.trim().toLowerCase();
    if (!q) return visibleTaxes;
    return visibleTaxes.filter((t) =>
      [
        t.docId,
        t.citizenDocId || '',
        t.category || '',
        t.linkedPlotDocId || '',
        t.status || '',
        String(t.amountIon ?? ''),
        t.madeByMark || '',
        t.approvedByMark || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [visibleTaxes, taxFind]);

  // Deposit / Withdraw
  const [emrAmount, setEmrAmount] = useState(100);
  const [matNet, setMatNet] = useState(0);
  const [matDia, setMatDia] = useState(1);
  const [matGol, setMatGol] = useState(0);
  const [matIon, setMatIon] = useState(0);

  // Exchange
  const [exchangeDir, setExchangeDir] = useState<'MAT_TO_EMR' | 'EMR_TO_MAT'>('MAT_TO_EMR');
  const [exchangeAmt, setExchangeAmt] = useState(100);

  // Transfer
  const [recipientCz, setRecipientCz] = useState('');
  const [transferEmr, setTransferEmr] = useState(50);
  const [transferNote, setTransferNote] = useState('');

  // Gov Tax Billing
  const [taxCitizenDocId, setTaxCitizenDocId] = useState('');
  const [taxCategory, setTaxCategory] = useState<'Land' | 'Civic' | 'Transit'>('Land');
  const [taxAmountIon, setTaxAmountIon] = useState(50);

  const nowStr = () => new Date().toISOString().slice(0, 16).replace('T', ' ');

  const handleOpenBankAccount = async (citizenDocId: string) => {
    if (bankAccounts.some((b) => b.citizenDocId === citizenDocId)) {
      notify('This citizen already has a Civic Bank account.', 'info');
      return;
    }
    const docId = generateDocId('BK', citizenDocId.slice(-4));
    const id = `fin_bk_${Date.now()}`;
    const madeByMark = operatorSession?.officialMark || `SELF-${citizenDocId}`;
    await upsertDoc(
      'finance',
      id,
      {
        kind: 'bank',
        docId,
        citizenDocId,
        emeraldBalance: 0,
        matVaultIon: 0,
        transactions: [],
        status: 'Active',
        madeByMark,
        approvedByMark: operatorSession?.officialMark || 'Auto-Opened Civic Bank',
        approvalStatus: 'Approved',
      },
      true
    );
    setLookupBankCzId(citizenDocId);
    notify(`Opened Civic Bank Account ${docId}`, 'success');
  };

  const handleEmrMove = async (dir: 'deposit' | 'withdraw') => {
    if (!activeBank || emrAmount <= 0) return;
    const cur = activeBank.emeraldBalance ?? 0;
    if (dir === 'withdraw' && cur < emrAmount) {
      notify('Insufficient Emerald balance.', 'error');
      return;
    }
    const next = dir === 'deposit' ? cur + emrAmount : cur - emrAmount;
    await upsertDoc(
      'finance',
      activeBank.id,
      {
        emeraldBalance: Number(next.toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}`,
            timestamp: nowStr(),
            type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
            amountEmr: dir === 'deposit' ? emrAmount : -emrAmount,
            note: dir === 'deposit' ? 'Emerald Banking Deposit' : 'Emerald Cash Withdrawal',
          },
          ...(activeBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );
    notify(`${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${emrAmount} EMR`, 'success');
  };

  const handleMatVaultMove = async (dir: 'deposit' | 'withdraw') => {
    if (!activeBank) return;
    const deltaIon = matToIon({ net: matNet, dia: matDia, gol: matGol, ion: matIon });
    if (deltaIon <= 0) return;
    const cur = activeBank.matVaultIon ?? 0;
    if (dir === 'withdraw' && cur < deltaIon) {
      notify('Insufficient Mat Vault holdings.', 'error');
      return;
    }
    await upsertDoc(
      'finance',
      activeBank.id,
      {
        matVaultIon: dir === 'deposit' ? cur + deltaIon : cur - deltaIon,
        transactions: [
          {
            id: `tx_${Date.now()}`,
            timestamp: nowStr(),
            type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
            amountIon: dir === 'deposit' ? deltaIon : -deltaIon,
            note: `${dir === 'deposit' ? 'Stored' : 'Withdrew'} ${formatMat(deltaIon)} in Mat Vault`,
          },
          ...(activeBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );
    notify(`${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatMat(deltaIon)}`, 'success');
  };

  const handleExchange = async () => {
    if (!activeBank || exchangeAmt <= 0) return;
    if (exchangeDir === 'MAT_TO_EMR') {
      if ((activeBank.matVaultIon ?? 0) < exchangeAmt) {
        notify('Insufficient Mat Vault ION for conversion.', 'error');
        return;
      }
      const gainedEmr = ionToEmr(exchangeAmt, emrPerIon);
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          matVaultIon: (activeBank.matVaultIon ?? 0) - exchangeAmt,
          emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + gainedEmr).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              timestamp: nowStr(),
              type: 'Exchange',
              amountIon: -exchangeAmt,
              amountEmr: gainedEmr,
              note: `Converted ${formatMat(exchangeAmt)} → ${gainedEmr} EMR (1 ION = ${emrPerIon} EMR)`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
      notify(`Exchanged ${formatMat(exchangeAmt)} into ${gainedEmr} EMR`, 'success');
    } else {
      if ((activeBank.emeraldBalance ?? 0) < exchangeAmt) {
        notify('Insufficient EMR balance for conversion.', 'error');
        return;
      }
      const gainedIon = emrToIon(exchangeAmt, emrPerIon);
      await upsertDoc(
        'finance',
        activeBank.id,
        {
          emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - exchangeAmt).toFixed(2)),
          matVaultIon: (activeBank.matVaultIon ?? 0) + gainedIon,
          transactions: [
            {
              id: `tx_${Date.now()}`,
              timestamp: nowStr(),
              type: 'Exchange',
              amountEmr: -exchangeAmt,
              amountIon: gainedIon,
              note: `Converted ${exchangeAmt} EMR → ${formatMat(gainedIon)} (1 ION = ${emrPerIon} EMR)`,
            },
            ...(activeBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
      notify(`Exchanged ${exchangeAmt} EMR into ${formatMat(gainedIon)}`, 'success');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || transferEmr <= 0 || !recipientCz) return;
    if ((activeBank.emeraldBalance ?? 0) < transferEmr) {
      notify('Insufficient EMR balance for transfer.', 'error');
      return;
    }
    const targetBank = bankAccounts.find((b) => b.citizenDocId === recipientCz);
    if (!targetBank || targetBank.id === activeBank.id) {
      notify('Recipient must hold an active Civic Bank account.', 'error');
      return;
    }

    await upsertDoc(
      'finance',
      activeBank.id,
      {
        emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - transferEmr).toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}`,
            timestamp: nowStr(),
            type: 'Transfer',
            amountEmr: -transferEmr,
            counterparty: recipientCz,
            note: transferNote || `Transfer to ${recipientCz}`,
          },
          ...(activeBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );

    await upsertDoc(
      'finance',
      targetBank.id,
      {
        emeraldBalance: Number(((targetBank.emeraldBalance ?? 0) + transferEmr).toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}_r`,
            timestamp: nowStr(),
            type: 'Transfer',
            amountEmr: transferEmr,
            counterparty: activeBank.citizenDocId,
            note: transferNote || `Transfer from ${activeBank.citizenDocId}`,
          },
          ...(targetBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );

    setTransferNote('');
    notify(`Transferred ${transferEmr} EMR to ${recipientCz}`, 'success');
  };

  const handlePayTax = async (tax: FinanceRecord, currency: 'EMR' | 'MAT') => {
    const bank = bankAccounts.find((b) => b.citizenDocId === tax.citizenDocId);
    const amountIon = tax.amountIon ?? 0;
    if (currency === 'EMR' && bank) {
      const emrNeeded = ionToEmr(amountIon, emrPerIon);
      if ((bank.emeraldBalance ?? 0) < emrNeeded) {
        notify(`Need ${emrNeeded} EMR in Bank Account ${bank.docId}.`, 'error');
        return;
      }
      await upsertDoc(
        'finance',
        bank.id,
        {
          emeraldBalance: Number(((bank.emeraldBalance ?? 0) - emrNeeded).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              timestamp: nowStr(),
              type: 'TaxPayment',
              amountEmr: -emrNeeded,
              note: `Paid Tax Bill ${tax.docId} (${tax.category})`,
            },
            ...(bank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
    } else if (currency === 'MAT' && bank) {
      if ((bank.matVaultIon ?? 0) < amountIon) {
        notify(`Need ${formatMat(amountIon)} in Mat Vault.`, 'error');
        return;
      }
      await upsertDoc(
        'finance',
        bank.id,
        {
          matVaultIon: (bank.matVaultIon ?? 0) - amountIon,
          transactions: [
            {
              id: `tx_${Date.now()}`,
              timestamp: nowStr(),
              type: 'TaxPayment',
              amountIon: -amountIon,
              note: `Paid Tax Bill ${tax.docId} via Mat Vault`,
            },
            ...(bank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
    }
    await upsertDoc('finance', tax.id, { status: 'Paid', paidCurrency: currency }, false);
    notify(`Tax Bill ${tax.docId} marked Paid (${currency})`, 'success');
  };

  const handleIssueTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taxCitizenDocId || taxAmountIon <= 0) return;
    const docId = generateDocId('TX', '2026');
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3 (028)';
    await upsertDoc(
      'finance',
      `fin_tx_${Date.now()}`,
      {
        kind: 'tax',
        docId,
        citizenDocId: taxCitizenDocId,
        category: taxCategory,
        amountIon: taxAmountIon,
        status: 'Unpaid',
        madeByMark: mark,
        approvedByMark: mark,
        approvalStatus: 'Approved',
      },
      true
    );
    notify(`Issued Tax Bill ${docId}`, 'success');
  };

  const autoCalcLandTax = () => {
    const ownedPlots = plots.filter((p) => p.citizenDocId === taxCitizenDocId);
    const totalVal = ownedPlots.reduce((s, p) => s + p.totalIon, 0);
    setTaxAmountIon(Math.max(10, Math.round(totalVal * 0.1)));
    setTaxCategory('Land');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Civic Bank (BK) &amp; Tax Ledger (TX)
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Emerald online banking, Mat physical vault (NET/DIA/GOL/ION), live exchange (1 ION = {emrPerIon} EMR), transfers, and taxes.
          </p>
        </div>

        {!scopedCitizenDocId && canUseBank && (
          <div className="w-full md:w-80">
            <CitizenCodeInput
              label="Lookup Citizen Bank Account (CZ ID or Username)"
              value={lookupBankCzId}
              onChange={(czId) => setLookupBankCzId(czId)}
              requireAgentAuth={false}
              placeholder="Type CZ ID or exact MC username..."
            />
          </div>
        )}
      </div>

      {!activeBank && canUseBank ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-900">
            {lookupBankCzId
              ? `No Civic Bank Account Found for ${lookupBankCzId}`
              : 'No Civic Bank Account Opened Yet'}
          </p>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            {readOnly
              ? 'Visit a Government Doc Office to open an official Civic Bank (BK) account linked to your CZ ID.'
              : 'Open an official BK account linked to this CZ ID to hold Emeralds, exchange Mat currency, and settle taxes or postpaid tabs.'}
          </p>
          {!readOnly && (scopedCitizenDocId || lookupBankCzId) && (
            <button
              onClick={() => void handleOpenBankAccount(scopedCitizenDocId || lookupBankCzId)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Open Civic Bank Account (BK)
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Account Balances & Operations */}
          {canUseBank && activeBank && (
            <div className="lg:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <Landmark className="w-5 h-5 text-blue-700" />
                  <div>
                    <p className="text-xs font-mono text-slate-500">{activeBank.docId}</p>
                    <h3 className="text-base font-bold text-slate-900">
                      Account Holder: {activeBank.citizenDocId}
                    </h3>
                  </div>
                </div>
                <span className="text-xs font-mono text-emerald-700 font-medium">
                  1 ION = {emrPerIon} EMR
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <p className="text-xs text-slate-500">Emerald Banking Balance</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                  <p className="text-xs text-slate-500">Mat Currency Vault</p>
                  <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {formatMat(activeBank.matVaultIon ?? 0)}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {(activeBank.matVaultIon ?? 0).toLocaleString()} ION total
                  </p>
                </div>
              </div>

              {/* Deposit / Withdraw EMR & Mat */}
              {!readOnly ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-900">Emerald (EMR) Teller</p>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        value={emrAmount}
                        onChange={(e) => setEmrAmount(Number(e.target.value))}
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() => void handleEmrMove('deposit')}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                      >
                        Deposit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleEmrMove('withdraw')}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                      >
                        Withdraw
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-900">Mat Vault (NET / DIA / GOL / ION)</p>
                    <div className="grid grid-cols-4 gap-1.5">
                      <input type="number" min={0} value={matNet} onChange={(e) => setMatNet(Number(e.target.value))} placeholder="NET" title="Netherite (1000 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                      <input type="number" min={0} value={matDia} onChange={(e) => setMatDia(Number(e.target.value))} placeholder="DIA" title="Diamond (100 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                      <input type="number" min={0} value={matGol} onChange={(e) => setMatGol(Number(e.target.value))} placeholder="GOL" title="Gold (10 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                      <input type="number" min={0} value={matIon} onChange={(e) => setMatIon(Number(e.target.value))} placeholder="ION" title="Iron (1 ION)" className="px-2 py-1 text-xs font-mono border border-slate-300 rounded" />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleMatVaultMove('deposit')}
                        className="flex-1 px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                      >
                        Deposit Mat
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleMatVaultMove('withdraw')}
                        className="flex-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                      >
                        Withdraw Mat
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
                  View-only balance statement. Visit a <strong>Government Doc Office</strong> to deposit, withdraw, exchange currency, transfer EMR, or pay tax bills.
                </div>
              )}

              <ProvenanceStamp
                madeByMark={activeBank.madeByMark}
                approvedByMark={activeBank.approvedByMark}
                approvalStatus={activeBank.approvalStatus}
              />
            </div>

            {/* Live Currency Exchange & P2P Transfer */}
            {!readOnly && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <ArrowLeftRight className="w-4 h-4 text-blue-700" />
                    <span>Mat ↔ Emerald Exchange</span>
                  </div>
                  <select
                    value={exchangeDir}
                    onChange={(e) => setExchangeDir(e.target.value as 'MAT_TO_EMR' | 'EMR_TO_MAT')}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="MAT_TO_EMR">Mat Vault (ION) → Emerald (EMR)</option>
                    <option value="EMR_TO_MAT">Emerald (EMR) → Mat Vault (ION)</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={exchangeAmt}
                    onChange={(e) => setExchangeAmt(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                  <p className="text-[11px] font-mono text-slate-500">
                    Receive:{' '}
                    {exchangeDir === 'MAT_TO_EMR'
                      ? `${ionToEmr(exchangeAmt, emrPerIon).toLocaleString()} EMR`
                      : formatMat(emrToIon(exchangeAmt, emrPerIon))}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleExchange()}
                    className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                  >
                    Convert Currency
                  </button>
                </div>

                <form
                  onSubmit={(e) => void handleTransfer(e)}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Send className="w-4 h-4 text-blue-700" />
                    <span>Citizen Transfer (EMR)</span>
                  </div>
                  <CitizenCodeInput
                    label="Recipient CZ ID or MC Username"
                    value={recipientCz}
                    onChange={(czId) => setRecipientCz(czId)}
                    requireAgentAuth={false}
                    placeholder="Type recipient CZ ID or username"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      value={transferEmr}
                      onChange={(e) => setTransferEmr(Number(e.target.value))}
                      placeholder="EMR"
                      className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      value={transferNote}
                      onChange={(e) => setTransferNote(e.target.value)}
                      placeholder="Memo"
                      className="px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!recipientCz}
                    className="w-full py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    Send Emeralds
                  </button>
                </form>
              </div>
            )}
          </div>
          )}

          {/* Right Column: Bank Ledger & Tax Bills */}
          <div className={`${canUseBank && activeBank ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-5`}>
            {canUseBank && activeBank && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Recent Bank Transactions
                </h3>
                {(activeBank.transactions || []).length > 0 && (
                  <FindBar
                    value={bankTxFind}
                    onChange={setBankTxFind}
                    placeholder="Find transactions by type, memo, counterparty, or date..."
                    matchCount={filteredBankTxs.length}
                    totalCount={(activeBank.transactions || []).length}
                    compact
                  />
                )}
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {filteredBankTxs.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      {(activeBank.transactions || []).length === 0
                        ? 'No transactions yet.'
                        : 'No transactions match your search.'}
                    </p>
                  ) : (
                    filteredBankTxs.map((tx) => (
                      <div
                        key={tx.id}
                        className="text-xs border-b border-slate-100 pb-2 flex items-start justify-between gap-2"
                      >
                        <div>
                          <p className="font-medium text-slate-900">{tx.type}</p>
                          <p className="text-slate-500">{tx.note}</p>
                          <p className="text-[11px] font-mono text-slate-400">{tx.timestamp}</p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          {tx.amountEmr !== undefined && (
                            <div className={tx.amountEmr >= 0 ? 'text-emerald-700' : 'text-red-700'}>
                              {tx.amountEmr >= 0 ? '+' : ''}
                              {tx.amountEmr} EMR
                            </div>
                          )}
                          {tx.amountIon !== undefined && (
                            <div className={tx.amountIon >= 0 ? 'text-slate-900' : 'text-red-700'}>
                              {tx.amountIon >= 0 ? '+' : ''}
                              {tx.amountIon} ION
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Tax Bills */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">Tax Assessments (TX)</h3>
              </div>

              {canIssueTaxes && (
                <form
                  onSubmit={(e) => void handleIssueTax(e)}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5"
                >
                  <CitizenCodeInput
                    label="Taxpayer CZ ID or Username"
                    value={taxCitizenDocId}
                    onChange={(czId) => setTaxCitizenDocId(czId)}
                    requireAgentAuth={false}
                    placeholder="Type taxpayer CZ ID or exact username"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={taxCategory}
                      onChange={(e) => setTaxCategory(e.target.value as 'Land' | 'Civic' | 'Transit')}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="Land">Land Tax</option>
                      <option value="Civic">Civic Tax</option>
                      <option value="Transit">Transit Tax</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={taxAmountIon}
                      onChange={(e) => setTaxAmountIon(Number(e.target.value))}
                      className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={autoCalcLandTax}
                      disabled={!taxCitizenDocId}
                      className="px-2.5 py-1.5 text-xs text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      10% Plots
                    </button>
                    <button
                      type="submit"
                      disabled={!taxCitizenDocId}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      Issue TX
                    </button>
                  </div>
                </form>
              )}

              <FindBar
                value={taxFind}
                onChange={setTaxFind}
                placeholder="Find tax bills by TX ID, CZ ID, plot ID, category, or status..."
                matchCount={filteredTaxes.length}
                totalCount={visibleTaxes.length}
                compact
              />

              <div className="space-y-3">
                {filteredTaxes.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4">
                    {visibleTaxes.length === 0
                      ? 'No tax bills on record.'
                      : 'No tax bills match your search.'}
                  </p>
                ) : (
                  filteredTaxes.map((t) => (
                    <div key={t.id} className="border border-slate-200 rounded-lg p-3.5">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-mono font-semibold text-slate-900">
                            {t.docId} · {t.category} Tax
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Citizen {t.citizenDocId}
                            {t.linkedPlotDocId ? ` · Plot ${t.linkedPlotDocId}` : ''} ·{' '}
                            <strong className={t.status === 'Paid' ? 'text-emerald-700' : 'text-amber-700'}>
                              {t.status}
                            </strong>
                          </p>
                        </div>
                        <DualCurrencyDisplay compact ion={t.amountIon ?? 0} emrPerIon={emrPerIon} />
                      </div>
                      {!readOnly && t.status !== 'Paid' && (
                        <div className="flex items-center gap-2 mt-3">
                          <button
                            type="button"
                            onClick={() => void handlePayTax(t, 'EMR')}
                            className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                          >
                            Pay via Bank EMR
                          </button>
                          <button
                            type="button"
                            onClick={() => void handlePayTax(t, 'MAT')}
                            className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-md hover:bg-slate-200 cursor-pointer"
                          >
                            Pay via Mat Vault
                          </button>
                        </div>
                      )}
                      <ProvenanceStamp
                        madeByMark={t.madeByMark}
                        approvedByMark={t.approvedByMark}
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
