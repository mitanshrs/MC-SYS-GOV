import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  CreditCard,
  Landmark,
  Nfc,
  Receipt,
  Send,
  ShieldCheck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BankTransaction, Citizen, FinanceRecord } from '../types/civic';
import {
  formatMat,
  generateBankTxId,
  generateDocId,
  ionToEmr,
} from '../lib/currency';
import { verifySecret } from '../lib/security';
import { getBankAccountLimits, getCardLimits } from '../lib/bankLimits';
import {
  calculateMonthlyCreditCardInterest,
  evaluateTransactionDisputePolicy,
} from '../lib/bankEconomics';
import { FindBar } from './FindBar';
import { PinPromptModal } from './PinPromptModal';
import { QuickPayCustomerPanel } from './QuickPayCustomerPanel';

type PayMode = 'send' | 'quickpay' | 'bills' | 'self';

interface PaymentReceipt {
  txId: string;
  title: string;
  amountLabel: string;
  fromLabel: string;
  toLabel: string;
  methodLabel: string;
  timestamp: string;
  note?: string;
}

interface PendingPinRequest {
  title: string;
  subtitle: string;
  pinLabel: string;
  expectedHash: string;
  onApproved: () => Promise<void>;
}

const QUICK_EMR_AMOUNTS = [10, 25, 50, 100, 500];

