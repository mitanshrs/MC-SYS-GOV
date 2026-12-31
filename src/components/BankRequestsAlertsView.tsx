import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  Check,
  CheckCheck,
  Copy,
  Flag,
  KeyRound,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { BankTransaction, FinanceRecord } from '../types/civic';
import { formatMat, generateBankTxId, generateDocId } from '../lib/currency';
import {
  dispatchPushAlert,
  extractVerificationCode,
  getBrowserPushPermission,
  isBrowserPushSupported,
  requestBrowserPushPermission,
} from '../lib/pushAlerts';
import { FindBar } from './FindBar';

type SubFilter = 'all' | 'codes' | 'transfers' | 'disputes' | 'audits' | 'alerts';

export function BankRequestsAlertsView({
  scopedCitizenDocId,
  isGovMode = false,
}: {
  scopedCitizenDocId?: string;
  isGovMode?: boolean;
}) {
  const {
    citizens,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    depositChecks,
    merchants,
    operatorSession,
    upsertDoc,
    notify,
  } = useCivic();

  const [subFilter, setSubFilter] = useState<SubFilter>('all');
  const [findQuery, setFindQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [auditDrafts, setAuditDrafts] = useState<Record<string, string>>({});
  const [pushPerm, setPushPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserPushPermission()
  );

  const canApproveBranchTransfers = Boolean(
    isGovMode &&
      operatorSession &&
      (operatorSession.rank === 'Bank Branch Manager' ||
        operatorSession.canApproveGovWorker ||
        operatorSession.canApproveOfficialGov)
  );

  // Branch-locked tellers (non-managers) only see items touching their assigned branch
  const tellerLockedBranchCodes = useMemo(() => {
    if (!isGovMode || !operatorSession || canApproveBranchTransfers) return [];
    const codes = new Set<string>();
    if (operatorSession.assignedCheckpointCode) {
      codes.add(operatorSession.assignedCheckpointCode.toUpperCase());
    }
    for (const c of operatorSession.allowedCheckpointCodes || []) {
      codes.add(c.toUpperCase());
    }
    return Array.from(codes);
  }, [isGovMode, operatorSession, canApproveBranchTransfers]);

  const visibleRequests = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    return bankRequests
      .filter((r) => {
        if (scopedCitizenDocId) {
          return r.citizenDocId === scopedCitizenDocId;
        }
        if (tellerLockedBranchCodes.length > 0) {
          const fromB = (r.fromBranchCode || '').toUpperCase();
          const toB = (r.toBranchCode || '').toUpperCase();
          const br = (r.branchCode || '').toUpperCase();
          if (
            !tellerLockedBranchCodes.includes(fromB) &&
            !tellerLockedBranchCodes.includes(toB) &&
            !tellerLockedBranchCodes.includes(br)
          ) {
            return false;
          }
        }
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        const cz = citizens.find((c) => c.docId === r.citizenDocId);
        return [
          r.docId,
          r.requestType || '',
          r.citizenDocId || '',
          cz?.username || '',
          r.bankDocId || '',
          r.fromBranchCode || '',
          r.toBranchCode || '',
          r.toBranchName || '',
          r.branchCode || '',
          r.reason || '',
          r.disputedTxId || '',
          r.merchantName || '',
          r.fraudProof || '',
          r.cardLast4 || '',
          r.cardNetwork || '',
          r.disputeSourceType || '',
          r.status || '',
          r.madeByMark || '',
          r.approvedByMark || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aPend = a.status === 'Pending' ? 0 : 1;
        const bPend = b.status === 'Pending' ? 0 : 1;
        if (aPend !== bPend) return aPend - bPend;
        return b.id.localeCompare(a.id);
      });
  }, [bankRequests, scopedCitizenDocId, tellerLockedBranchCodes, findQuery, citizens]);

  const visibleAlerts = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    return bankAlerts
      .filter((a) => {
        if (scopedCitizenDocId) {
          return a.citizenDocId === scopedCitizenDocId;
        }
        if (tellerLockedBranchCodes.length > 0) {
          const br = (a.branchCode || '').toUpperCase();
          if (br && !tellerLockedBranchCodes.includes(br)) return false;
        }
        return true;
      })
      .filter((a) => {
        if (!q) return true;
        const cz = citizens.find((c) => c.docId === a.citizenDocId);
        return [
          a.docId,
          a.alertType || '',
          a.severity || '',
          a.title || '',
          a.message || '',
          a.citizenDocId || '',
          cz?.username || '',
          a.bankDocId || '',
          a.branchCode || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aUnread = a.read ? 1 : 0;
        const bUnread = b.read ? 1 : 0;
        if (aUnread !== bUnread) return aUnread - bUnread;
        return b.id.localeCompare(a.id);
      });
  }, [bankAlerts, scopedCitizenDocId, tellerLockedBranchCodes, findQuery, citizens]);

  const visibleDepositChecks = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    const statusPriority = (st: string | undefined) => {
      if (st === 'ReversedMismatch') return 0;
      if (st === 'RecheckRequired') return 1;
      if (st === 'PendingCheck') return 2;
      if (st === 'Verified') return 3;
      if (st === 'Closed') return 4;
      return 5;
    };
    return depositChecks
      .filter((dc) => {
        if (scopedCitizenDocId) {
          return dc.citizenDocId === scopedCitizenDocId;
        }
        if (tellerLockedBranchCodes.length > 0) {
          const br = (dc.branchCode || '').toUpperCase();
          if (br && !tellerLockedBranchCodes.includes(br)) return false;
        }
        return true;
      })
      .filter((dc) => {
        if (!q) return true;
        const cz = citizens.find((c) => c.docId === dc.citizenDocId);
        return [
          dc.docId,
          dc.depositTxId || '',
          dc.bankDocId || '',
          dc.branchCode || '',
          dc.citizenDocId || '',
          cz?.username || '',
          dc.verificationStatus || '',
          dc.chestStatus || '',
          dc.depositorResponse || '',
          dc.tellerResponse || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const diff =
          statusPriority(a.verificationStatus) -
          statusPriority(b.verificationStatus);
        if (diff !== 0) return diff;
        return b.id.localeCompare(a.id);
      });
  }, [depositChecks, scopedCitizenDocId, tellerLockedBranchCodes, findQuery, citizens]);

  const otpRequests = visibleRequests.filter((r) => r.requestType === 'WithdrawalCode');
  const agentAccessRequests = visibleRequests.filter((r) => r.requestType === 'AgentAccess');
  const branchTransferRequests = visibleRequests.filter(
    (r) => r.requestType === 'BranchTransfer'
  );
  const fraudDisputeRequests = visibleRequests.filter(
    (r) => r.requestType === 'FraudDispute'
  );
  const activePendingOtps = otpRequests.filter((r) => r.status === 'Pending');
  const pendingAgentAccess = agentAccessRequests.filter((r) => r.status === 'Pending');
  const activePendingCodesCount = activePendingOtps.length + pendingAgentAccess.length;
  const pendingTransfers = branchTransferRequests.filter((r) => r.status === 'Pending');
  const pendingDisputes = fraudDisputeRequests.filter((r) => r.status === 'Pending');
  const openDepositAudits = visibleDepositChecks.filter(
    (d) =>
      d.verificationStatus === 'ReversedMismatch' &&
      (d.depositorCheckStatus !== 'Responded' ||
        d.tellerCheckStatus !== 'Responded')
  );
  const unreadAlerts = visibleAlerts.filter((a) => !a.read);

  const handleCancelOtp = async (req: FinanceRecord) => {
    setBusyId(req.id);
    try {
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Expired',
          reason: isGovMode
            ? `Cancelled by ${operatorSession?.officialMark || 'Staff'}`
            : 'Cancelled by account holder in Bank App',
        },
        false
      );
      notify(`Verification code ${req.docId} marked expired`, 'info');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveTransfer = async (req: FinanceRecord) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify('Only a Bank Branch Manager or Government Approver can approve branch changes', 'error');
      return;
    }
    const targetAccount = bankAccounts.find(
      (b) => b.id === req.bankAccountId || b.docId === req.bankDocId
    );
    if (!targetAccount) {
      notify(`Bank account ${req.bankDocId || ''} could not be found`, 'error');
      return;
    }
    setBusyId(req.id);
    try {
      const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const newBranchCode = req.toBranchCode || targetAccount.branchCode || 'BR-MC01-MAIN';
      const newBranchName = req.toBranchName || newBranchCode;
      const newAreaCode = req.toAreaCode || targetAccount.areaCode || 'MC-01';

      // 1. Update bank account home branch & log ledger entry
      await upsertDoc(
        'finance',
        targetAccount.id,
        {
          branchCode: newBranchCode,
          branchName: newBranchName,
          areaCode: newAreaCode,
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId: req.docId,
              timestamp: now,
              type: 'BranchTransfer',
              branchCode: newBranchCode,
              branchName: newBranchName,
              tellerMark: operatorSession.officialMark,
              note: `Branch transferred from ${req.fromBranchCode || targetAccount.branchCode || 'Prior Branch'} to ${newBranchCode} (${newBranchName}) — Approved by ${operatorSession.officialMark}`,
            },
            ...(targetAccount.transactions || []),
          ].slice(0, 100),
        },
        false
      );

      // 2. Sync branchCode on all cards linked to this account
      const linkedCards = bankCards.filter(
        (c) => c.bankAccountId === targetAccount.id || c.bankDocId === targetAccount.docId
      );
      for (const card of linkedCards) {
        await upsertDoc('finance', card.id, { branchCode: newBranchCode }, false);
      }

      // 3. Mark Branch Transfer Request Approved
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Approved',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        false
      );

      // 4. Send Bank App Alert to citizen
      const alertDocId = generateDocId('ALR', newAreaCode);
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId,
          citizenDocId: req.citizenDocId || targetAccount.citizenDocId || '',
          bankAccountId: targetAccount.id,
          bankDocId: targetAccount.docId,
          branchCode: newBranchCode,
          alertType: 'BranchChange',
          severity: 'info',
          title: `Branch Transfer Approved (${targetAccount.docId})`,
          message: `Your account ${targetAccount.docId} is now managed by ${newBranchName} (${newBranchCode}), approved by ${operatorSession.officialMark}.`,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );

      notify(`Approved branch transfer ${req.docId} → ${newBranchCode}`, 'success');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineTransfer = async (req: FinanceRecord) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify('Only a Bank Branch Manager or Government Approver can decline branch changes', 'error');
      return;
    }
    setBusyId(req.id);
    try {
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Declined',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Declined',
        },
        false
      );
      const alertDocId = generateDocId('ALR', req.toAreaCode || 'BNK');
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId,
          citizenDocId: req.citizenDocId || '',
          bankAccountId: req.bankAccountId,
          bankDocId: req.bankDocId,
          branchCode: req.fromBranchCode || req.toBranchCode,
          alertType: 'BranchChange',
          severity: 'warning',
          title: `Branch Transfer Declined (${req.bankDocId || req.docId})`,
          message: `Transfer request ${req.docId} from ${req.fromBranchCode || '—'} to ${req.toBranchCode || '—'} was declined by ${operatorSession.officialMark}.`,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );
      notify(`Declined branch transfer ${req.docId}`, 'info');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveFraudRefund = async (
    req: FinanceRecord,
    flagMerchantAsFraud: boolean
  ) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify(
        'Only a Bank Branch Manager or Government Approver can approve fraud refunds',
        'error'
      );
      return;
    }

    const refundAmount = Number(
      (req.disputedAmountEmr ?? req.requestedAmountEmr ?? 0).toFixed(2)
    );
    if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
      notify('Disputed refund amount is invalid.', 'error');
      return;
    }

    const targetAccount = bankAccounts.find(
      (b) => b.id === req.bankAccountId || b.docId === req.bankDocId
    );
    const targetCard = req.cardId
      ? bankCards.find((c) => c.id === req.cardId)
      : undefined;
    const targetMerchant = merchants.find(
      (m) =>
        (req.merchantId && m.id === req.merchantId) ||
        (req.merchantDocId && m.docId === req.merchantDocId)
    );
    const merchantBank = targetMerchant
      ? bankAccounts.find(
          (b) =>
            b.id === targetMerchant.bankAccountId ||
            b.docId === targetMerchant.bankDocId
        )
      : undefined;

    setBusyId(req.id);
    try {
      const now = new Date().toISOString();
      const refundTxId = generateBankTxId(
        'RF',
        targetAccount?.branchCode || req.branchCode || 'FRD'
      );

      // 1. Refund credit card balance OR credit bank account balance
      const refundToCreditCard = Boolean(
        targetCard && targetCard.cardType === 'Credit'
      );
      if (refundToCreditCard && targetCard) {
        const prevUsed = targetCard.creditUsedEmr ?? 0;
        const usedReduction = Math.min(prevUsed, refundAmount);
        const leftover = Math.max(0, refundAmount - usedReduction);
        const prevInt = targetCard.creditInterestAccruedEmr ?? 0;
        await upsertDoc(
          'finance',
          targetCard.id,
          {
            creditUsedEmr: Number((prevUsed - usedReduction).toFixed(2)),
            creditInterestAccruedEmr: Number(
              Math.max(0, prevInt - leftover).toFixed(2)
            ),
          },
          false
        );
      }

      if (targetAccount) {
        const updatedTxs = (targetAccount.transactions || []).map((tx) => {
          const matches =
            (req.disputedTxId &&
              (tx.txId === req.disputedTxId || tx.id === req.disputedTxId)) ||
            false;
          return matches
            ? { ...tx, refunded: true, disputeStatus: 'Refunded' as const }
            : tx;
        });

        const refundTx: BankTransaction = {
          id: `tx_${Date.now()}_rf`,
          txId: refundTxId,
          timestamp: now,
          type: 'Refund',
          amountEmr: refundAmount,
          counterparty:
            req.merchantName || targetMerchant?.businessName || 'Fraud Refund',
          branchCode: targetAccount.branchCode,
          cardId: req.cardId,
          cardLast4: req.cardLast4,
          cardNetwork: req.cardNetwork,
          merchantId: targetMerchant?.id || req.merchantId,
          merchantDocId: targetMerchant?.docId || req.merchantDocId,
          merchantName: targetMerchant?.businessName || req.merchantName,
          tellerMark: operatorSession.officialMark,
          note: `Fraud dispute ${req.docId} refunded for ${req.disputedTxId || 'tx'}${
            refundToCreditCard ? ' (credited to card balance)' : ''
          }${flagMerchantAsFraud ? ' · Merchant flagged as FRAUD' : ''}`,
        };

        const accountPatch: Partial<FinanceRecord> = {
          transactions: [refundTx, ...updatedTxs].slice(0, 100),
        };
        if (!refundToCreditCard) {
          accountPatch.emeraldBalance = Number(
            ((targetAccount.emeraldBalance ?? 0) + refundAmount).toFixed(2)
          );
        }
        await upsertDoc('finance', targetAccount.id, accountPatch, false);
      }

      // 2. Claw back refunded EMR from merchant's business bank account if linked
      if (merchantBank) {
        const clawbackTx: BankTransaction = {
          id: `tx_${Date.now()}_mrf`,
          txId: refundTxId,
          timestamp: now,
          type: 'Refund',
          amountEmr: -refundAmount,
          counterparty: req.citizenDocId || 'Customer Refund',
          branchCode: merchantBank.branchCode,
          merchantId: targetMerchant?.id,
          merchantDocId: targetMerchant?.docId,
          merchantName: targetMerchant?.businessName,
          tellerMark: operatorSession.officialMark,
          note: `Fraud dispute clawback (${req.docId} / ${req.disputedTxId || 'tx'})${
            flagMerchantAsFraud ? ' · Business flagged as FRAUD' : ''
          }`,
        };
        await upsertDoc(
          'finance',
          merchantBank.id,
          {
            emeraldBalance: Number(
              Math.max(0, (merchantBank.emeraldBalance ?? 0) - refundAmount).toFixed(2)
            ),
            transactions: [clawbackTx, ...(merchantBank.transactions || [])].slice(
              0,
              100
            ),
          },
          false
        );
      }

      // 3. Flag merchant business as fraud if selected
      if (flagMerchantAsFraud && targetMerchant) {
        await upsertDoc(
          'finance',
          targetMerchant.id,
          {
            fraudFlagged: true,
            fraudReason: (
              req.fraudProof ||
              req.reason ||
              `Confirmed fraud on ${req.disputedTxId || req.docId}`
            ).slice(0, 240),
          },
          false
        );
      }

      // 4. Mark Fraud Dispute request Refunded
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Refunded',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        false
      );

      // 5. Notify citizen via Bank Alert
      const alertDocId = generateDocId('ALR', req.branchCode || 'FRD');
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId.slice(0, 40),
          citizenDocId: (
            req.citizenDocId ||
            targetAccount?.citizenDocId ||
            ''
          ).slice(0, 40),
          bankAccountId: targetAccount?.id || req.bankAccountId,
          bankDocId: targetAccount?.docId || req.bankDocId,
          branchCode: (
            targetAccount?.branchCode ||
            req.branchCode ||
            'BR-MAIN'
          ).slice(0, 32),
          alertType: 'FraudDispute',
          severity: 'info',
          title: `Fraud Refund Approved (+${refundAmount.toLocaleString()} EMR)`.slice(
            0,
            120
          ),
          message: `Dispute ${req.docId} for ${req.disputedTxId || 'transaction'} was approved by ${operatorSession.officialMark}. ${refundAmount.toLocaleString()} EMR refunded${
            refundToCreditCard ? ' to your credit card' : ' to your bank balance'
          } (${refundTxId}).${
            flagMerchantAsFraud && targetMerchant
              ? ` Merchant ${targetMerchant.businessName} was flagged for fraud.`
              : ''
          }`.slice(0, 320),
          amountEmr: refundAmount,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );

      notify(
        `Refunded ${refundAmount.toLocaleString()} EMR (${refundTxId})${
          flagMerchantAsFraud ? ' & flagged merchant as fraud' : ''
        }`,
        'success'
      );
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineFraudDispute = async (req: FinanceRecord) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify(
        'Only a Bank Branch Manager or Government Approver can decline fraud disputes',
        'error'
      );
      return;
    }
    const targetAccount = bankAccounts.find(
      (b) => b.id === req.bankAccountId || b.docId === req.bankDocId
    );
    setBusyId(req.id);
    try {
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Declined',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Declined',
        },
        false
      );

      if (targetAccount && req.disputedTxId) {
        const updatedTxs = (targetAccount.transactions || []).map((tx) =>
          tx.txId === req.disputedTxId || tx.id === req.disputedTxId
            ? { ...tx, disputeStatus: 'Declined' as const }
            : tx
        );
        await upsertDoc(
          'finance',
          targetAccount.id,
          { transactions: updatedTxs },
          false
        );
      }

      const alertDocId = generateDocId('ALR', req.branchCode || 'FRD');
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId.slice(0, 40),
          citizenDocId: (req.citizenDocId || '').slice(0, 40),
          bankAccountId: req.bankAccountId,
          bankDocId: req.bankDocId,
          branchCode: (req.branchCode || 'BR-MAIN').slice(0, 32),
          alertType: 'FraudDispute',
          severity: 'warning',
          title: `Fraud Dispute Declined (${req.docId})`.slice(0, 120),
          message: `Dispute ${req.docId} for ${req.disputedTxId || 'transaction'} was declined by ${operatorSession.officialMark}. ${
            req.disputeSourceType === 'QuickPay'
              ? 'Quick Pay transactions are non-refundable unless merchant fraud or non-user authorization is proven.'
              : 'Insufficient evidence for fraud reversal.'
          }`.slice(0, 320),
          amountEmr: req.disputedAmountEmr ?? 0,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );
      notify(`Declined fraud dispute ${req.docId}`, 'info');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAlertRead = async (alert: FinanceRecord) => {
    setBusyId(alert.id);
    try {
      await upsertDoc('finance', alert.id, { read: true }, false);
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      for (const a of unreadAlerts) {
        await upsertDoc('finance', a.id, { read: true }, false);
      }
      notify('All visible alerts marked as read', 'success');
    } catch {
      // Error toast already surfaced by CivicContext
    }
  };

  const handleSubmitDepositorAuditResponse = async (dc: FinanceRecord) => {
    const draft = (auditDrafts[`dep_${dc.id}`] || '').trim();
    if (!draft) {
      notify('Enter your explanation as the depositor before submitting.', 'error');
      return;
    }
    setBusyId(dc.id);
    try {
      await upsertDoc(
        'finance',
        dc.id,
        {
          depositorCheckStatus: 'Responded',
          depositorResponse: draft.slice(0, 320),
        },
        false
      );
      setAuditDrafts((prev) => ({ ...prev, [`dep_${dc.id}`]: '' }));
      notify(`Submitted depositor check explanation for ${dc.depositTxId || dc.docId}`, 'success');
    } catch {
      // Error surfaced
    } finally {
      setBusyId(null);
    }
  };

  const handleSubmitTellerAuditResponse = async (dc: FinanceRecord) => {
    if (!isGovMode || !operatorSession) {
      notify('Only bank staff can submit a Bank Teller audit response.', 'error');
      return;
    }
    const draft = (auditDrafts[`tel_${dc.id}`] || '').trim();
    if (!draft) {
      notify('Enter the Bank Teller verification response before submitting.', 'error');
      return;
    }
    setBusyId(dc.id);
    try {
      await upsertDoc(
        'finance',
        dc.id,
        {
          tellerCheckStatus: 'Responded',
          tellerResponse: `${operatorSession.officialMark}: ${draft}`.slice(0, 320),
        },
        false
      );
      setAuditDrafts((prev) => ({ ...prev, [`tel_${dc.id}`]: '' }));
      notify(`Submitted Bank Teller response for ${dc.depositTxId || dc.docId}`, 'success');
    } catch {
      // Error surfaced
    } finally {
      setBusyId(null);
    }
  };

  const handleCloseDepositAudit = async (dc: FinanceRecord) => {
    if (!isGovMode || !operatorSession) return;
    setBusyId(dc.id);
    try {
      await upsertDoc(
        'finance',
        dc.id,
        {
          verificationStatus: 'Closed',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        false
      );
      notify(`Closed deposit mismatch audit ${dc.depositTxId || dc.docId}`, 'success');
    } catch {
      // Error surfaced
    } finally {
      setBusyId(null);
    }
  };

  const showCodes = subFilter === 'all' || subFilter === 'codes';
  const showTransfers = subFilter === 'all' || subFilter === 'transfers';
  const showDisputes = subFilter === 'all' || subFilter === 'disputes';
  const showAudits = subFilter === 'all' || subFilter === 'audits';
  const showAlerts = subFilter === 'all' || subFilter === 'alerts';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {isGovMode ? 'Bank Requests & Security Alerts' : 'Bank App Requests & Alerts'}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {isGovMode
              ? 'Approve branch change requests from other branches, monitor high-value payment alerts, and track live withdrawal verification codes.'
              : 'Read live 6-digit Bank App verification codes for high-value withdrawals, track branch change requests, and review big payment alerts.'}
          </p>
        </div>

        {!isGovMode && (
          <div className="flex flex-wrap items-center gap-2">
            {pushPerm === 'granted' ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg">
                <Bell className="w-3.5 h-3.5" />
                Push Alerts Active
              </span>
            ) : (
              isBrowserPushSupported() && (
                <button
                  type="button"
                  onClick={() => {
                    void requestBrowserPushPermission().then((perm) => {
                      setPushPerm(perm);
                      if (perm === 'granted') {
                        notify('Browser push notifications enabled!', 'success');
                      }
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5" />
                  Enable Browser Push
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => {
                dispatchPushAlert({
                  dedupeKey: `alerts-test-${Date.now()}`,
                  category: 'otp_pin',
                  severity: 'info',
                  title: 'Test Push Alert',
                  message: 'Push alerts are active for withdrawals, deposits, UPI, bills, and One-Time PIN codes.',
                  skipPrefs: true,
                });
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Test Alert
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              { id: 'all', label: 'All' },
              {
                id: 'codes',
                label: `App Codes${activePendingCodesCount > 0 ? ` (${activePendingCodesCount})` : ''}`,
              },
              {
                id: 'transfers',
                label: `Branch Requests${pendingTransfers.length > 0 ? ` (${pendingTransfers.length})` : ''}`,
              },
              {
                id: 'disputes',
                label: `Fraud Disputes${pendingDisputes.length > 0 ? ` (${pendingDisputes.length})` : ''}`,
              },
              {
                id: 'audits',
                label: `Deposit Audits${openDepositAudits.length > 0 ? ` (${openDepositAudits.length})` : ''}`,
              },
              {
                id: 'alerts',
                label: `Alerts${unreadAlerts.length > 0 ? ` (${unreadAlerts.length})` : ''}`,
              },
            ] as { id: SubFilter; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                subFilter === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <FindBar
        value={findQuery}
        onChange={setFindQuery}
        placeholder="Find by BTR-, FRD-, OTP-, ALR-, BK- account, merchant, tx ID, username, or alert..."
        matchCount={visibleRequests.length + visibleAlerts.length}
        totalCount={
          (scopedCitizenDocId
            ? bankRequests.filter((r) => r.citizenDocId === scopedCitizenDocId).length +
              bankAlerts.filter((a) => a.citizenDocId === scopedCitizenDocId).length
            : bankRequests.length + bankAlerts.length)
        }
      />

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active App Codes</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {activePendingCodesCount}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {isGovMode
              ? 'Visible only in the citizen’s Bank App'
              : 'Share your 6-digit code with your teller or agent'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Branch Transfers</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {pendingTransfers.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {canApproveBranchTransfers
              ? 'Manager approval required to move branch'
              : 'Reviewed by a Bank Branch Manager'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Fraud Disputes</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-rose-700 mt-1">
            {pendingDisputes.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Credit ≥10% limit · Quick Pay fraud proof
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Unread Security Alerts</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {unreadAlerts.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {visibleAlerts.length} total banking notification{visibleAlerts.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* SECTION 1: BANK APP WITHDRAWAL VERIFICATION CODES (OTP) */}
      {showCodes && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Bank App Withdrawal Verification Codes (OTP)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {otpRequests.length} record{otpRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          {otpRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No withdrawal verification codes requested yet. When an in-branch withdrawal exceeds the Username Verification Limit, the teller sends a 6-digit code here.
            </p>
          ) : (
            <div className="space-y-3">
              {otpRequests.map((req) => {
                const cz = citizens.find((c) => c.docId === req.citizenDocId);
                const isPending = req.status === 'Pending';
                return (
                  <div
                    key={req.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                      isPending
                        ? 'bg-blue-50/70 border-blue-200'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="font-bold text-blue-800">{req.docId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-900">{req.bankDocId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{req.branchCode}</span>
                        <span
                          className={`font-sans text-[11px] font-semibold ${
                            req.status === 'Pending'
                              ? 'text-blue-700'
                              : req.status === 'Used'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        Holder:{' '}
                        <strong className="font-mono text-slate-900">
                          {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                        </strong>{' '}
                        · Requested Withdrawal:{' '}
                        <strong className="font-mono text-slate-900">
                          {req.requestedAmountEmr
                            ? `${req.requestedAmountEmr.toLocaleString()} EMR`
                            : req.requestedAmountIon
                            ? `${formatMat(req.requestedAmountIon)} (${req.requestedAmountIon} ION)`
                            : 'Counter Withdrawal'}
                        </strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by Teller: <span className="font-mono">{req.madeByMark}</span>
                        {req.reason ? ` · ${req.reason}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {!isGovMode && isPending && req.verificationCode ? (
                        <div className="flex items-center gap-2 bg-white border border-blue-300 rounded-lg px-3.5 py-2">
                          <div>
                            <p className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold">
                              Verification Code
                            </p>
                            <p className="text-lg sm:text-xl font-bold font-mono tracking-[0.12em] sm:tracking-[0.2em] text-slate-900 tabular-nums break-all">
                              {req.verificationCode}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(req.verificationCode || '');
                              notify('Copied 6-digit verification code', 'info');
                            }}
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                            title="Copy code"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                        </div>
                      ) : isGovMode && isPending ? (
                        <span className="px-3 py-1.5 text-xs font-mono text-blue-800 bg-white border border-blue-200 rounded-lg">
                          •••••• (Read from Citizen Bank App)
                        </span>
                      ) : null}

                      {isPending && (
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleCancelOtp(req)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 1B: AGENT PERMANENT ACCESS APP CODES */}
      {showCodes && agentAccessRequests.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Agent Permanent Access App Codes
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {agentAccessRequests.length} record{agentAccessRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="space-y-3">
            {agentAccessRequests.map((req) => {
              const cz = citizens.find((c) => c.docId === req.citizenDocId);
              const isPending = req.status === 'Pending';
              return (
                <div
                  key={req.id}
                  className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                    isPending
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-slate-50/70 border-slate-200'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="font-bold text-emerald-800">{req.docId}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-semibold text-slate-900">
                        Agent {req.madeByMark}
                      </span>
                      <span
                        className={`font-sans text-[11px] font-semibold ${
                          req.status === 'Pending'
                            ? 'text-emerald-700'
                            : req.status === 'Approved'
                            ? 'text-blue-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700">
                      Citizen:{' '}
                      <strong className="font-mono text-slate-900">
                        {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                      </strong>
                      {req.reason ? ` · ${req.reason}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Share this 6-digit App Code + your Fixed Agent Access Code with the agent only if you want to grant permanent CZ management access.
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {!isGovMode && isPending && req.verificationCode ? (
                      <div className="flex items-center gap-2 bg-white border border-emerald-300 rounded-lg px-3.5 py-2">
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-emerald-700 font-semibold">
                            Agent App Code
                          </p>
                          <p className="text-lg sm:text-xl font-bold font-mono tracking-[0.12em] sm:tracking-[0.2em] text-slate-900 tabular-nums break-all">
                            {req.verificationCode}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(req.verificationCode || '');
                            notify('Copied 6-digit Agent App Code', 'info');
                          }}
                          className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                          title="Copy code"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                      </div>
                    ) : isGovMode && isPending ? (
                      <span className="px-3 py-1.5 text-xs font-mono text-emerald-800 bg-white border border-emerald-200 rounded-lg">
                        •••••• (Read from Citizen App)
                      </span>
                    ) : null}

                    {isPending && (
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => void handleCancelOtp(req)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SECTION 2: BRANCH TRANSFER REQUESTS */}
      {showTransfers && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-amber-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Account Branch Change Requests (Manager Approval)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {branchTransferRequests.length} request{branchTransferRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          {branchTransferRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No branch transfer requests logged. To move a bank account to a different branch, visit the new branch so their teller can send a transfer request to the Manager.
            </p>
          ) : (
            <div className="space-y-3">
              {branchTransferRequests.map((req) => {
                const cz = citizens.find((c) => c.docId === req.citizenDocId);
                const isPending = req.status === 'Pending';
                return (
                  <div
                    key={req.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                      isPending
                        ? 'bg-amber-50/50 border-amber-200'
                        : 'bg-slate-50/60 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="font-bold text-slate-900">{req.docId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-blue-700">{req.bankDocId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">
                          {req.fromBranchCode || '—'} → {req.toBranchCode || '—'}
                        </span>
                        <span
                          className={`font-sans text-[11px] font-semibold ${
                            req.status === 'Approved'
                              ? 'text-emerald-700'
                              : req.status === 'Declined'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        Account Holder:{' '}
                        <strong className="font-mono text-slate-900">
                          {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                        </strong>{' '}
                        · Target Branch: <strong>{req.toBranchName || req.toBranchCode}</strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by: <span className="font-mono">{req.madeByMark}</span>
                        {req.approvedByMark && req.status !== 'Pending'
                          ? ` · Reviewed by: ${req.approvedByMark}`
                          : ''}
                        {req.reason ? ` · Note: ${req.reason}` : ''}
                      </p>
                    </div>

                    {isPending && canApproveBranchTransfers && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleApproveTransfer(req)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve Transfer</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleDeclineTransfer(req)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2B: FRAUD DISPUTES & REFUND REVIEWS */}
      {showDisputes && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Fraud Reports, Quick Pay Exceptions &amp; Refund Requests
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {fraudDisputeRequests.length} dispute{fraudDisputeRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          <p className="text-xs text-slate-600">
            Quick Pay charges are <strong>non-refundable</strong> unless the merchant is flagged as fraud or verified proof of fraud / non-user transaction is approved. Credit Card charges ≥ <strong>10% of total card limit</strong> are eligible for fraud reporting and refund.
          </p>

          {fraudDisputeRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No fraud disputes filed yet. Citizens can report eligible transactions directly from their bank account transaction ledger.
            </p>
          ) : (
            <div className="space-y-3">
              {fraudDisputeRequests.map((req) => {
                const cz = citizens.find((c) => c.docId === req.citizenDocId);
                const linkedMerchant = merchants.find(
                  (m) =>
                    (req.merchantId && m.id === req.merchantId) ||
                    (req.merchantDocId && m.docId === req.merchantDocId)
                );
                const isPending = req.status === 'Pending';
                const amt = req.disputedAmountEmr ?? req.requestedAmountEmr ?? 0;

                return (
                  <div
                    key={req.id}
                    className={`border rounded-xl p-4 space-y-3 ${
                      isPending
                        ? 'bg-rose-50/50 border-rose-200'
                        : 'bg-slate-50/60 border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="font-bold text-slate-900">{req.docId}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-rose-700">
                            {req.disputeSourceType === 'QuickPay'
                              ? 'QUICK PAY FRAUD EXCEPTION'
                              : 'CREDIT CARD FRAUD (≥10% LIMIT)'}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span
                            className={`font-sans text-[11px] font-semibold ${
                              req.status === 'Refunded' || req.status === 'Approved'
                                ? 'text-emerald-700'
                                : req.status === 'Declined'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {req.status}
                          </span>
                        </div>

                        <p className="text-xs text-slate-700">
                          Holder:{' '}
                          <strong className="font-mono text-slate-900">
                            {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                          </strong>{' '}
                          · Tx:{' '}
                          <strong className="font-mono text-slate-900">
                            {req.disputedTxId || '—'}
                          </strong>{' '}
                          · Disputed Amount:{' '}
                          <strong className="font-mono tabular-nums text-rose-800">
                            {amt.toLocaleString()} EMR
                          </strong>
                        </p>

                        <p className="text-[11px] font-mono text-slate-600">
                          {req.bankDocId ? `Account ${req.bankDocId}` : ''}
                          {req.cardNetwork && req.cardLast4
                            ? ` · ${req.cardNetwork} •••• ${req.cardLast4}`
                            : ''}
                          {req.merchantName || linkedMerchant?.businessName
                            ? ` · Merchant: ${req.merchantName || linkedMerchant?.businessName}`
                            : ''}
                          {linkedMerchant?.fraudFlagged ? ' · [MERCHANT FLAGGED AS FRAUD]' : ''}
                        </p>

                        {req.reason && (
                          <p className="text-xs text-slate-700">
                            <span className="font-semibold text-slate-900">Reason:</span>{' '}
                            {req.reason}
                          </p>
                        )}

                        {req.fraudProof && (
                          <div className="bg-white border border-rose-200/80 rounded-lg px-3 py-2 text-xs text-slate-800">
                            <span className="font-semibold text-rose-800">
                              Proof of Fraud / Non-User Transaction:{' '}
                            </span>
                            {req.fraudProof}
                          </div>
                        )}

                        <p className="text-[11px] text-slate-500">
                          Filed by: <span className="font-mono">{req.madeByMark}</span>
                          {req.approvedByMark && req.status !== 'Pending'
                            ? ` · Reviewed by: ${req.approvedByMark}`
                            : ''}
                        </p>
                      </div>

                      {isPending && canApproveBranchTransfers && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => void handleApproveFraudRefund(req, false)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Approve Refund</span>
                          </button>
                          {linkedMerchant && !linkedMerchant.fraudFlagged && (
                            <button
                              type="button"
                              disabled={busyId === req.id}
                              onClick={() => void handleApproveFraudRefund(req, true)}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-white bg-rose-700 rounded-lg hover:bg-rose-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Flag className="w-3.5 h-3.5" />
                              <span>Refund &amp; Flag Fraud</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            onClick={() => void handleDeclineFraudDispute(req)}
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Decline</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2C: DEPOSIT VERIFICATION TRACKER & MISMATCH AUDITS */}
      {showAudits && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Deposit Verification Tracker &amp; Mismatch Audits
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {visibleDepositChecks.length} record{visibleDepositChecks.length === 1 ? '' : 's'}
            </span>
          </div>

          <p className="text-xs text-slate-600">
            Tracks tagged chest deposits from <strong>Left to Check</strong> through <strong>In Safe</strong>. If a Deposit Checker finds a mismatch twice after a blind recount, the deposit is automatically reversed and both the <strong>Depositor</strong> and the <strong>Bank Teller</strong> must explain whether there was a counting error, entry mistake, or package issue.
          </p>

          {visibleDepositChecks.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No tagged deposits or mismatch audits recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {visibleDepositChecks.map((dc) => {
                const cz = citizens.find((c) => c.docId === dc.citizenDocId);
                const st = dc.verificationStatus || 'PendingCheck';
                const isPending = st === 'PendingCheck';
                const isRecheck = st === 'RecheckRequired';
                const isVerified = st === 'Verified';
                const isReversed = st === 'ReversedMismatch';
                const isClosed = st === 'Closed';
                const showAuditBoxes =
                  isReversed ||
                  isClosed ||
                  Boolean(dc.depositorResponse) ||
                  Boolean(dc.tellerResponse);
                const revealExpectedBreakdown =
                  isVerified || isReversed || isClosed;
                const canDepositorReply =
                  (!isGovMode || Boolean(scopedCitizenDocId)) &&
                  st === 'ReversedMismatch';
                const canTellerReply =
                  isGovMode && st === 'ReversedMismatch';
                const statusBadgeLabel =
                  isPending
                    ? 'Left to Check'
                    : isRecheck
                    ? 'To Be Rechecked (Attempt #2)'
                    : isVerified
                    ? 'Verified · In Safe'
                    : isReversed
                    ? 'Reversed · Mismatch Audit'
                    : 'Closed';
                return (
                  <div
                    key={dc.id}
                    className={`border rounded-xl p-4 space-y-3 ${
                      isReversed
                        ? 'bg-red-50/50 border-red-200'
                        : isRecheck
                        ? 'bg-amber-50/50 border-amber-200'
                        : isPending
                        ? 'bg-blue-50/40 border-blue-200'
                        : isVerified
                        ? 'bg-emerald-50/40 border-emerald-200'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="font-bold text-slate-900">
                            {dc.depositTxId || dc.docId}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-700">{dc.docId}</span>
                          <span className="text-slate-400">·</span>
                          <span className="text-blue-700 font-semibold">{dc.bankDocId}</span>
                          {dc.branchCode && (
                            <>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600">{dc.branchCode}</span>
                            </>
                          )}
                          <span className="text-slate-400">·</span>
                          <span
                            className={`font-sans text-[11px] font-semibold ${
                              isReversed
                                ? 'text-red-700'
                                : isRecheck
                                ? 'text-amber-700'
                                : isPending
                                ? 'text-blue-700'
                                : isVerified || isClosed
                                ? 'text-emerald-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {statusBadgeLabel}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700">
                          Depositor:{' '}
                          <strong className="font-mono text-slate-900">
                            {cz ? `${cz.username} (${dc.citizenDocId})` : dc.citizenDocId}
                          </strong>{' '}
                          · {isReversed ? 'Credited Before Reversal' : 'Credited'}:{' '}
                          <strong className="font-mono text-slate-900">
                            {dc.creditedEmr && dc.creditedEmr > 0
                              ? `${dc.creditedEmr.toLocaleString()} EMR`
                              : `${formatMat(dc.creditedMatIon ?? 0)}`}
                          </strong>
                          {dc.reversalTxId ? ` · Reversal Tx: ${dc.reversalTxId}` : ''}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          Teller: {dc.madeByMark || '—'} · Checker: {dc.approvedByMark || '—'} · Chest: {dc.chestStatus || 'InChest'} · Mismatches: {dc.mismatchAttempts ?? 0}
                          {dc.boxUsed ? ' · Boxed (>1 stack)' : ' · Single Tag'}
                        </p>
                        {revealExpectedBreakdown && dc.expectedCountsSummary && (
                          <p className="text-[11px] text-slate-600">
                            <span className="font-semibold">Teller Tagged Count:</span>{' '}
                            {dc.expectedCountsSummary}
                          </p>
                        )}
                        {dc.counted1Summary && (
                          <p className="text-[11px] text-slate-600">
                            <span className="font-semibold">Checker 1st Count:</span>{' '}
                            {dc.counted1Summary}
                          </p>
                        )}
                        {dc.counted2Summary && (
                          <p className="text-[11px] text-slate-600">
                            <span className="font-semibold">Checker 2nd Count:</span>{' '}
                            {dc.counted2Summary}
                          </p>
                        )}
                      </div>

                      {isGovMode &&
                        dc.verificationStatus === 'ReversedMismatch' &&
                        dc.depositorCheckStatus === 'Responded' &&
                        dc.tellerCheckStatus === 'Responded' && (
                          <button
                            type="button"
                            disabled={busyId === dc.id}
                            onClick={() => void handleCloseDepositAudit(dc)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Mark Audit Closed</span>
                          </button>
                        )}
                    </div>

                    {showAuditBoxes && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        {/* Depositor Check Box */}
                        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              1. Depositor Response
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                dc.depositorCheckStatus === 'Responded'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {dc.depositorCheckStatus || 'Pending'}
                            </span>
                          </div>
                          {dc.depositorResponse && (
                            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-2">
                              {dc.depositorResponse}
                            </p>
                          )}
                          {canDepositorReply && (
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={auditDrafts[`dep_${dc.id}`] || ''}
                                onChange={(e) =>
                                  setAuditDrafts((prev) => ({
                                    ...prev,
                                    [`dep_${dc.id}`]: e.target.value,
                                  }))
                                }
                                placeholder="Explain exact items handed to teller..."
                                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                              />
                              <button
                                type="button"
                                disabled={busyId === dc.id}
                                onClick={() => void handleSubmitDepositorAuditResponse(dc)}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                Submit
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Bank Teller Check Box */}
                        <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              2. Bank Teller Response
                            </span>
                            <span
                              className={`text-[11px] font-semibold ${
                                dc.tellerCheckStatus === 'Responded'
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {dc.tellerCheckStatus || 'Pending'}
                            </span>
                          </div>
                          {dc.tellerResponse && (
                            <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-2">
                              {dc.tellerResponse}
                            </p>
                          )}
                          {canTellerReply && (
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={auditDrafts[`tel_${dc.id}`] || ''}
                                onChange={(e) =>
                                  setAuditDrafts((prev) => ({
                                    ...prev,
                                    [`tel_${dc.id}`]: e.target.value,
                                  }))
                                }
                                placeholder="Teller counter check / tag note..."
                                className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                              />
                              <button
                                type="button"
                                disabled={busyId === dc.id}
                                onClick={() => void handleSubmitTellerAuditResponse(dc)}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-50 cursor-pointer shrink-0"
                              >
                                Submit
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: BIG PAYMENT & BANKING ALERTS */}
      {showAlerts && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Big Payment &amp; Account Activity Alerts
              </h3>
            </div>
            {unreadAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark All Read ({unreadAlerts.length})</span>
              </button>
            )}
          </div>

          {visibleAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No banking alerts yet. Big UPI payments, large withdrawals/deposits, card charges, branch transfers, and limit changes appear here automatically.
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleAlerts.map((alert) => {
                const cz = citizens.find((c) => c.docId === alert.citizenDocId);
                const isHigh = alert.severity === 'high' || alert.alertType === 'BigPayment';
                const isWarn = alert.severity === 'warning';
                return (
                  <div
                    key={alert.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-start justify-between gap-3 ${
                      !alert.read
                        ? isHigh
                          ? 'bg-red-50/70 border-red-200'
                          : isWarn
                          ? 'bg-amber-50/70 border-amber-200'
                          : 'bg-blue-50/50 border-blue-200'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 shrink-0">
                        {isHigh ? (
                          <ShieldAlert className="w-4 h-4 text-red-700" />
                        ) : isWarn ? (
                          <AlertTriangle className="w-4 h-4 text-amber-700" />
                        ) : (
                          <Bell className="w-4 h-4 text-blue-700" />
                        )}
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-700">
                            {alert.docId}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              isHigh
                                ? 'text-red-700'
                                : isWarn
                                ? 'text-amber-700'
                                : 'text-blue-700'
                            }`}
                          >
                            {alert.alertType === 'BigPayment'
                              ? 'BIG PAYMENT ALERT'
                              : alert.alertType === 'OtpPin'
                              ? 'ONE-TIME PIN'
                              : alert.alertType === 'Withdrawal'
                              ? 'WITHDRAWAL'
                              : alert.alertType === 'Deposit'
                              ? 'DEPOSIT'
                              : alert.alertType === 'Transfer'
                              ? 'TRANSFER / UPI'
                              : alert.alertType === 'Security'
                              ? 'SECURITY UPDATE'
                              : alert.alertType === 'Bill'
                              ? 'BILL / TAX'
                              : alert.alertType === 'Transit'
                              ? 'TRANSIT / CIVIC'
                              : alert.alertType === 'Account'
                              ? 'ACCOUNT UPDATE'
                              : alert.alertType === 'AgentAccess'
                              ? 'AGENT ACCESS CODE'
                              : alert.alertType === 'CardReward'
                              ? 'CARD REWARD'
                              : alert.alertType === 'WithdrawalCode'
                              ? 'APP CODE SENT'
                              : alert.alertType === 'BranchChange'
                              ? 'BRANCH UPDATE'
                              : alert.alertType === 'LimitChange'
                              ? 'LIMIT UPDATED'
                              : alert.alertType === 'FraudDispute'
                              ? 'FRAUD DISPUTE'
                              : alert.alertType === 'InterestPayout'
                              ? 'INTEREST CREDITED'
                              : alert.alertType === 'PaymentRequest'
                              ? 'PAYMENT REQUEST'
                              : alert.alertType === 'DepositMismatch'
                              ? 'DEPOSIT MISMATCH'
                              : 'CARD ACTIVITY'}
                          </span>
                          {!alert.read && (
                            <span className="text-[10px] font-mono font-bold text-blue-700">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900">
                          {alert.title || 'Banking Notification'}
                        </p>
                        <p className="text-xs text-slate-700">{alert.message}</p>
                        {(() => {
                          const code = extractVerificationCode(alert.message || '');
                          if (!code) return null;
                          return (
                            <div className="pt-1 flex items-center gap-2">
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-300 font-mono text-xs font-bold tracking-[0.12em] sm:tracking-[0.2em] text-amber-950 break-all">
                                <KeyRound className="w-3 h-3 text-amber-700" />
                                {code}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(code);
                                  notify(`Copied code ${code}`, 'success');
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-50 cursor-pointer"
                              >
                                <Copy className="w-3 h-3" />
                                Copy Code
                              </button>
                            </div>
                          );
                        })()}
                        <p className="text-[11px] font-mono text-slate-500">
                          {alert.bankDocId ? `${alert.bankDocId}` : ''}
                          {cz ? ` · ${cz.username} (${cz.docId})` : alert.citizenDocId ? ` · ${alert.citizenDocId}` : ''}
                          {alert.branchCode ? ` · ${alert.branchCode}` : ''}
                          {alert.amountEmr !== undefined && alert.amountEmr > 0
                            ? ` · ${alert.amountEmr.toLocaleString()} EMR`
                            : ''}
                        </p>
                      </div>
                    </div>

                    {!alert.read && (
                      <button
                        type="button"
                        disabled={busyId === alert.id}
                        onClick={() => void handleMarkAlertRead(alert)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Mark Read
                      </button>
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
