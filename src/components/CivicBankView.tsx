import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  AtSign,
  Building2,
  CheckCircle2,
  Copy,
  Landmark,
  Lock,
  Plus,
  Receipt,
  Send,
  Star,
  Trash2,
} from 'lucide-react';
import { isBankBranchRank, useCivic } from '../context/CivicContext';
import {
  emrToIon,
  formatMat,
  generateBankTxId,
  generateDocId,
  ionToEmr,
  matToIon,
} from '../lib/currency';
import { formatUpiId, sanitizeUpiName, UPI_PROVIDERS } from '../lib/security';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { BankAccountType, FinanceRecord } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';

const ACCOUNT_TYPES: BankAccountType[] = ['Savings', 'Current', 'Business'];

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
    territories,
    citizens,
    plots,
    branches,
    bankAccounts,
    taxBills,
    operatorSession,
    hasTool,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const canUseBank = !isGovMode || hasTool('bank');
  const isBankTeller = !readOnly && isGovMode && hasTool('bank');
  const canIssueTaxes = !readOnly && isGovMode && hasTool('taxes');

  const [lookupBankCzId, setLookupBankCzId] = useState<string>('');
  const targetCitizenDocId = scopedCitizenDocId || lookupBankCzId;

  const citizenBanks = useMemo(() => {
    if (targetCitizenDocId) {
      return bankAccounts.filter((b) => b.citizenDocId === targetCitizenDocId);
    }
    return bankAccounts;
  }, [bankAccounts, targetCitizenDocId]);

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  useEffect(() => {
    if (citizenBanks.length === 0) {
      setSelectedBankId('');
    } else if (!citizenBanks.some((b) => b.id === selectedBankId)) {
      const preferred =
        citizenBanks.find((b) => b.isDefaultUsernameReceive) || citizenBanks[0];
      setSelectedBankId(preferred.id);
    }
  }, [citizenBanks, selectedBankId]);

  const activeBank = citizenBanks.find((b) => b.id === selectedBankId) || citizenBanks[0];

  const visibleTaxes = scopedCitizenDocId
    ? taxBills.filter((t) => t.citizenDocId === scopedCitizenDocId)
    : taxBills;

  // Enforce Bank Branch lock when worker's role or post is assigned to specific branch code(s)
  const lockedBranchCodes = useMemo(() => {
    if (!isGovMode || !operatorSession) return [];
    const branchCodeSet = new Set(
      branches.map((br) => (br.branchCode || br.docId).toUpperCase())
    );
    const fromRole = (operatorSession.allowedCheckpointCodes || [])
      .map((c) => c.toUpperCase())
      .filter((c) => c.startsWith('BR-') || branchCodeSet.has(c));
    if (fromRole.length > 0) return fromRole;
    if (isBankBranchRank(operatorSession.rank) && operatorSession.assignedCheckpointCode) {
      const assigned = operatorSession.assignedCheckpointCode.toUpperCase();
      if (assigned.startsWith('BR-') || branchCodeSet.has(assigned)) {
        return [assigned];
      }
    }
    return [];
  }, [isGovMode, operatorSession, branches]);

  const availableBranches = useMemo(() => {
    if (lockedBranchCodes.length === 0) return branches;
    return branches.filter((br) =>
      lockedBranchCodes.includes((br.branchCode || br.docId).toUpperCase())
    );
  }, [branches, lockedBranchCodes]);

  const canManageBranches = isBankTeller && lockedBranchCodes.length === 0;

  // Active Bank Branch for Teller Operations
  const [activeBranchId, setActiveBranchId] = useState<string>('');
  useEffect(() => {
    if (availableBranches.length > 0 && !availableBranches.some((br) => br.id === activeBranchId)) {
      setActiveBranchId(availableBranches[0].id);
    } else if (availableBranches.length === 0) {
      setActiveBranchId('');
    }
  }, [availableBranches, activeBranchId]);

  const activeBranch =
    availableBranches.find((br) => br.id === activeBranchId) || availableBranches[0];

  // Create Branch form
  const [showBranchMgr, setShowBranchMgr] = useState(false);
  const [newBrArea, setNewBrArea] = useState(areas[0]?.fullCode || 'MC-01');
  const [newBrShortCode, setNewBrShortCode] = useState('EAST');
  const [newBrName, setNewBrName] = useState('');

  // Open New Account (Multiple Accounts: Savings / Current / Business)
  const [showOpenAccount, setShowOpenAccount] = useState(false);
  const [newAccType, setNewAccType] = useState<BankAccountType>('Savings');
  const [newAccLabel, setNewAccLabel] = useState('');
  const [newAccBranchId, setNewAccBranchId] = useState('');

  // Last Teller Receipt Banner
  const [lastReceipt, setLastReceipt] = useState<{
    txId: string;
    kind: string;
    summary: string;
    branch: string;
  } | null>(null);

  // Deposit / Withdraw (In-Branch Only)
  const [emrAmount, setEmrAmount] = useState(100);
  const [matNet, setMatNet] = useState(0);
  const [matDia, setMatDia] = useState(1);
  const [matGol, setMatGol] = useState(0);
  const [matIon, setMatIon] = useState(0);

  // Exchange (In-Branch Only)
  const [exchangeDir, setExchangeDir] = useState<'MAT_TO_EMR' | 'EMR_TO_MAT'>('MAT_TO_EMR');
  const [exchangeAmt, setExchangeAmt] = useState(100);

  // UPI Payment State (Available in Citizen Portal & Bank Teller!)
  const [upiTargetInput, setUpiTargetInput] = useState('');
  const [upiAmountEmr, setUpiAmountEmr] = useState(25);
  const [upiMemo, setUpiMemo] = useState('');

  // Create Custom UPI ID (anyname + @provider from list)
  const [newUpiName, setNewUpiName] = useState('');
  const [newUpiProvider, setNewUpiProvider] = useState<string>(UPI_PROVIDERS[0].handle);

  // Gov Tax Billing
  const [taxCitizenDocId, setTaxCitizenDocId] = useState('');
  const [taxCategory, setTaxCategory] = useState<'Land' | 'Civic' | 'Transit'>('Land');
  const [taxAmountIon, setTaxAmountIon] = useState(50);

  // Find Bars
  const [bankTxFind, setBankTxFind] = useState('');
  const [taxFind, setTaxFind] = useState('');

  const filteredBankTxs = useMemo(() => {
    const list = activeBank?.transactions || [];
    const q = bankTxFind.trim().toLowerCase();
    if (!q) return list;
    return list.filter((tx) =>
      [
        tx.txId || '',
        tx.type,
        tx.note,
        tx.counterparty || '',
        tx.upiId || '',
        tx.branchCode || '',
        tx.branchName || '',
        tx.tellerMark || '',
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

  // Live UPI Recipient Resolver (resolves either `name@provider` OR Minecraft username -> chosen default account)
  const resolvedUpiRecipient = useMemo(() => {
    const raw = upiTargetInput.trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();

    if (lower.includes('@')) {
      const targetBank = bankAccounts.find((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === lower)
      );
      if (!targetBank) return { found: false as const, reason: `No account registered with UPI ID "${raw}".` };
      const holder = citizens.find((c) => c.docId === targetBank.citizenDocId);
      return {
        found: true as const,
        via: 'upi' as const,
        matchedHandle: lower,
        bank: targetBank,
        holderName: holder?.username || targetBank.citizenDocId || 'Unknown',
      };
    }

    // Username or CZ ID lookup -> routes to citizen's chosen Default Username Receive Account
    const holder = citizens.find(
      (c) => c.username.toLowerCase() === lower || c.docId.toLowerCase() === lower
    );
    if (!holder) {
      return {
        found: false as const,
        reason: `No citizen found with Minecraft username "${raw}". Enter an exact MC username or a UPI ID (name@provider).`,
      };
    }
    const holderAccounts = bankAccounts.filter((b) => b.citizenDocId === holder.docId);
    if (holderAccounts.length === 0) {
      return {
        found: false as const,
        reason: `${holder.username} does not have an open Civic Bank account yet.`,
      };
    }
    const chosen =
      holderAccounts.find((b) => b.isDefaultUsernameReceive) || holderAccounts[0];
    return {
      found: true as const,
      via: 'username' as const,
      matchedHandle: holder.username,
      bank: chosen,
      holderName: holder.username,
    };
  }, [upiTargetInput, bankAccounts, citizens]);

  const nowStr = () => new Date().toISOString().slice(0, 16).replace('T', ' ');

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageBranches) return;
    const cleanShort = newBrShortCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8);
    const cleanArea = newBrArea.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    if (!cleanShort || !newBrName.trim()) {
      notify('Enter both a Branch Code and Branch Name.', 'error');
      return;
    }
    const branchCode = `BR-${cleanArea}-${cleanShort}`;
    if (branches.some((b) => (b.branchCode || b.docId).toUpperCase() === branchCode)) {
      notify(`Branch ${branchCode} already exists.`, 'error');
      return;
    }
    const id = `fin_br_${Date.now()}`;
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
    await upsertDoc(
      'finance',
      id,
      {
        kind: 'branch',
        docId: branchCode,
        branchCode,
        branchName: newBrName.trim(),
        areaCode: newBrArea,
        status: 'Active',
        madeByMark: mark,
        approvedByMark: mark,
        approvalStatus: 'Approved',
      },
      true
    );
    setActiveBranchId(id);
    setNewBrName('');
    setNewBrShortCode('');
    notify(`Created Bank Branch ${branchCode} (${newBrName.trim()})`, 'success');
  };

  const handleOpenBankAccount = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isBankTeller) return;
    const czId = targetCitizenDocId;
    if (!czId) {
      notify('Look up a citizen CZ ID first.', 'error');
      return;
    }
    const chosenBranch =
      branches.find((br) => br.id === newAccBranchId) || activeBranch;
    const existingForCz = bankAccounts.filter((b) => b.citizenDocId === czId);
    const typePrefix =
      newAccType === 'Business' ? 'B' : newAccType === 'Current' ? 'C' : 'S';
    const docId = generateDocId('BK', `${typePrefix}${czId.slice(-3)}`);
    const id = `fin_bk_${Date.now()}`;
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
    const label =
      newAccLabel.trim() ||
      (newAccType === 'Business'
        ? 'Business Operating Account'
        : newAccType === 'Current'
        ? 'Current Account'
        : 'Personal Savings');

    await upsertDoc(
      'finance',
      id,
      {
        kind: 'bank',
        docId,
        citizenDocId: czId,
        branchCode: chosenBranch?.branchCode || chosenBranch?.docId || 'BR-MC01-MAIN',
        branchName: chosenBranch?.branchName || 'Marcus Central Main Branch',
        areaCode: chosenBranch?.areaCode || 'MC-01',
        accountType: newAccType,
        accountLabel: label,
        upiIds: [],
        isDefaultUsernameReceive: existingForCz.length === 0,
        emeraldBalance: 0,
        matVaultIon: 0,
        transactions: [],
        status: 'Active',
        madeByMark: mark,
        approvedByMark: mark,
        approvalStatus: 'Approved',
      },
      true
    );
    setSelectedBankId(id);
    setNewAccLabel('');
    setShowOpenAccount(false);
    notify(`Opened ${newAccType} Account ${docId} at ${chosenBranch?.branchName || 'Main Branch'}`, 'success');
  };

  const handleSetDefaultUsernameAccount = async (targetAccount: FinanceRecord) => {
    if (!targetAccount.citizenDocId) return;
    const siblings = bankAccounts.filter((b) => b.citizenDocId === targetAccount.citizenDocId);
    for (const acc of siblings) {
      const shouldBeDefault = acc.id === targetAccount.id;
      if (Boolean(acc.isDefaultUsernameReceive) !== shouldBeDefault) {
        await upsertDoc(
          'finance',
          acc.id,
          { isDefaultUsernameReceive: shouldBeDefault },
          false
        );
      }
    }
    notify(
      `Username UPI payments will now go to ${targetAccount.accountLabel || targetAccount.docId} (${targetAccount.accountType || 'Savings'})`,
      'success'
    );
  };

  const handleAddUpiId = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank) return;
    const cleanName = sanitizeUpiName(newUpiName);
    if (cleanName.length < 2) {
      notify('UPI handle name must be at least 2 letters or numbers.', 'error');
      return;
    }
    const fullUpi = formatUpiId(cleanName, newUpiProvider);
    const alreadyTaken = bankAccounts.some((b) =>
      (b.upiIds || []).some((u) => u.toLowerCase() === fullUpi.toLowerCase())
    );
    if (alreadyTaken) {
      notify(`UPI ID ${fullUpi} is already claimed. Choose another name or @provider.`, 'error');
      return;
    }
    const existingList = activeBank.upiIds || [];
    if (existingList.length >= 20) {
      notify('Maximum 20 UPI IDs per bank account reached.', 'error');
      return;
    }
    await upsertDoc(
      'finance',
      activeBank.id,
      { upiIds: [...existingList, fullUpi] },
      false
    );
    setNewUpiName('');
    notify(`Registered UPI ID ${fullUpi} on ${activeBank.docId}`, 'success');
  };

  const handleRemoveUpiId = async (upiToRemove: string) => {
    if (!activeBank) return;
    const nextList = (activeBank.upiIds || []).filter((u) => u !== upiToRemove);
    await upsertDoc('finance', activeBank.id, { upiIds: nextList }, false);
    notify(`Removed UPI ID ${upiToRemove}`, 'info');
  };

  const handleEmrMove = async (dir: 'deposit' | 'withdraw') => {
    if (!isBankTeller || !activeBank || emrAmount <= 0) return;
    if (!activeBranch) {
      notify('Select or create a Bank Branch before processing deposits or withdrawals.', 'error');
      return;
    }
    const cur = activeBank.emeraldBalance ?? 0;
    if (dir === 'withdraw' && cur < emrAmount) {
      notify('Insufficient Emerald balance.', 'error');
      return;
    }
    const branchCode = activeBranch.branchCode || activeBranch.docId;
    const branchName = activeBranch.branchName || branchCode;
    const tellerMark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
    const txId = generateBankTxId(dir === 'deposit' ? 'DP' : 'WD', activeBranch.areaCode || branchCode);
    const next = dir === 'deposit' ? cur + emrAmount : cur - emrAmount;

    await upsertDoc(
      'finance',
      activeBank.id,
      {
        emeraldBalance: Number(next.toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}`,
            txId,
            timestamp: nowStr(),
            type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
            amountEmr: dir === 'deposit' ? emrAmount : -emrAmount,
            branchCode,
            branchName,
            tellerMark,
            note:
              dir === 'deposit'
                ? `In-Branch Cash Deposit at ${branchName}`
                : `In-Branch Cash Withdrawal at ${branchName}`,
          },
          ...(activeBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );
    setLastReceipt({
      txId,
      kind: dir === 'deposit' ? 'In-Branch Deposit' : 'In-Branch Withdrawal',
      summary: `${dir === 'deposit' ? '+' : '-'}${emrAmount} EMR on ${activeBank.docId}`,
      branch: `${branchCode} (${branchName})`,
    });
    notify(`${txId}: ${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${emrAmount} EMR at ${branchCode}`, 'success');
  };

  const handleMatVaultMove = async (dir: 'deposit' | 'withdraw') => {
    if (!isBankTeller || !activeBank) return;
    if (!activeBranch) {
      notify('Select or create a Bank Branch first.', 'error');
      return;
    }
    const deltaIon = matToIon({ net: matNet, dia: matDia, gol: matGol, ion: matIon });
    if (deltaIon <= 0) return;
    const cur = activeBank.matVaultIon ?? 0;
    if (dir === 'withdraw' && cur < deltaIon) {
      notify('Insufficient Mat Vault holdings.', 'error');
      return;
    }
    const branchCode = activeBranch.branchCode || activeBranch.docId;
    const branchName = activeBranch.branchName || branchCode;
    const tellerMark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
    const txId = generateBankTxId(dir === 'deposit' ? 'DP' : 'WD', activeBranch.areaCode || branchCode);

    await upsertDoc(
      'finance',
      activeBank.id,
      {
        matVaultIon: dir === 'deposit' ? cur + deltaIon : cur - deltaIon,
        transactions: [
          {
            id: `tx_${Date.now()}`,
            txId,
            timestamp: nowStr(),
            type: dir === 'deposit' ? 'Deposit' : 'Withdrawal',
            amountIon: dir === 'deposit' ? deltaIon : -deltaIon,
            branchCode,
            branchName,
            tellerMark,
            note: `${dir === 'deposit' ? 'Stored' : 'Withdrew'} ${formatMat(deltaIon)} at ${branchName}`,
          },
          ...(activeBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );
    setLastReceipt({
      txId,
      kind: dir === 'deposit' ? 'In-Branch Mat Deposit' : 'In-Branch Mat Withdrawal',
      summary: `${dir === 'deposit' ? '+' : '-'}${formatMat(deltaIon)} on ${activeBank.docId}`,
      branch: `${branchCode} (${branchName})`,
    });
    notify(`${txId}: ${dir === 'deposit' ? 'Deposited' : 'Withdrew'} ${formatMat(deltaIon)} at ${branchCode}`, 'success');
  };

  const handleExchange = async () => {
    if (!isBankTeller || !activeBank || exchangeAmt <= 0) return;
    const branchCode = activeBranch?.branchCode || activeBranch?.docId;
    const branchName = activeBranch?.branchName;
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
              branchCode,
              branchName,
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
              branchCode,
              branchName,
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

  const handleSendUpiPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBank || upiAmountEmr <= 0 || !resolvedUpiRecipient?.found) return;
    const targetBank = resolvedUpiRecipient.bank;
    if (targetBank.id === activeBank.id) {
      notify('Cannot send a UPI payment to the exact same bank account.', 'error');
      return;
    }
    if ((activeBank.emeraldBalance ?? 0) < upiAmountEmr) {
      notify('Insufficient Emerald balance in the selected source account.', 'error');
      return;
    }

    const txId = generateBankTxId('UP', 'UPI');
    const senderHolder =
      citizens.find((c) => c.docId === activeBank.citizenDocId)?.username ||
      activeBank.citizenDocId ||
      'Sender';
    const receiverDisplay =
      resolvedUpiRecipient.via === 'upi'
        ? resolvedUpiRecipient.matchedHandle
        : `${resolvedUpiRecipient.holderName} (MC Username)`;

    await upsertDoc(
      'finance',
      activeBank.id,
      {
        emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) - upiAmountEmr).toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}`,
            txId,
            timestamp: nowStr(),
            type: 'UPIPayment',
            amountEmr: -upiAmountEmr,
            counterparty: `${resolvedUpiRecipient.holderName} (${targetBank.docId})`,
            upiId: resolvedUpiRecipient.matchedHandle,
            note: upiMemo.trim() || `UPI Pay to ${receiverDisplay}`,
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
        emeraldBalance: Number(((targetBank.emeraldBalance ?? 0) + upiAmountEmr).toFixed(2)),
        transactions: [
          {
            id: `tx_${Date.now()}_r`,
            txId,
            timestamp: nowStr(),
            type: 'UPIPayment',
            amountEmr: upiAmountEmr,
            counterparty: `${senderHolder} (${activeBank.docId})`,
            upiId: resolvedUpiRecipient.matchedHandle,
            note: upiMemo.trim() || `UPI Received from ${senderHolder} via ${receiverDisplay}`,
          },
          ...(targetBank.transactions || []),
        ].slice(0, 100),
      },
      false
    );

    setUpiMemo('');
    setUpiTargetInput('');
    notify(`UPI Payment ${txId}: Sent ${upiAmountEmr} EMR to ${receiverDisplay}`, 'success');
  };

  const handlePayTax = async (tax: FinanceRecord, currency: 'EMR' | 'MAT') => {
    const citizenAccs = bankAccounts.filter((b) => b.citizenDocId === tax.citizenDocId);
    const bank =
      citizenAccs.find((b) => b.isDefaultUsernameReceive) || citizenAccs[0];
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
    const mark = operatorSession?.officialMark || 'MC-01-GOV-D3-028';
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

  const holderCitizen = activeBank
    ? citizens.find((c) => c.docId === activeBank.citizenDocId)
    : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Civic Bank (BK), Branches (BR) &amp; UPI Payments
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            In-branch deposits &amp; withdrawals with receipt IDs (DP-/WD-), Savings/Current/Business multi-accounts, and instant UPI payments by handle or MC username.
          </p>
        </div>

        {!scopedCitizenDocId && canUseBank && (
          <div className="w-full md:w-80">
            <CitizenCodeInput
              label="Lookup Citizen Bank Accounts (CZ ID or Username)"
              value={lookupBankCzId}
              onChange={(czId) => setLookupBankCzId(czId)}
              requireAgentAuth={false}
              placeholder="Type CZ ID or exact MC username..."
            />
          </div>
        )}
      </div>

      {/* Bank Branch Bar & Branch Manager (Bank Teller Mode Only) */}
      {isBankTeller && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-4 h-4 text-blue-700" />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Active Bank Branch Counter (Required for Cash Deposits &amp; Withdrawals)
                </p>
                <p className="text-[11px] text-slate-500">
                  Every in-branch deposit gets a unique <span className="font-mono">DP-</span> ID and every withdrawal gets a <span className="font-mono">WD-</span> ID stamped with this branch.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {lockedBranchCodes.length === 1 && activeBranch ? (
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg">
                  <Lock className="w-3.5 h-3.5 text-emerald-700" />
                  <span>
                    Locked: {activeBranch.branchCode || activeBranch.docId} — {activeBranch.branchName} ({activeBranch.areaCode})
                  </span>
                </div>
              ) : (
                <select
                  value={activeBranch?.id || ''}
                  onChange={(e) => setActiveBranchId(e.target.value)}
                  className="px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {availableBranches.length === 0 ? (
                    <option value="">
                      {lockedBranchCodes.length > 0
                        ? `Assigned Branch (${lockedBranchCodes.join(', ')}) not found`
                        : 'No Bank Branches yet'}
                    </option>
                  ) : (
                    availableBranches.map((br) => (
                      <option key={br.id} value={br.id}>
                        {br.branchCode || br.docId} — {br.branchName} ({br.areaCode})
                      </option>
                    ))
                  )}
                </select>
              )}
              {canManageBranches && (
                <button
                  type="button"
                  onClick={() => setShowBranchMgr((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showBranchMgr ? 'Close Branch Form' : 'New Bank Branch'}</span>
                </button>
              )}
              {targetCitizenDocId && (
                <button
                  type="button"
                  onClick={() => setShowOpenAccount((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Open Another Account</span>
                </button>
              )}
            </div>
          </div>

          {showBranchMgr && canManageBranches && (
            <form
              onSubmit={(e) => void handleCreateBranch(e)}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">City Area</label>
                <select
                  value={newBrArea}
                  onChange={(e) => setNewBrArea(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.fullCode}>
                      {a.fullCode} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Short Code</label>
                <input
                  type="text"
                  required
                  value={newBrShortCode}
                  onChange={(e) => setNewBrShortCode(e.target.value)}
                  placeholder="MAIN / HUB / NTH"
                  className="w-full px-2.5 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Branch Name</label>
                <input
                  type="text"
                  required
                  value={newBrName}
                  onChange={(e) => setNewBrName(e.target.value)}
                  placeholder="Marcus East Plaza Branch"
                  className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Create Branch (BR)
              </button>
            </form>
          )}

          {showOpenAccount && targetCitizenDocId && (
            <form
              onSubmit={(e) => void handleOpenBankAccount(e)}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 items-end bg-slate-50/70 p-3.5 rounded-lg"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Account Type for {targetCitizenDocId}
                </label>
                <select
                  value={newAccType}
                  onChange={(e) => setNewAccType(e.target.value as BankAccountType)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t} Account
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  Account / Business Name
                </label>
                <input
                  type="text"
                  value={newAccLabel}
                  onChange={(e) => setNewAccLabel(e.target.value)}
                  placeholder={
                    newAccType === 'Business'
                      ? 'e.g. Apex Shop Operating'
                      : `e.g. Secondary ${newAccType}`
                  }
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Home Branch</label>
                <select
                  value={newAccBranchId || activeBranch?.id || ''}
                  onChange={(e) => setNewAccBranchId(e.target.value)}
                  disabled={lockedBranchCodes.length === 1}
                  className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                >
                  {availableBranches.map((br) => (
                    <option key={br.id} value={br.id}>
                      {br.branchCode || br.docId}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                Open {newAccType} Account
              </button>
            </form>
          )}
        </div>
      )}

      {/* Teller Receipt Confirmation Banner */}
      {lastReceipt && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <p className="font-semibold text-emerald-950">
                {lastReceipt.kind} Receipt:{' '}
                <span className="font-mono">{lastReceipt.txId}</span>
              </p>
              <p className="text-emerald-800">
                {lastReceipt.summary} · Branch {lastReceipt.branch}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(lastReceipt.txId);
              notify(`Copied Receipt ID ${lastReceipt.txId}`, 'info');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100 cursor-pointer"
          >
            <Copy className="w-3 h-3" />
            <span>Copy ID</span>
          </button>
        </div>
      )}

      {/* Multiple Bank Accounts Switcher */}
      {canUseBank && citizenBanks.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">
              {targetCitizenDocId
                ? `Bank Accounts for ${targetCitizenDocId} (${citizenBanks.length})`
                : `Registered Bank Accounts (${citizenBanks.length})`}
            </p>
            {scopedCitizenDocId && (
              <p className="text-[11px] text-slate-500">
                Starred account receives payments sent to your MC username
              </p>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {citizenBanks.map((acc) => {
              const selected = activeBank?.id === acc.id;
              const accType = acc.accountType || 'Savings';
              return (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => setSelectedBankId(acc.id)}
                  className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
                    selected
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-mono text-blue-700 font-semibold">
                        {acc.docId} · {accType}
                      </p>
                      <p className="text-sm font-bold text-slate-900 truncate mt-0.5">
                        {acc.accountLabel || `${accType} Account`}
                      </p>
                    </div>
                    {acc.isDefaultUsernameReceive && (
                      <span
                        title="Default account when paid by Minecraft username"
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 shrink-0"
                      >
                        <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-600" />
                        <span>Username Pay</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-mono font-semibold text-emerald-700 mt-2 tabular-nums">
                    {(acc.emeraldBalance ?? 0).toLocaleString()} EMR
                    <span className="text-slate-400 font-normal">
                      {' '}· {(acc.matVaultIon ?? 0).toLocaleString()} ION
                    </span>
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 mt-1 truncate">
                    {acc.branchCode || 'BR-MC01-MAIN'} · {(acc.upiIds || []).length} UPI ID
                    {(acc.upiIds || []).length === 1 ? '' : 's'}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {!activeBank && canUseBank ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm font-semibold text-slate-900">
            {targetCitizenDocId
              ? `No Civic Bank Account Found for ${targetCitizenDocId}`
              : 'No Civic Bank Account Opened Yet'}
          </p>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            {readOnly
              ? 'Visit a Civic Bank Branch to open a Savings, Current, or Business bank account linked to your CZ ID.'
              : 'Open a Savings, Current, or Business bank account at a Bank Branch counter.'}
          </p>
          {isBankTeller && targetCitizenDocId && (
            <button
              type="button"
              onClick={() => void handleOpenBankAccount()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Open Civic Bank Account (BK)
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Account Balances, In-Branch Teller & UPI */}
          {canUseBank && activeBank && (
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
                  <div className="flex items-start gap-2.5">
                    <Landmark className="w-5 h-5 text-blue-700 mt-0.5" />
                    <div>
                      <p className="text-xs font-mono text-blue-700 font-semibold">
                        {activeBank.docId} · {activeBank.accountType || 'Savings'} Account
                      </p>
                      <h3 className="text-base font-bold text-slate-900">
                        {activeBank.accountLabel || `${activeBank.accountType || 'Savings'} Account`}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Holder:{' '}
                        <span className="font-mono text-slate-800">
                          {holderCitizen ? `${holderCitizen.username} (${activeBank.citizenDocId})` : activeBank.citizenDocId}
                        </span>{' '}
                        · Home Branch:{' '}
                        <span className="font-mono text-slate-700">
                          {activeBank.branchCode || 'BR-MC01-MAIN'}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span className="text-xs font-mono text-emerald-700 font-medium">
                      1 ION = {emrPerIon} EMR
                    </span>
                    {!activeBank.isDefaultUsernameReceive ? (
                      <button
                        type="button"
                        onClick={() => void handleSetDefaultUsernameAccount(activeBank)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                      >
                        <Star className="w-3 h-3" />
                        <span>Receive Username Payments Here</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                        <Star className="w-3 h-3 fill-emerald-600 text-emerald-600" />
                        <span>Default for MC Username Payments</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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

                {/* In-Branch Deposit / Withdraw Counter (Strictly Teller Only) */}
                {isBankTeller ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-900">
                        In-Branch Emerald Counter ({activeBranch?.branchCode || 'Select Branch'})
                      </p>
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
                      <p className="text-xs font-semibold text-slate-900">
                        In-Branch Mat Vault (NET / DIA / GOL / ION)
                      </p>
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
                  <div className="pt-3 border-t border-slate-100 text-xs text-slate-600 bg-slate-50 rounded-lg p-3">
                    <strong>In-Branch Deposits &amp; Withdrawals Only:</strong> To deposit or withdraw Emeralds/Mat currency, visit any official <strong>Civic Bank Branch</strong> counter — each deposit (<span className="font-mono">DP-</span>) and withdrawal (<span className="font-mono">WD-</span>) receives a unique receipt ID. You can send instant <strong>UPI Payments</strong> and manage your <strong>UPI IDs</strong> below.
                  </div>
                )}

                <ProvenanceStamp
                  madeByMark={activeBank.madeByMark}
                  approvedByMark={activeBank.approvedByMark}
                  approvalStatus={activeBank.approvalStatus}
                />
              </div>

              {/* UPI Instant Payment + UPI Handle Manager (Available to Citizens & Bank Tellers!) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Send UPI Payment (by UPI ID or MC Username) */}
                <form
                  onSubmit={(e) => void handleSendUpiPayment(e)}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <Send className="w-4 h-4 text-emerald-700" />
                    <span>Instant UPI Pay (UPI ID or MC Username)</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Pay using any <span className="font-mono">name@provider</span> UPI ID or type a player&apos;s Minecraft username to send straight to their chosen receiving account.
                  </p>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Recipient UPI ID or MC Username
                    </label>
                    <input
                      type="text"
                      required
                      value={upiTargetInput}
                      onChange={(e) => setUpiTargetInput(e.target.value)}
                      placeholder="e.g. maya@emrpay or MayaMiner"
                      autoComplete="off"
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>

                  {resolvedUpiRecipient && (
                    <div
                      className={`text-[11px] rounded-lg px-3 py-2 border ${
                        resolvedUpiRecipient.found
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      {resolvedUpiRecipient.found ? (
                        <div>
                          <strong>Verified Recipient:</strong> {resolvedUpiRecipient.holderName} →{' '}
                          <span className="font-mono">
                            {resolvedUpiRecipient.bank.accountLabel || resolvedUpiRecipient.bank.docId}
                          </span>{' '}
                          ({resolvedUpiRecipient.bank.accountType || 'Savings'})
                        </div>
                      ) : (
                        <div>{resolvedUpiRecipient.reason}</div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Amount (EMR)</label>
                      <input
                        type="number"
                        min={1}
                        required
                        value={upiAmountEmr}
                        onChange={(e) => setUpiAmountEmr(Number(e.target.value))}
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-1">Note / Memo</label>
                      <input
                        type="text"
                        value={upiMemo}
                        onChange={(e) => setUpiMemo(e.target.value)}
                        placeholder="Shop order, rent..."
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={!resolvedUpiRecipient?.found || upiAmountEmr <= 0}
                    className="w-full py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    Send {upiAmountEmr > 0 ? `${upiAmountEmr} EMR` : ''} via UPI
                  </button>
                </form>

                {/* Manage Custom UPI IDs on Selected Account */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <AtSign className="w-4 h-4 text-blue-700" />
                    <span>My UPI IDs for {activeBank.docId}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Claim any custom handle + choose a bank/UPI provider from the list so anyone can pay directly into this{' '}
                    <strong>{activeBank.accountType || 'Savings'}</strong> account.
                  </p>

                  <form onSubmit={(e) => void handleAddUpiId(e)} className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        required
                        value={newUpiName}
                        onChange={(e) => setNewUpiName(e.target.value)}
                        placeholder="anyname"
                        autoComplete="off"
                        className="flex-1 min-w-0 px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                      <select
                        value={newUpiProvider}
                        onChange={(e) => setNewUpiProvider(e.target.value)}
                        className="px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg shrink-0"
                      >
                        {UPI_PROVIDERS.map((p) => (
                          <option key={p.handle} value={p.handle}>
                            {p.handle}
                          </option>
                        ))}
                      </select>
                    </div>
                    {newUpiName.trim() && (
                      <p className="text-[11px] font-mono text-slate-500">
                        Preview:{' '}
                        <strong className="text-blue-700">
                          {formatUpiId(newUpiName, newUpiProvider)}
                        </strong>
                      </p>
                    )}
                    <button
                      type="submit"
                      className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                    >
                      Claim Custom UPI ID
                    </button>
                  </form>

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    {(activeBank.upiIds || []).length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        No UPI IDs registered on this account yet.
                      </p>
                    ) : (
                      (activeBank.upiIds || []).map((u) => (
                        <div
                          key={u}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
                        >
                          <span className="text-slate-900 truncate">{u}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(u);
                                notify(`Copied UPI ID ${u}`, 'info');
                              }}
                              className="text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Copy UPI ID"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveUpiId(u)}
                              className="text-slate-400 hover:text-red-700 cursor-pointer"
                              title="Remove UPI ID"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* In-Branch Currency Exchange (Teller Mode Only) */}
              {isBankTeller && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <ArrowLeftRight className="w-4 h-4 text-blue-700" />
                    <span>In-Branch Mat ↔ Emerald Exchange</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
                    <select
                      value={exchangeDir}
                      onChange={(e) => setExchangeDir(e.target.value as 'MAT_TO_EMR' | 'EMR_TO_MAT')}
                      className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="MAT_TO_EMR">Mat Vault (ION) → Emerald (EMR)</option>
                      <option value="EMR_TO_MAT">Emerald (EMR) → Mat Vault (ION)</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={exchangeAmt}
                      onChange={(e) => setExchangeAmt(Number(e.target.value))}
                      className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      onClick={() => void handleExchange()}
                      className="py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                    >
                      Convert →{' '}
                      {exchangeDir === 'MAT_TO_EMR'
                        ? `${ionToEmr(exchangeAmt, emrPerIon).toLocaleString()} EMR`
                        : formatMat(emrToIon(exchangeAmt, emrPerIon))}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Right Column: Bank Ledger (with DP-/WD-/UP- IDs) & Tax Bills */}
          <div className={`${canUseBank && activeBank ? 'lg:col-span-5' : 'lg:col-span-12'} space-y-5`}>
            {canUseBank && activeBank && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Account Ledger &amp; Receipt IDs ({activeBank.docId})
                </h3>
                {(activeBank.transactions || []).length > 0 && (
                  <FindBar
                    value={bankTxFind}
                    onChange={setBankTxFind}
                    placeholder="Find by DP-/WD-/UP- ID, branch, UPI handle, memo, or date..."
                    matchCount={filteredBankTxs.length}
                    totalCount={(activeBank.transactions || []).length}
                    compact
                  />
                )}
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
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
                        className="text-xs border-b border-slate-100 pb-2.5 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-slate-900">{tx.type}</span>
                            {tx.txId && (
                              <span className="font-mono text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5">
                                {tx.txId}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-600 mt-0.5">{tx.note}</p>
                          {(tx.branchCode || tx.upiId) && (
                            <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                              {tx.branchCode ? `Branch ${tx.branchCode}` : ''}
                              {tx.branchCode && tx.tellerMark ? ` · Teller ${tx.tellerMark}` : ''}
                              {tx.upiId ? `UPI ${tx.upiId}` : ''}
                            </p>
                          )}
                          <p className="text-[11px] font-mono text-slate-400">{tx.timestamp}</p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          {tx.amountEmr !== undefined && (
                            <div className={tx.amountEmr >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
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

            {/* Tax Bills (Hidden for Bank-Only Branch Tellers) */}
            {(!isGovMode || hasTool('taxes')) && (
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
            )}
          </div>
        </div>
      )}
    </div>
  );
}