export function BankPayView({ citizen }: { citizen: Citizen }) {
  const {
    registry,
    citizens,
    bankAccounts,
    bankCards,
    merchants,
    taxBills,
    upsertDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;

  const myBanks = useMemo(
    () => bankAccounts.filter((b) => b.citizenDocId === citizen.docId),
    [bankAccounts, citizen.docId]
  );

  const myCards = useMemo(
    () => bankCards.filter((c) => c.citizenDocId === citizen.docId),
    [bankCards, citizen.docId]
  );

  const myRupayCreditCards = useMemo(
    () =>
      myCards.filter(
        (c) =>
          c.cardType === 'Credit' &&
          c.cardNetwork === 'RuPay' &&
          c.status === 'Active' &&
          c.upiCreditEnabled !== false
      ),
    [myCards]
  );

  const myCreditCardsWithDue = useMemo(
    () =>
      myCards.filter(
        (c) =>
          c.cardType === 'Credit' &&
          calculateMonthlyCreditCardInterest(c).totalDueEmr > 0
      ),
    [myCards]
  );

  const myUnpaidTaxes = useMemo(
    () =>
      taxBills.filter(
        (t) => t.citizenDocId === citizen.docId && t.status !== 'Paid'
      ),
    [taxBills, citizen.docId]
  );

  const [mode, setMode] = useState<PayMode>('send');
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [pinRequest, setPinRequest] = useState<PendingPinRequest | null>(null);

  // Send Money state
  const defaultSourceKey = myBanks[0] ? `bank:${myBanks[0].id}` : '';
  const [sourceKey, setSourceKey] = useState<string>(defaultSourceKey);
  const [recipientQuery, setRecipientQuery] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendNote, setSendNote] = useState('');

  // Bills state
  const [billPayBankId, setBillPayBankId] = useState<string>(myBanks[0]?.id || '');
  const [cardPayAmounts, setCardPayAmounts] = useState<Record<string, string>>({});
  const [taxPayCurrency, setTaxPayCurrency] = useState<Record<string, 'EMR' | 'MAT'>>({});

  // Self Transfer state
  const [selfFromId, setSelfFromId] = useState<string>(myBanks[0]?.id || '');
  const [selfToId, setSelfToId] = useState<string>(myBanks[1]?.id || '');
  const [selfAmount, setSelfAmount] = useState('');
  const [selfNote, setSelfNote] = useState('');

  // Recent payments search
  const [historySearch, setHistorySearch] = useState('');

  // Ensure selected IDs stay valid if accounts load or change
  const effectiveSourceKey = useMemo(() => {
    if (sourceKey.startsWith('bank:')) {
      const id = sourceKey.slice(5);
      if (myBanks.some((b) => b.id === id)) return sourceKey;
    } else if (sourceKey.startsWith('card:')) {
      const id = sourceKey.slice(5);
      if (myRupayCreditCards.some((c) => c.id === id)) return sourceKey;
    }
    return myBanks[0]
      ? `bank:${myBanks[0].id}`
      : myRupayCreditCards[0]
        ? `card:${myRupayCreditCards[0].id}`
        : '';
  }, [sourceKey, myBanks, myRupayCreditCards]);

  const effectiveBillBank = useMemo(
    () => myBanks.find((b) => b.id === billPayBankId) || myBanks[0] || null,
    [myBanks, billPayBankId]
  );

  const effectiveSelfFrom = useMemo(
    () => myBanks.find((b) => b.id === selfFromId) || myBanks[0] || null,
    [myBanks, selfFromId]
  );

  const effectiveSelfTo = useMemo(() => {
    const others = myBanks.filter((b) => b.id !== effectiveSelfFrom?.id);
    return others.find((b) => b.id === selfToId) || others[0] || null;
  }, [myBanks, effectiveSelfFrom, selfToId]);

  const selectedSourceBank = useMemo(() => {
    if (!effectiveSourceKey.startsWith('bank:')) return null;
    return myBanks.find((b) => b.id === effectiveSourceKey.slice(5)) || null;
  }, [effectiveSourceKey, myBanks]);

  const selectedSourceCard = useMemo(() => {
    if (!effectiveSourceKey.startsWith('card:')) return null;
    return (
      myRupayCreditCards.find((c) => c.id === effectiveSourceKey.slice(5)) || null
    );
  }, [effectiveSourceKey, myRupayCreditCards]);

  // Recipient lookup (by UPI ID, Merchant ID, MC username, or CZ ID)
  const resolvedRecipient = useMemo(() => {
    const raw = recipientQuery.trim().toLowerCase();
    if (!raw) return null;

    let targetBank: FinanceRecord | undefined;
    let directMerchant: FinanceRecord | undefined;
    let matchedVia = '';

    if (raw.includes('@')) {
      targetBank = bankAccounts.find((b) =>
        (b.upiIds || []).some((u) => u.toLowerCase() === raw)
      );
      directMerchant = merchants.find(
        (m) => (m.businessUpiId || '').toLowerCase() === raw
      );
      if (!targetBank && directMerchant) {
        targetBank = bankAccounts.find(
          (b) =>
            b.id === directMerchant!.bankAccountId ||
            b.docId === directMerchant!.bankDocId
        );
      }
      if (targetBank) matchedVia = `UPI ID ${raw}`;
    } else {
      directMerchant = merchants.find((m) => m.docId.toLowerCase() === raw);
      if (directMerchant) {
        targetBank = bankAccounts.find(
          (b) =>
            b.id === directMerchant!.bankAccountId ||
            b.docId === directMerchant!.bankDocId
        );
        if (targetBank) matchedVia = `Merchant ${directMerchant.docId}`;
      }
      if (!targetBank) {
        const directBank = bankAccounts.find((b) => b.docId.toLowerCase() === raw);
        if (directBank) {
          targetBank = directBank;
          matchedVia = `Account ${directBank.docId}`;
        }
      }
      if (!targetBank) {
        const targetCz = citizens.find(
          (c) =>
            c.username.toLowerCase() === raw ||
            c.docId.toLowerCase() === raw
        );
        if (targetCz) {
          const targetBanks = bankAccounts.filter(
            (b) => b.citizenDocId === targetCz.docId
          );
          targetBank =
            targetBanks.find((b) => b.isDefaultUsernameReceive) || targetBanks[0];
          if (targetBank) {
            matchedVia = `Username @${targetCz.username}`;
          }
        }
      }
    }

    if (!targetBank) return null;
    const owner = citizens.find((c) => c.docId === targetBank?.citizenDocId);
    const linkedMerchant =
      directMerchant ||
      merchants.find(
        (m) =>
          m.bankAccountId === targetBank!.id ||
          m.bankDocId === targetBank!.docId ||
          (targetBank!.upiIds || []).some(
            (u) => u.toLowerCase() === (m.businessUpiId || '').toLowerCase()
          ) ||
          (targetBank!.accountType === 'Business' &&
            m.citizenDocId === targetBank!.citizenDocId)
      );
    const isBusiness =
      targetBank.accountType === 'Business' || Boolean(linkedMerchant);
    const businessName =
      linkedMerchant?.businessName ||
      (targetBank.accountType === 'Business'
        ? targetBank.accountLabel || 'Business Account'
        : undefined);
    return {
      bank: targetBank,
      owner,
      merchant: linkedMerchant,
      isBusiness,
      businessName,
      matchedVia,
    };
  }, [recipientQuery, bankAccounts, citizens, merchants]);

  // Aggregate payment transactions across citizen's accounts
  const paymentHistory = useMemo(() => {
    const paymentTypes = new Set<BankTransaction['type']>([
      'UPIPayment',
      'CreditCardUPI',
      'CreditCardBill',
      'CreditCardSpend',
      'MerchantSale',
      'QuickPay',
      'TaxPayment',
      'Transfer',
      'Refund',
      'InterestPayout',
      'CreditInterest',
    ]);
    const list: (BankTransaction & {
      accountDocId: string;
      accountLabel: string;
    })[] = [];

    for (const bank of myBanks) {
      for (const tx of bank.transactions || []) {
        if (paymentTypes.has(tx.type)) {
          list.push({
            ...tx,
            accountDocId: bank.docId,
            accountLabel: bank.accountLabel || bank.accountType || 'Savings',
          });
        }
      }
    }

    list.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
    return list;
  }, [myBanks]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return paymentHistory.slice(0, 20);
    return paymentHistory
      .filter((tx) =>
        [
          tx.txId || '',
          tx.type,
          tx.counterparty || '',
          tx.upiId || '',
          tx.note || '',
          tx.accountDocId,
          String(tx.amountEmr ?? ''),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 30);
  }, [paymentHistory, historySearch]);

  // Recent payees derived from past outgoing UPI / RuPay Credit UPI payments
  const recentPayees = useMemo(() => {
    const seen = new Set<string>();
    const results: { label: string; handle: string; sub: string }[] = [];

    for (const tx of paymentHistory) {
      if (
        (tx.type === 'UPIPayment' || tx.type === 'CreditCardUPI') &&
        (tx.amountEmr ?? 0) < 0
      ) {
        const handle = (tx.upiId || tx.counterparty || '').trim();
        if (!handle || handle.toLowerCase() === citizen.username.toLowerCase()) {
          continue;
        }
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          label: tx.counterparty || handle,
          handle,
          sub: tx.upiId && tx.counterparty && tx.upiId !== tx.counterparty ? tx.upiId : tx.type === 'CreditCardUPI' ? 'RuPay UPI' : 'UPI',
        });
        if (results.length >= 6) break;
      }
    }

    // Supplement with registered merchants & other citizens with bank accounts
    for (const m of merchants) {
      if (results.length >= 6) break;
      const handle = m.businessUpiId || m.docId;
      if (!handle) continue;
      const key = handle.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        label: `${m.businessName || m.docId} (Business)`,
        handle,
        sub: m.businessCategory || 'Merchant',
      });
    }

    if (results.length < 4) {
      for (const other of citizens) {
        if (other.docId === citizen.docId) continue;
        const otherBank = bankAccounts.find((b) => b.citizenDocId === other.docId);
        if (!otherBank) continue;
        const handle = otherBank.upiIds?.[0] || other.username;
        const key = handle.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          label: other.username,
          handle,
          sub: otherBank.upiIds?.[0] ? otherBank.upiIds[0] : other.docId,
        });
        if (results.length >= 6) break;
      }
    }

    return results;
  }, [paymentHistory, citizens, bankAccounts, merchants, citizen.docId, citizen.username]);

  const totalEmr = myBanks.reduce((sum, b) => sum + (b.emeraldBalance ?? 0), 0);
  const totalCreditDue = myCreditCardsWithDue.reduce(
    (sum, c) => sum + calculateMonthlyCreditCardInterest(c).totalDueEmr,
    0
  );
  const totalUnpaidTaxEmr = myUnpaidTaxes.reduce(
    (sum, t) => sum + ionToEmr(t.amountIon ?? 0, emrPerIon),
    0
  );
  const totalBillsCount = myCreditCardsWithDue.length + myUnpaidTaxes.length;

  const maybeEmitBigPaymentAlert = async (
    targetBank: FinanceRecord,
    amountEmr: number,
    title: string,
    message: string
  ) => {
    const threshold = targetBank.bigPaymentAlertEmr ?? 500;
    if (threshold <= 0 || amountEmr < threshold) return;
    const alrDocId = generateDocId('ALR', targetBank.branchCode || 'BNK');
    await upsertDoc('finance', `alr_${alrDocId.toLowerCase()}`, {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (targetBank.citizenDocId || citizen.docId).slice(0, 40),
      bankAccountId: targetBank.id.slice(0, 128),
      bankDocId: targetBank.docId.slice(0, 40),
      branchCode: (targetBank.branchCode || 'BR-MAIN').slice(0, 32),
      alertType: 'BigPayment',
      severity: 'high',
      title: title.slice(0, 120),
      message: message.slice(0, 320),
      amountEmr,
      read: false,
      status: 'Active',
      madeByMark: `CZ:${citizen.username}`.slice(0, 80),
    });
  };

  const requestAuthOrRun = (
    expectedHash: string | undefined,
    title: string,
    subtitle: string,
    pinLabel: string,
    action: () => Promise<void>
  ) => {
    if (expectedHash) {
      setPinRequest({
        title,
        subtitle,
        pinLabel,
        expectedHash,
        onApproved: action,
      });
    } else {
      void action();
    }
  };

  const handleCopy = (value: string, label: string) => {
    navigator.clipboard?.writeText(value);
    notify(`${label} copied: ${value}`, 'success');
  };

  // ---------------------------------------------------------------------------
  // 1. Send Money (Bank UPI or RuPay Credit UPI)
  // ---------------------------------------------------------------------------
  const handleSendSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    const amt = Number(sendAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR amount greater than 0.', 'error');
      return;
    }

    if (!resolvedRecipient) {
      notify('Enter a valid recipient UPI ID, Minecraft username, or CZ ID.', 'error');
      return;
    }

    const receiverBank = resolvedRecipient.bank;
    const receiverOwner = resolvedRecipient.owner;
    const receiverMerchant = resolvedRecipient.merchant;
    const receiverBusinessName = resolvedRecipient.businessName;
    const receiverLabel = receiverBusinessName
      ? `${receiverBusinessName} (Business)`
      : receiverOwner?.username || receiverBank.citizenDocId || 'Recipient';
    const recipientInput = recipientQuery.trim();
    const memoClean = sendNote.trim().slice(0, 100);

    if (selectedSourceBank) {
      if (selectedSourceBank.id === receiverBank.id) {
        notify('Cannot send to the same bank account. Use Self Transfer instead.', 'error');
        return;
      }
      const bankLimits = getBankAccountLimits(selectedSourceBank);
      if (amt > bankLimits.upiPayLimitEmr) {
        notify(
          `Exceeds your account UPI Pay Limit (${bankLimits.upiPayLimitEmr.toLocaleString()} EMR). Adjust it in Accounts → Limits & Alerts.`,
          'error'
        );
        return;
      }
      if ((selectedSourceBank.emeraldBalance ?? 0) < amt) {
        notify(
          `Insufficient balance (${(selectedSourceBank.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
          'error'
        );
        return;
      }

      const executeBankUpi = async () => {
        setBusy(true);
        try {
          const txId = generateBankTxId('UP', selectedSourceBank.branchCode || 'UPI');
          const timestamp = new Date().toISOString();
          const senderHandle = selectedSourceBank.upiIds?.[0] || citizen.username;

          const outTx: BankTransaction = {
            id: `tx_${Date.now()}_out`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountEmr: -amt,
            counterparty: receiverLabel,
            upiId: recipientInput,
            branchCode: selectedSourceBank.branchCode,
            merchantId: receiverMerchant?.id,
            merchantDocId: receiverMerchant?.docId,
            merchantName: receiverBusinessName,
            paymentMethod: 'UPI',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            note:
              memoClean ||
              `UPI payment to ${receiverBusinessName ? `${receiverBusinessName} (${recipientInput})` : recipientInput}`,
          };

          const inTx: BankTransaction = {
            id: `tx_${Date.now()}_in`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountEmr: amt,
            counterparty: citizen.username,
            upiId: senderHandle,
            branchCode: receiverBank.branchCode,
            merchantId: receiverMerchant?.id,
            merchantDocId: receiverMerchant?.docId,
            merchantName: receiverBusinessName,
            paymentMethod: 'UPI',
            cardTaxEmr: 0,
            cardTaxPaidBy: 'Free',
            note: memoClean || `UPI received from ${senderHandle}`,
          };

          await upsertDoc('finance', selectedSourceBank.id, {
            emeraldBalance: Number(((selectedSourceBank.emeraldBalance ?? 0) - amt).toFixed(2)),
            transactions: [outTx, ...(selectedSourceBank.transactions || [])].slice(0, 100),
          });

          await upsertDoc('finance', receiverBank.id, {
            emeraldBalance: Number(((receiverBank.emeraldBalance ?? 0) + amt).toFixed(2)),
            transactions: [inTx, ...(receiverBank.transactions || [])].slice(0, 100),
          });

          await maybeEmitBigPaymentAlert(
            selectedSourceBank,
            amt,
            `Big UPI Payment Sent (${amt.toLocaleString()} EMR)`,
            `${amt.toLocaleString()} EMR sent via UPI to ${recipientInput} (${receiverLabel}). Receipt ${txId}.`
          );
          if (receiverBank.citizenDocId !== selectedSourceBank.citizenDocId) {
            await maybeEmitBigPaymentAlert(
              receiverBank,
              amt,
              `Big UPI Payment Received (${amt.toLocaleString()} EMR)`,
              `${amt.toLocaleString()} EMR received via UPI from ${citizen.username}. Receipt ${txId}.`
            );
          }

          setReceipt({
            txId,
            title: 'Payment Sent',
            amountLabel: `${amt.toLocaleString()} EMR`,
            fromLabel: `${selectedSourceBank.docId} · ${selectedSourceBank.accountLabel || selectedSourceBank.accountType || 'Savings'}`,
            toLabel: `${receiverLabel} (${recipientInput})`,
            methodLabel: 'Instant UPI',
            timestamp,
            note: memoClean || undefined,
          });
          setSendAmount('');
          setSendNote('');
          notify(`Paid ${amt.toLocaleString()} EMR to ${receiverLabel} (${txId})`, 'success');
        } catch (err) {
          notify(
            err instanceof Error ? err.message : 'Payment failed. Please retry.',
            'error'
          );
        } finally {
          setBusy(false);
        }
      };

      const pinHash = selectedSourceBank.upiPinSet ? selectedSourceBank.upiPinHash : undefined;
      requestAuthOrRun(
        pinHash,
        'Authorize UPI Payment',
        `Sending ${amt.toLocaleString()} EMR to ${receiverLabel} (${recipientInput}) from ${selectedSourceBank.docId}.`,
        'UPI PIN',
        executeBankUpi
      );
      return;
    }

    if (selectedSourceCard) {
      const cardLimits = getCardLimits(selectedSourceCard);
      if (amt > cardLimits.upiPayLimitEmr) {
        notify(
          `Exceeds RuPay Credit UPI Pay Limit (${cardLimits.upiPayLimitEmr.toLocaleString()} EMR). Adjust it in Card Limits.`,
          'error'
        );
        return;
      }
      if (amt > cardLimits.transactionLimitEmr) {
        notify(
          `Exceeds card Transaction Limit (${cardLimits.transactionLimitEmr.toLocaleString()} EMR).`,
          'error'
        );
        return;
      }
      const avail = Math.max(
        0,
        cardLimits.bankSpendingLimitEmr - (selectedSourceCard.creditUsedEmr ?? 0)
      );
      if (amt > avail) {
        notify(
          `Exceeds available RuPay credit limit (${avail.toLocaleString()} EMR remaining).`,
          'error'
        );
        return;
      }

      const linkedBank =
        myBanks.find((b) => b.id === selectedSourceCard.bankAccountId) || myBanks[0];

      const executeRupayUpi = async () => {
        setBusy(true);
        try {
          const txId = generateBankTxId('UP', 'RUPAY');
          const timestamp = new Date().toISOString();

          await upsertDoc('finance', selectedSourceCard.id, {
            creditUsedEmr: Number(((selectedSourceCard.creditUsedEmr ?? 0) + amt).toFixed(2)),
          });

          if (linkedBank) {
            const cardTx: BankTransaction = {
              id: `tx_${Date.now()}_rc`,
              txId,
              timestamp,
              type: 'CreditCardUPI',
              amountEmr: -amt,
              counterparty: receiverLabel,
              upiId: recipientInput,
              branchCode: linkedBank.branchCode,
              cardId: selectedSourceCard.id,
              cardLast4: selectedSourceCard.cardLast4,
              cardNetwork: selectedSourceCard.cardNetwork,
              merchantId: receiverMerchant?.id,
              merchantDocId: receiverMerchant?.docId,
              merchantName: receiverBusinessName,
              paymentMethod: 'CreditSpend',
              cardTaxEmr: 0,
              cardTaxPaidBy: 'Free',
              note:
                memoClean ||
                `RuPay Credit •••• ${selectedSourceCard.cardLast4} Pay Later to ${receiverBusinessName ? `${receiverBusinessName} (${recipientInput})` : recipientInput}`,
            };
            await upsertDoc('finance', linkedBank.id, {
              transactions: [cardTx, ...(linkedBank.transactions || [])].slice(0, 100),
            });
          }

          const inTx: BankTransaction = {
            id: `tx_${Date.now()}_in`,
            txId,
            timestamp,
            type: 'UPIPayment',
            amountEmr: amt,
            counterparty: citizen.username,
            upiId: `RuPay •••• ${selectedSourceCard.cardLast4}`,
            branchCode: receiverBank.branchCode,
            note: memoClean || `UPI received from ${citizen.username} (RuPay Credit)`,
          };

          await upsertDoc('finance', receiverBank.id, {
            emeraldBalance: Number(((receiverBank.emeraldBalance ?? 0) + amt).toFixed(2)),
            transactions: [inTx, ...(receiverBank.transactions || [])].slice(0, 100),
          });

          if (linkedBank) {
            await maybeEmitBigPaymentAlert(
              linkedBank,
              amt,
              `Big RuPay Credit UPI Payment (${amt.toLocaleString()} EMR)`,
              `${amt.toLocaleString()} EMR paid via RuPay Credit •••• ${selectedSourceCard.cardLast4} to ${recipientInput}. Receipt ${txId}.`
            );
          }

          setReceipt({
            txId,
            title: 'RuPay Credit Payment Sent',
            amountLabel: `${amt.toLocaleString()} EMR`,
            fromLabel: `RuPay Credit •••• ${selectedSourceCard.cardLast4} (Pay Later)`,
            toLabel: `${receiverLabel} (${recipientInput})`,
            methodLabel: 'RuPay Credit UPI',
            timestamp,
            note: memoClean || undefined,
          });
          setSendAmount('');
          setSendNote('');
          notify(`Paid ${amt.toLocaleString()} EMR via RuPay Credit (${txId})`, 'success');
        } catch (err) {
          notify(
            err instanceof Error ? err.message : 'RuPay Credit payment failed.',
            'error'
          );
        } finally {
          setBusy(false);
        }
      };

      const expectedHash =
        selectedSourceCard.cardPinSet && selectedSourceCard.cardPinHash
          ? selectedSourceCard.cardPinHash
          : linkedBank?.upiPinSet && linkedBank?.upiPinHash
            ? linkedBank.upiPinHash
            : undefined;
      const pinLabel =
        selectedSourceCard.cardPinSet && selectedSourceCard.cardPinHash
          ? 'RuPay Card PIN'
          : 'UPI PIN';

      requestAuthOrRun(
        expectedHash,
        'Authorize RuPay Credit UPI',
        `Paying ${amt.toLocaleString()} EMR to ${receiverLabel} on RuPay Credit •••• ${selectedSourceCard.cardLast4} (Pay Later).`,
        pinLabel,
        executeRupayUpi
      );
    }
  };

  // ---------------------------------------------------------------------------
  // 2. Pay Credit Card Bill
  // ---------------------------------------------------------------------------
  const handlePayCardBill = (card: FinanceRecord) => {
    if (busy) return;
    if (!effectiveBillBank) {
      notify('Open a bank account before paying a credit card bill.', 'error');
      return;
    }

    const interestInfo = calculateMonthlyCreditCardInterest(card);
    const due = interestInfo.totalDueEmr;
    const rawInput = cardPayAmounts[card.id];
    const amt = rawInput !== undefined && rawInput.trim() !== '' ? Number(rawInput) : due;

    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid repayment amount.', 'error');
      return;
    }
    if (amt > due) {
      notify(`Amount exceeds current card due (${due.toLocaleString()} EMR).`, 'error');
      return;
    }
    if ((effectiveBillBank.emeraldBalance ?? 0) < amt) {
      notify(
        `Insufficient EMR in ${effectiveBillBank.docId} (${(effectiveBillBank.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
        'error'
      );
      return;
    }

    const executeCardBill = async () => {
      setBusy(true);
      try {
        const txId = generateBankTxId('CC', card.cardNetwork || 'CARD');
        const timestamp = new Date().toISOString();
        const accruedBefore = interestInfo.accruedInterestEmr;
        const principalBefore = card.creditUsedEmr ?? 0;
        const interestPaid = Math.min(accruedBefore, amt);
        const principalPaid = Math.max(0, amt - interestPaid);

        const billTx: BankTransaction = {
          id: `tx_${Date.now()}_ccb`,
          txId,
          timestamp,
          type: 'CreditCardBill',
          amountEmr: -amt,
          counterparty: `${card.cardNetwork} •••• ${card.cardLast4}`,
          branchCode: effectiveBillBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          note: `Credit card bill settlement (${card.docId}${
            interestPaid > 0
              ? ` · auto-includes ${interestPaid.toLocaleString()} EMR (${interestInfo.ratePct}%) interest`
              : ''
          })`,
        };

        await upsertDoc('finance', effectiveBillBank.id, {
          emeraldBalance: Number(((effectiveBillBank.emeraldBalance ?? 0) - amt).toFixed(2)),
          transactions: [billTx, ...(effectiveBillBank.transactions || [])].slice(0, 100),
        });

        await upsertDoc('finance', card.id, {
          creditInterestAccruedEmr: Number(Math.max(0, accruedBefore - interestPaid).toFixed(2)),
          creditUsedEmr: Number(Math.max(0, principalBefore - principalPaid).toFixed(2)),
        });

        await maybeEmitBigPaymentAlert(
          effectiveBillBank,
          amt,
          `Credit Card Bill Paid (${amt.toLocaleString()} EMR)`,
          `${amt.toLocaleString()} EMR paid toward ${card.cardNetwork} Credit •••• ${card.cardLast4}. Receipt ${txId}.`
        );

        setCardPayAmounts((prev) => ({ ...prev, [card.id]: '' }));
        setReceipt({
          txId,
          title: 'Card Bill Settled',
          amountLabel: `${amt.toLocaleString()} EMR`,
          fromLabel: `${effectiveBillBank.docId} · ${effectiveBillBank.accountLabel || effectiveBillBank.accountType || 'Savings'}`,
          toLabel: `${card.cardNetwork} Credit •••• ${card.cardLast4}`,
          methodLabel: 'Card Bill Payment',
          timestamp,
        });
        notify(`Paid ${amt.toLocaleString()} EMR toward ${card.cardNetwork} •••• ${card.cardLast4}`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Card bill payment failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    const pinHash = effectiveBillBank.upiPinSet ? effectiveBillBank.upiPinHash : undefined;
    requestAuthOrRun(
      pinHash,
      'Authorize Card Bill Payment',
      `Paying ${amt.toLocaleString()} EMR from ${effectiveBillBank.docId} to ${card.cardNetwork} Credit •••• ${card.cardLast4}.`,
      'UPI PIN',
      executeCardBill
    );
  };

  // ---------------------------------------------------------------------------
  // 3. Pay Government Tax Bill
  // ---------------------------------------------------------------------------
  const handlePayTax = (tax: FinanceRecord) => {
    if (busy) return;
    if (!effectiveBillBank) {
      notify('Open a bank account before paying tax bills.', 'error');
      return;
    }

    const currency = taxPayCurrency[tax.id] || 'EMR';
    const amountIon = tax.amountIon ?? 0;
    const amountEmr = ionToEmr(amountIon, emrPerIon);

    if (currency === 'EMR' && (effectiveBillBank.emeraldBalance ?? 0) < amountEmr) {
      notify(
        `Insufficient EMR in ${effectiveBillBank.docId} (need ${amountEmr.toLocaleString()} EMR).`,
        'error'
      );
      return;
    }
    if (currency === 'MAT' && (effectiveBillBank.matVaultIon ?? 0) < amountIon) {
      notify(
        `Insufficient MAT vault balance in ${effectiveBillBank.docId} (need ${formatMat(amountIon)}).`,
        'error'
      );
      return;
    }

    const executeTaxPay = async () => {
      setBusy(true);
      try {
        const txId = generateBankTxId('UP', 'TAX');
        const timestamp = new Date().toISOString();
        const taxTx: BankTransaction = {
          id: `tx_${Date.now()}_tax`,
          txId,
          timestamp,
          type: 'TaxPayment',
          amountEmr: currency === 'EMR' ? -amountEmr : undefined,
          amountIon: currency === 'MAT' ? -amountIon : undefined,
          counterparty: `Federal Treasury (${tax.category || 'Civic'} Tax)`,
          branchCode: effectiveBillBank.branchCode,
          note: `Tax bill ${tax.docId} settled in ${currency}`,
        };

        await upsertDoc('finance', effectiveBillBank.id, {
          emeraldBalance:
            currency === 'EMR'
              ? Number(((effectiveBillBank.emeraldBalance ?? 0) - amountEmr).toFixed(2))
              : effectiveBillBank.emeraldBalance ?? 0,
          matVaultIon:
            currency === 'MAT'
              ? Math.max(0, (effectiveBillBank.matVaultIon ?? 0) - amountIon)
              : effectiveBillBank.matVaultIon ?? 0,
          transactions: [taxTx, ...(effectiveBillBank.transactions || [])].slice(0, 100),
        });

        await upsertDoc('finance', tax.id, {
          status: 'Paid',
          paidCurrency: currency,
        });

        if (currency === 'EMR') {
          await maybeEmitBigPaymentAlert(
            effectiveBillBank,
            amountEmr,
            `Big Tax Payment (${amountEmr.toLocaleString()} EMR)`,
            `Tax bill ${tax.docId} settled for ${amountEmr.toLocaleString()} EMR. Receipt ${txId}.`
          );
        }

        setReceipt({
          txId,
          title: 'Tax Bill Paid',
          amountLabel:
            currency === 'EMR'
              ? `${amountEmr.toLocaleString()} EMR`
              : formatMat(amountIon),
          fromLabel: `${effectiveBillBank.docId} · ${effectiveBillBank.accountLabel || effectiveBillBank.accountType || 'Savings'}`,
          toLabel: `Federal Treasury · ${tax.docId}`,
          methodLabel: `${tax.category || 'Civic'} Tax (${currency})`,
          timestamp,
        });
        notify(`Tax bill ${tax.docId} paid (${txId})`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Tax payment failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    const pinHash = effectiveBillBank.upiPinSet ? effectiveBillBank.upiPinHash : undefined;
    requestAuthOrRun(
      pinHash,
      'Authorize Tax Payment',
      `Settling ${tax.docId} for ${currency === 'EMR' ? `${amountEmr.toLocaleString()} EMR` : formatMat(amountIon)} from ${effectiveBillBank.docId}.`,
      'UPI PIN',
      executeTaxPay
    );
  };

  // ---------------------------------------------------------------------------
  // 4. Self Transfer Between Own Accounts
  // ---------------------------------------------------------------------------
  const handleSelfTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!effectiveSelfFrom || !effectiveSelfTo) {
      notify('You need at least two bank accounts for a self-transfer.', 'error');
      return;
    }
    if (effectiveSelfFrom.id === effectiveSelfTo.id) {
      notify('Choose two different accounts for self-transfer.', 'error');
      return;
    }

    const amt = Number(selfAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('Enter a valid EMR amount greater than 0.', 'error');
      return;
    }
    if ((effectiveSelfFrom.emeraldBalance ?? 0) < amt) {
      notify(
        `Insufficient EMR in ${effectiveSelfFrom.docId} (${(effectiveSelfFrom.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
        'error'
      );
      return;
    }

    const memoClean = selfNote.trim().slice(0, 100);

    const executeSelfTransfer = async () => {
      setBusy(true);
      try {
        const txId = generateBankTxId('UP', 'SELF');
        const timestamp = new Date().toISOString();

        const outTx: BankTransaction = {
          id: `tx_${Date.now()}_sout`,
          txId,
          timestamp,
          type: 'Transfer',
          amountEmr: -amt,
          counterparty: `${effectiveSelfTo.docId} (${effectiveSelfTo.accountLabel || effectiveSelfTo.accountType || 'Account'})`,
          branchCode: effectiveSelfFrom.branchCode,
          note: memoClean || `Self-transfer to ${effectiveSelfTo.docId}`,
        };

        const inTx: BankTransaction = {
          id: `tx_${Date.now()}_sin`,
          txId,
          timestamp,
          type: 'Transfer',
          amountEmr: amt,
          counterparty: `${effectiveSelfFrom.docId} (${effectiveSelfFrom.accountLabel || effectiveSelfFrom.accountType || 'Account'})`,
          branchCode: effectiveSelfTo.branchCode,
          note: memoClean || `Self-transfer from ${effectiveSelfFrom.docId}`,
        };

        await upsertDoc('finance', effectiveSelfFrom.id, {
          emeraldBalance: Number(((effectiveSelfFrom.emeraldBalance ?? 0) - amt).toFixed(2)),
          transactions: [outTx, ...(effectiveSelfFrom.transactions || [])].slice(0, 100),
        });

        await upsertDoc('finance', effectiveSelfTo.id, {
          emeraldBalance: Number(((effectiveSelfTo.emeraldBalance ?? 0) + amt).toFixed(2)),
          transactions: [inTx, ...(effectiveSelfTo.transactions || [])].slice(0, 100),
        });

        setReceipt({
          txId,
          title: 'Self Transfer Complete',
          amountLabel: `${amt.toLocaleString()} EMR`,
          fromLabel: `${effectiveSelfFrom.docId} · ${effectiveSelfFrom.accountLabel || effectiveSelfFrom.accountType || 'Savings'}`,
          toLabel: `${effectiveSelfTo.docId} · ${effectiveSelfTo.accountLabel || effectiveSelfTo.accountType || 'Account'}`,
          methodLabel: 'Internal Account Transfer',
          timestamp,
          note: memoClean || undefined,
        });
        setSelfAmount('');
        setSelfNote('');
        notify(`Transferred ${amt.toLocaleString()} EMR to ${effectiveSelfTo.docId} (${txId})`, 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Self transfer failed.',
          'error'
        );
      } finally {
        setBusy(false);
      }
    };

    const pinHash = effectiveSelfFrom.upiPinSet ? effectiveSelfFrom.upiPinHash : undefined;
    requestAuthOrRun(
      pinHash,
      'Authorize Self Transfer',
      `Moving ${amt.toLocaleString()} EMR from ${effectiveSelfFrom.docId} to ${effectiveSelfTo.docId}.`,
      'UPI PIN',
      executeSelfTransfer
    );
  };

  if (myBanks.length === 0 && myRupayCreditCards.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
          <Wallet className="w-6 h-6" />
        </div>
        <h2 className="text-base font-bold text-slate-900">No Active Payment Account Yet</h2>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          Visit a Civic Bank branch or open an account under the Accounts tab to send UPI payments, settle credit card bills, and pay government taxes.
        </p>
      </div>
    );
  }

  const parsedSendAmount = Number(sendAmount) || 0;
  const sourceAvailableEmr = selectedSourceBank
    ? selectedSourceBank.emeraldBalance ?? 0
    : selectedSourceCard
      ? Math.max(
          0,
          (selectedSourceCard.creditLimitEmr ?? 0) -
            (selectedSourceCard.creditUsedEmr ?? 0)
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            Pay &amp; Transfer
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Instant UPI, RuPay Credit Pay Later, credit card dues, and tax bills
          </p>
        </div>

        {/* Clean Segmented Mode Tabs */}
        <div className="inline-grid grid-cols-4 bg-white border border-slate-200 rounded-xl p-1 gap-1 self-start sm:self-auto w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setMode('send')}
            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
              mode === 'send'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('quickpay')}
            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
              mode === 'quickpay'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Nfc className="w-3.5 h-3.5" />
            <span>Quick Pay</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('bills')}
            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
              mode === 'bills'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Bills{totalBillsCount > 0 ? ` (${totalBillsCount})` : ''}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('self')}
            className={`min-h-[40px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
              mode === 'self'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>Self</span>
          </button>
        </div>
      </div>

      {/* Payment Confirmation Receipt */}
      {receipt && (
        <div className="bg-emerald-50/90 border border-emerald-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <p className="text-sm font-bold text-emerald-950">{receipt.title}</p>
                <span className="text-xs font-mono font-semibold text-emerald-800">
                  {receipt.txId}
                </span>
              </div>
              <p className="text-base font-bold font-mono tabular-nums text-emerald-900">
                {receipt.amountLabel}
              </p>
              <p className="text-xs text-emerald-900/80">
                {receipt.fromLabel} → {receipt.toLabel} · {receipt.methodLabel}
              </p>
              {receipt.note && (
                <p className="text-xs text-emerald-800/80">Note: {receipt.note}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCopy(receipt.txId, 'Receipt ID')}
              className="min-h-[40px] px-3.5 py-2 text-xs font-semibold text-emerald-900 bg-white border border-emerald-200 hover:bg-emerald-100/60 rounded-xl flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy ID</span>
            </button>
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="min-h-[40px] px-3.5 py-2 text-xs font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main 12-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Focal Payment Workspace (7 cols on desktop) */}
        <div className="lg:col-span-7 space-y-5">
          {mode === 'send' && (
            <form
              onSubmit={handleSendSubmit}
              className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-2xs"
            >
              {/* Funding Source */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Pay From
                </label>
                <select
                  value={effectiveSourceKey}
                  onChange={(e) => setSourceKey(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                >
                  {myBanks.length > 0 && (
                    <optgroup label="Bank Accounts (Instant UPI)">
                      {myBanks.map((b) => (
                        <option key={b.id} value={`bank:${b.id}`}>
                          {b.docId} · {b.accountLabel || b.accountType || 'Savings'} —{' '}
                          {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {myRupayCreditCards.length > 0 && (
                    <optgroup label="RuPay Credit Cards (Pay Later via UPI)">
                      {myRupayCreditCards.map((c) => {
                        const avail = Math.max(
                          0,
                          (c.creditLimitEmr ?? 0) - (c.creditUsedEmr ?? 0)
                        );
                        return (
                          <option key={c.id} value={`card:${c.id}`}>
                            RuPay Credit •••• {c.cardLast4} — {avail.toLocaleString()} EMR
                            credit available
                          </option>
                        );
                      })}
                    </optgroup>
                  )}
                </select>
                <p className="text-xs text-slate-500 font-mono tabular-nums">
                  {selectedSourceBank
                    ? `Available: ${(selectedSourceBank.emeraldBalance ?? 0).toLocaleString()} EMR · UPI Pay Limit: ${getBankAccountLimits(selectedSourceBank).upiPayLimitEmr.toLocaleString()} EMR · ${selectedSourceBank.branchName || selectedSourceBank.branchCode || 'Main Branch'}`
                    : selectedSourceCard
                      ? `Available RuPay credit: ${sourceAvailableEmr.toLocaleString()} EMR of ${getCardLimits(selectedSourceCard).bankSpendingLimitEmr.toLocaleString()} EMR · UPI Pay Limit: ${getCardLimits(selectedSourceCard).upiPayLimitEmr.toLocaleString()} EMR`
                      : 'Select an account'}
                </p>
              </div>

              {/* Recipient */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Pay To (UPI ID, Minecraft Username, or CZ ID)
                </label>
                <input
                  type="text"
                  required
                  value={recipientQuery}
                  onChange={(e) => setRecipientQuery(e.target.value)}
                  placeholder="e.g. alex@civicpay, SteveMC, or CZ-0001"
                  autoComplete="off"
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />

                {/* Live Recipient Verification */}
                {recipientQuery.trim().length >= 2 && (
                  <div
                    className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center gap-2 border ${
                      resolvedRecipient
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                        : 'bg-amber-50/70 border-amber-200 text-amber-900'
                    }`}
                  >
                    <UserCheck
                      className={`w-4 h-4 shrink-0 ${
                        resolvedRecipient ? 'text-emerald-700' : 'text-amber-600'
                      }`}
                    />
                    {resolvedRecipient ? (
                      <span className="truncate">
                        {resolvedRecipient.isBusiness && resolvedRecipient.businessName ? (
                          <>
                            Verified Business:{' '}
                            <strong className="text-emerald-900">
                              {resolvedRecipient.businessName}
                            </strong>{' '}
                            · Owner:{' '}
                            {resolvedRecipient.owner?.username ||
                              resolvedRecipient.bank.citizenDocId}{' '}
                            · {resolvedRecipient.bank.docId} (Business) ·{' '}
                            {resolvedRecipient.matchedVia}
                          </>
                        ) : (
                          <>
                            Verified:{' '}
                            <strong>
                              {resolvedRecipient.owner?.username ||
                                resolvedRecipient.bank.citizenDocId}
                            </strong>{' '}
                            · {resolvedRecipient.bank.docId} (
                            {resolvedRecipient.bank.accountType || 'Savings'}) ·{' '}
                            {resolvedRecipient.matchedVia}
                          </>
                        )}
                      </span>
                    ) : (
                      <span>
                        No matching UPI ID or citizen bank account found yet.
                      </span>
                    )}
                  </div>
                )}

                {/* Quick Recent Payees */}
                {recentPayees.length > 0 && (
                  <div className="pt-1 space-y-1.5">
                    <p className="text-xs font-medium text-slate-500">Quick Pay</p>
                    <div className="flex flex-wrap gap-2">
                      {recentPayees.map((p) => {
                        const selected =
                          recipientQuery.trim().toLowerCase() ===
                          p.handle.toLowerCase();
                        return (
                          <button
                            key={p.handle}
                            type="button"
                            onClick={() => setRecipientQuery(p.handle)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <span className="block text-xs font-semibold leading-tight">
                              {p.label}
                            </span>
                            <span className="block text-[11px] font-mono text-slate-500 leading-tight mt-0.5">
                              {p.handle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Hero Amount Input */}
              <div className="space-y-2.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Amount (EMR)
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    inputMode="decimal"
                    value={sendAmount}
                    onChange={(e) => setSendAmount(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[56px] pl-4 pr-16 py-3 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-sm font-mono font-bold text-slate-500">
                    EMR
                  </span>
                </div>

                {/* Quick Amount Increment Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {QUICK_EMR_AMOUNTS.map((inc) => (
                    <button
                      key={inc}
                      type="button"
                      onClick={() =>
                        setSendAmount(String(Number((parsedSendAmount + inc).toFixed(2))))
                      }
                      className="min-h-[38px] px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg cursor-pointer tabular-nums"
                    >
                      +{inc}
                    </button>
                  ))}
                  {sendAmount && (
                    <button
                      type="button"
                      onClick={() => setSendAmount('')}
                      className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {parsedSendAmount > 0 && (
                  <p
                    className={`text-xs font-mono tabular-nums ${
                      parsedSendAmount > sourceAvailableEmr
                        ? 'text-red-700 font-medium'
                        : 'text-slate-500'
                    }`}
                  >
                    {parsedSendAmount > sourceAvailableEmr
                      ? `Insufficient funds — short by ${(parsedSendAmount - sourceAvailableEmr).toLocaleString()} EMR`
                      : `Remaining after payment: ${(sourceAvailableEmr - parsedSendAmount).toLocaleString()} EMR`}
                  </p>
                )}
              </div>

              {/* Optional Memo */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Note <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={sendNote}
                  onChange={(e) => setSendNote(e.target.value)}
                  placeholder="Shop purchase, rent, trade..."
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>

              {/* Primary CTA */}
              <div className="pt-1 space-y-2">
                <button
                  type="submit"
                  disabled={
                    busy ||
                    !resolvedRecipient ||
                    parsedSendAmount <= 0 ||
                    parsedSendAmount > sourceAvailableEmr
                  }
                  className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {busy
                      ? 'Processing Payment...'
                      : parsedSendAmount > 0
                        ? `Pay ${parsedSendAmount.toLocaleString()} EMR ${selectedSourceCard ? 'via RuPay Credit' : 'via UPI'}`
                        : selectedSourceCard
                          ? 'Pay via RuPay Credit UPI'
                          : 'Pay via Instant UPI'}
                  </span>
                </button>
                <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    {selectedSourceBank?.upiPinSet || selectedSourceCard?.cardPinSet
                      ? '0% payment tax on UPI & RuPay (Free) · Protected by PIN & Device Auth'
                      : '0% payment tax on UPI & RuPay (Free) · Instant ledger settlement'}
                  </span>
                </p>
              </div>
            </form>
          )}

          {mode === 'quickpay' && <QuickPayCustomerPanel citizen={citizen} />}

          {mode === 'bills' && (
            <div className="space-y-5">
              {/* Paying Account Picker */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Pay Bills From Bank Account
                </label>
                {myBanks.length > 0 ? (
                  <>
                    <select
                      value={effectiveBillBank?.id || ''}
                      onChange={(e) => setBillPayBankId(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                    >
                      {myBanks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.docId} · {b.accountLabel || b.accountType || 'Savings'} —{' '}
                          {(b.emeraldBalance ?? 0).toLocaleString()} EMR ·{' '}
                          {formatMat(b.matVaultIon ?? 0)}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <p className="text-xs text-slate-500">
                    Open a bank account to settle bills.
                  </p>
                )}
              </div>

              {/* Credit Card Dues */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-700" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Credit Card Bills
                    </h2>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    Total due: {totalCreditDue.toLocaleString()} EMR
                  </span>
                </div>

                {myCreditCardsWithDue.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    No outstanding credit card dues right now.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {myCreditCardsWithDue.map((card) => {
                      const interestInfo = calculateMonthlyCreditCardInterest(card);
                      const principal = card.creditUsedEmr ?? 0;
                      const accruedInt = interestInfo.accruedInterestEmr;
                      const due = interestInfo.totalDueEmr;
                      const limit = card.creditLimitEmr ?? 0;
                      const pct = limit > 0 ? Math.min(100, Math.round((principal / limit) * 100)) : 0;
                      const customVal = cardPayAmounts[card.id] ?? '';

                      return (
                        <div key={card.id} className="py-4 first:pt-1 last:pb-1 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-slate-900">
                                {card.cardNetwork} Credit •••• {card.cardLast4}
                              </p>
                              <p className="text-xs font-mono text-slate-500">
                                {card.docId} · Limit {limit.toLocaleString()} EMR · {pct}% used ·{' '}
                                {interestInfo.ratePct}%/mo auto interest
                              </p>
                              {accruedInt > 0 && (
                                <p className="text-[11px] font-mono text-amber-700 mt-0.5">
                                  Principal {principal.toLocaleString()} EMR + Auto Interest ({interestInfo.ratePct}%){' '}
                                  {accruedInt.toLocaleString()} EMR
                                </p>
                              )}
                            </div>
                            <div className="text-right">
                              <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                                {due.toLocaleString()} EMR
                              </p>
                              <p className="text-[11px] text-slate-500">Total balance due</p>
                            </div>
                          </div>

                          <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-700 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <input
                              type="number"
                              min="0.01"
                              max={due}
                              step="any"
                              value={customVal}
                              onChange={(e) =>
                                setCardPayAmounts((prev) => ({
                                  ...prev,
                                  [card.id]: e.target.value,
                                }))
                              }
                              placeholder={`Full due (${due.toLocaleString()} EMR)`}
                              className="flex-1 min-h-[42px] px-3 py-2 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                            />
                            <button
                              type="button"
                              disabled={busy || !effectiveBillBank}
                              onClick={() => handlePayCardBill(card)}
                              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl cursor-pointer whitespace-nowrap"
                            >
                              {customVal.trim() ? `Pay ${Number(customVal).toLocaleString()} EMR` : 'Pay Full Due'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Unpaid Government Taxes */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-emerald-700" />
                    <h2 className="text-sm font-bold text-slate-900">
                      Government Tax Bills
                    </h2>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    {myUnpaidTaxes.length} unpaid
                  </span>
                </div>

                {myUnpaidTaxes.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    All government tax bills are paid.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {myUnpaidTaxes.map((tax) => {
                      const amountIon = tax.amountIon ?? 0;
                      const amountEmr = ionToEmr(amountIon, emrPerIon);
                      const chosenCur = taxPayCurrency[tax.id] || 'EMR';

                      return (
                        <div
                          key={tax.id}
                          className="py-4 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-slate-900">
                              {tax.category || 'Civic'} Tax ·{' '}
                              <span className="font-mono text-slate-700">{tax.docId}</span>
                            </p>
                            <p className="text-xs font-mono tabular-nums text-slate-500">
                              {amountEmr.toLocaleString()} EMR · {formatMat(amountIon)}
                              {tax.linkedPlotDocId ? ` · Plot ${tax.linkedPlotDocId}` : ''}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <select
                              value={chosenCur}
                              onChange={(e) =>
                                setTaxPayCurrency((prev) => ({
                                  ...prev,
                                  [tax.id]: e.target.value as 'EMR' | 'MAT',
                                }))
                              }
                              className="min-h-[42px] px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-xl"
                            >
                              <option value="EMR">EMR</option>
                              <option value="MAT">MAT</option>
                            </select>
                            <button
                              type="button"
                              disabled={busy || !effectiveBillBank}
                              onClick={() => handlePayTax(tax)}
                              className="min-h-[42px] px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-xl cursor-pointer whitespace-nowrap"
                            >
                              Pay Tax
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {mode === 'self' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
              {myBanks.length < 2 ? (
                <div className="py-6 text-center space-y-2">
                  <ArrowLeftRight className="w-6 h-6 text-slate-400 mx-auto" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Only One Bank Account Linked
                  </h2>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Open a second account (Savings, Current, or Business) to transfer EMR instantly between your own accounts.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSelfTransfer} className="space-y-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Transfer Between Your Accounts
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Instant internal EMR movement with zero fees
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        From Account
                      </label>
                      <select
                        value={effectiveSelfFrom?.id || ''}
                        onChange={(e) => setSelfFromId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                      >
                        {myBanks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.docId} · {b.accountLabel || b.accountType} (
                            {(b.emeraldBalance ?? 0).toLocaleString()} EMR)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        To Account
                      </label>
                      <select
                        value={effectiveSelfTo?.id || ''}
                        onChange={(e) => setSelfToId(e.target.value)}
                        className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl"
                      >
                        {myBanks
                          .filter((b) => b.id !== effectiveSelfFrom?.id)
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.docId} · {b.accountLabel || b.accountType} (
                              {(b.emeraldBalance ?? 0).toLocaleString()} EMR)
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-slate-700">
                      Amount (EMR)
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        required
                        inputMode="decimal"
                        value={selfAmount}
                        onChange={(e) => setSelfAmount(e.target.value)}
                        placeholder="0"
                        className="w-full min-h-[52px] pl-4 pr-16 py-2.5 text-2xl font-bold font-mono tabular-nums text-slate-900 bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-slate-500">
                        EMR
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-slate-700">
                      Note <span className="font-normal text-slate-400">(optional)</span>
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={selfNote}
                      onChange={(e) => setSelfNote(e.target.value)}
                      placeholder="Move to business float, savings top-up..."
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:border-emerald-700"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !effectiveSelfFrom ||
                      !effectiveSelfTo ||
                      Number(selfAmount) <= 0
                    }
                    className="w-full min-h-[48px] px-5 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                    <span>{busy ? 'Transferring...' : 'Transfer Now'}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Side Column: Snapshot + Recent Payments (5 cols on desktop) */}
        <div className="lg:col-span-5 space-y-5">
          {/* Compact Balance & Dues Strip */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <p className="text-xs font-semibold text-slate-500">Available to Spend</p>
            <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
              {totalEmr.toLocaleString()} EMR
            </p>
            <div className="pt-2.5 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
              <div>
                <p className="text-slate-500">RuPay Credit Avail.</p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                  {myRupayCreditCards
                    .reduce(
                      (s, c) =>
                        s + Math.max(0, (c.creditLimitEmr ?? 0) - (c.creditUsedEmr ?? 0)),
                      0
                    )
                    .toLocaleString()}{' '}
                  EMR
                </p>
              </div>
              <div>
                <p className="text-slate-500">Bills &amp; Dues</p>
                <p className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                  {(totalCreditDue + totalUnpaidTaxEmr).toLocaleString()} EMR
                </p>
              </div>
            </div>
          </div>

          {/* Searchable Recent Payments */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Recent Payments</h2>
              <span className="text-xs font-mono text-slate-500">
                {paymentHistory.length} total
              </span>
            </div>

            <FindBar
              value={historySearch}
              onChange={setHistorySearch}
              placeholder="Find receipt ID, payee, UPI ID..."
              matchCount={filteredHistory.length}
              totalCount={paymentHistory.length}
              compact
            />

            {filteredHistory.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No payment transactions match your search.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto pr-1">
                {filteredHistory.map((tx) => {
                  const amt = tx.amountEmr ?? 0;
                  const isIncoming = amt > 0;
                  const canRepeat =
                    !isIncoming &&
                    (tx.type === 'UPIPayment' || tx.type === 'CreditCardUPI') &&
                    Boolean(tx.upiId || tx.counterparty);
                  const disputePolicy = evaluateTransactionDisputePolicy(
                    tx,
                    myCards,
                    merchants
                  );

                  return (
                    <div
                      key={`${tx.accountDocId}_${tx.id}`}
                      className="py-3 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                            isIncoming
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isIncoming ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {tx.counterparty || tx.type}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {tx.note}
                          </p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                            {tx.txId || tx.type} · {tx.accountDocId}
                          </p>
                          {tx.refunded || tx.disputeStatus === 'Refunded' ? (
                            <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">
                              Refunded
                            </p>
                          ) : tx.disputeStatus === 'Pending' ? (
                            <p className="text-[11px] font-semibold text-amber-700 mt-0.5">
                              Fraud Dispute Pending
                            </p>
                          ) : tx.type === 'QuickPay' && amt < 0 ? (
                            <p className="text-[11px] text-amber-700 mt-0.5">
                              Quick Pay: Non-refundable unless merchant fraud proven
                            </p>
                          ) : disputePolicy.canOpenDispute && amt < 0 ? (
                            <p className="text-[11px] text-blue-700 mt-0.5">
                              Fraud reportable in Accounts ledger (≥10% limit)
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p
                          className={`text-xs font-bold font-mono tabular-nums ${
                            isIncoming ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {tx.amountEmr !== undefined
                            ? `${amt > 0 ? '+' : ''}${amt.toLocaleString()} EMR`
                            : tx.amountIon !== undefined
                              ? `${formatMat(Math.abs(tx.amountIon))}`
                              : '—'}
                        </p>
                        {canRepeat && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('send');
                              setRecipientQuery(tx.upiId || tx.counterparty || '');
                            }}
                            className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            Pay again
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* PIN / Device Auth Modal */}
      <PinPromptModal
        open={Boolean(pinRequest)}
        title={pinRequest?.title || 'Authorize Payment'}
        subtitle={pinRequest?.subtitle || ''}
        pinLabel={pinRequest?.pinLabel || 'UPI PIN'}
        citizenDocId={citizen.docId}
        allowDeviceAuth={Boolean(citizen.deviceAuthEnabled)}
        onVerifyPin={async (enteredPin) => {
          if (!pinRequest?.expectedHash) return { ok: true };
          const ok = await verifySecret(enteredPin, pinRequest.expectedHash);
          return ok ? { ok: true } : { ok: false, error: 'Incorrect PIN. Please try again.' };
        }}
        onVerified={() => {
          const action = pinRequest?.onApproved;
          setPinRequest(null);
          if (action) void action();
        }}
        onCancel={() => setPinRequest(null)}
      />
    </div>
  );
}
