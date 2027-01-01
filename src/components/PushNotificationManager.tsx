import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  Check,
  Copy,
  CreditCard,
  KeyRound,
  Landmark,
  MessageSquare,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Train,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  dispatchPushAlert,
  formatTxPushAlert,
  InAppPushBannerItem,
  mapAlertTypeToCategory,
  PushAlertCategory,
  subscribeInAppPushBanners,
} from '../lib/pushAlerts';
import { formatMat } from '../lib/currency';

const CATEGORY_STYLE: Record<
  PushAlertCategory,
  { badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  otp_pin: { badge: 'bg-amber-600 text-white', icon: KeyRound },
  withdrawal: { badge: 'bg-red-600 text-white', icon: Landmark },
  deposit: { badge: 'bg-emerald-700 text-white', icon: Landmark },
  upi_transfer: { badge: 'bg-blue-700 text-white', icon: ArrowRightLeft },
  cards_pos: { badge: 'bg-indigo-700 text-white', icon: CreditCard },
  requests_codes: { badge: 'bg-amber-700 text-white', icon: ShieldAlert },
  bills_taxes: { badge: 'bg-teal-700 text-white', icon: Receipt },
  security_account: { badge: 'bg-slate-800 text-white', icon: ShieldCheck },
  transit_gov: { badge: 'bg-sky-700 text-white', icon: Train },
  messages: { badge: 'bg-emerald-700 text-white', icon: MessageSquare },
};

export function PushNotificationManager() {
  const {
    activeCitizen,
    bankAccounts,
    bankAlerts,
    bankRequests,
    bankCards,
    bills,
    passes,
    approvals,
    plots,
    messages,
    messageGroups,
  } = useCivic();

  const [banners, setBanners] = useState<InAppPushBannerItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const myCitizenId = activeCitizen?.docId || '';
  const myBankIds = useMemo(
    () =>
      new Set(
        myCitizenId
          ? bankAccounts
              .filter((b) => b.citizenDocId === myCitizenId)
              .map((b) => b.id)
          : []
      ),
    [bankAccounts, myCitizenId]
  );

  // Subscribe to in-app push banner event bus
  useEffect(() => {
    return subscribeInAppPushBanners((item) => {
      setBanners((prev) => {
        if (item.dedupeKey && prev.some((p) => p.dedupeKey === item.dedupeKey)) {
          return prev;
        }
        return [item, ...prev].slice(0, 4);
      });
    });
  }, []);

  // Auto-dismiss timers (22s for OTP/auth code alerts so users have time to read/copy, 9s otherwise)
  useEffect(() => {
    if (banners.length === 0) return;
    const timers = banners.map((b) => {
      const ttl = b.code || b.severity === 'high' ? 22000 : 9000;
      const elapsed = Date.now() - b.timestamp;
      const remaining = Math.max(500, ttl - elapsed);
      return window.setTimeout(() => {
        setBanners((prev) => prev.filter((item) => item.id !== b.id));
      }, remaining);
    });
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [banners]);

  // Live Firestore watcher refs (seeded on citizen login so history never spams)
  const seededForRef = useRef<string>('');
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const seenTxIdsRef = useRef<Set<string>>(new Set());
  const seenRequestSigRef = useRef<Map<string, string>>(new Map());
  const seenCardSigRef = useRef<Map<string, string>>(new Map());
  const seenBillIdsRef = useRef<Set<string>>(new Set());
  const seenPassSigRef = useRef<Map<string, string>>(new Map());
  const seenApprovalSigRef = useRef<Map<string, string>>(new Map());
  const seenPlotSigRef = useRef<Map<string, string>>(new Map());
  const seenCivicRecordCountRef = useRef<number>(0);
  const seenMessageIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!myCitizenId || !activeCitizen) {
      seededForRef.current = '';
      return;
    }

    const myAlerts = bankAlerts.filter((a) => a.citizenDocId === myCitizenId);
    const myBanks = bankAccounts.filter((b) => b.citizenDocId === myCitizenId);
    const myRequests = bankRequests.filter((r) => r.citizenDocId === myCitizenId);
    const myCards = bankCards.filter((c) => c.citizenDocId === myCitizenId);
    const myBills = bills.filter(
      (b) =>
        b.buyerCitizenDocId === myCitizenId || b.sellerCitizenDocId === myCitizenId
    );
    const myPasses = passes.filter((p) => p.citizenDocId === myCitizenId);
    const myApprovals = approvals.filter((a) => a.citizenDocId === myCitizenId);
    const myPlots = plots.filter((p) => p.citizenDocId === myCitizenId);
    const myCivicRecords = activeCitizen.civicRecords || [];

    if (seededForRef.current !== myCitizenId) {
      seededForRef.current = myCitizenId;
      seenAlertIdsRef.current = new Set(myAlerts.map((a) => a.id));
      seenTxIdsRef.current = new Set(
        myBanks.flatMap((b) => (b.transactions || []).map((t) => `${b.id}:${t.id}`))
      );
      seenRequestSigRef.current = new Map(
        myRequests.map((r) => [r.id, `${r.status}|${r.verificationCode || ''}`])
      );
      seenCardSigRef.current = new Map(
        myCards.map((c) => [c.id, `${c.status}|${c.quickPayEnabled ? '1' : '0'}`])
      );
      seenBillIdsRef.current = new Set(myBills.map((b) => b.id));
      seenPassSigRef.current = new Map(
        myPasses.map((p) => [p.id, `${p.status}|${p.readyForUse === false ? '0' : '1'}`])
      );
      seenApprovalSigRef.current = new Map(
        myApprovals.map((a) => [a.id, `${a.status}`])
      );
      seenPlotSigRef.current = new Map(
        myPlots.map((p) => [p.id, `${p.approvalStatus || ''}|${p.citizenDocId || ''}`])
      );
      seenCivicRecordCountRef.current = myCivicRecords.length;
      seenMessageIdsRef.current = new Set(messages.map((m) => m.id));
      return;
    }

    // 1. Bank Alerts (includes OTP, Security, Withdrawal/Deposit, Branch changes, Disputes, etc.)
    for (const a of myAlerts) {
      if (seenAlertIdsRef.current.has(a.id)) continue;
      seenAlertIdsRef.current.add(a.id);
      if (a.read) continue;
      dispatchPushAlert({
        dedupeKey: `alert:${a.id}`,
        category: mapAlertTypeToCategory(a.alertType),
        severity: a.severity || 'info',
        title: a.title || a.alertType || 'Civic Alert',
        message: a.message || 'New account alert received.',
        amountEmr: a.amountEmr,
      });
    }

    // 2. Bank Transactions (every single transaction type!)
    for (const bank of myBanks) {
      if (!myBankIds.has(bank.id)) continue;
      for (const tx of bank.transactions || []) {
        const key = `${bank.id}:${tx.id}`;
        if (seenTxIdsRef.current.has(key)) continue;
        seenTxIdsRef.current.add(key);
        const formatted = formatTxPushAlert(tx, bank, activeCitizen);
        dispatchPushAlert({
          dedupeKey: `tx:${key}`,
          category: formatted.category,
          severity: formatted.severity,
          title: formatted.title,
          message: formatted.message,
          amountEmr: formatted.amountEmr,
        });
      }
    }

    // 3. Bank Requests & Auth Codes
    for (const req of myRequests) {
      const sig = `${req.status}|${req.verificationCode || ''}`;
      const prevSig = seenRequestSigRef.current.get(req.id);
      if (prevSig === sig) continue;
      seenRequestSigRef.current.set(req.id, sig);

      if (
        req.requestType === 'WithdrawalCode' &&
        req.status === 'Pending' &&
        req.verificationCode
      ) {
        const amt = req.requestedAmountEmr
          ? `${formatMat(req.requestedAmountEmr)} EMR`
          : req.requestedAmountIon
            ? `${formatMat(req.requestedAmountIon)} ION`
            : 'cash withdrawal';
        dispatchPushAlert({
          dedupeKey: `req:${req.id}:${sig}`,
          category: 'requests_codes',
          severity: 'high',
          title: 'Withdrawal Authorization Code',
          message: `Use code ${req.verificationCode} to authorize withdrawal of ${amt}${req.branchCode ? ` at ${req.branchCode}` : ''}.`,
          code: req.verificationCode,
          amountEmr: req.requestedAmountEmr,
        });
      } else if (
        req.requestType === 'AgentAccess' &&
        req.status === 'Pending' &&
        req.verificationCode
      ) {
        dispatchPushAlert({
          dedupeKey: `req:${req.id}:${sig}`,
          category: 'requests_codes',
          severity: 'high',
          title: 'Agent Access Verification Code',
          message: `Use code ${req.verificationCode} to authorize agent access${req.madeByMark ? ` for ${req.madeByMark}` : ''}.`,
          code: req.verificationCode,
        });
      } else if (req.requestType === 'BranchTransfer' && prevSig) {
        dispatchPushAlert({
          dedupeKey: `req:${req.id}:${sig}`,
          category: 'requests_codes',
          severity: req.status === 'Approved' ? 'info' : 'warning',
          title: `Branch Transfer ${req.status}`,
          message: `Transfer request ${req.docId} to ${req.toBranchName || req.toBranchCode || 'branch'} is now ${req.status}.`,
        });
      } else if (req.requestType === 'FraudDispute' && prevSig) {
        dispatchPushAlert({
          dedupeKey: `req:${req.id}:${sig}`,
          category: 'requests_codes',
          severity: req.status === 'Approved' ? 'info' : 'warning',
          title: `Fraud Dispute ${req.status}`,
          message: `Dispute ${req.docId}${req.merchantName ? ` (${req.merchantName})` : ''} marked ${req.status}.`,
        });
      }
    }

    // 4. Cards issued or frozen/unfrozen
    for (const card of myCards) {
      const sig = `${card.status}|${card.quickPayEnabled ? '1' : '0'}`;
      const prevSig = seenCardSigRef.current.get(card.id);
      if (prevSig === sig) continue;
      seenCardSigRef.current.set(card.id, sig);
      if (!prevSig) {
        dispatchPushAlert({
          dedupeKey: `card:${card.id}:new`,
          category: 'cards_pos',
          severity: 'info',
          title: `New ${card.cardNetwork || ''} ${card.cardType || 'Card'} Issued`,
          message: `Card ••${card.cardLast4 || '----'} is now linked to ${card.bankDocId || 'your bank account'}.`,
        });
      } else {
        dispatchPushAlert({
          dedupeKey: `card:${card.id}:${sig}`,
          category: 'cards_pos',
          severity: card.status === 'Frozen' ? 'warning' : 'info',
          title: `Card ••${card.cardLast4 || '----'} Updated`,
          message: `Status: ${card.status}. Quick Pay is ${card.quickPayEnabled ? 'ON' : 'OFF'}.`,
        });
      }
    }

    // 5. Itemized Bills
    for (const bill of myBills) {
      if (seenBillIdsRef.current.has(bill.id)) continue;
      seenBillIdsRef.current.add(bill.id);
      const isSeller = bill.sellerCitizenDocId === myCitizenId;
      dispatchPushAlert({
        dedupeKey: `bill:${bill.id}`,
        category: 'bills_taxes',
        severity: 'info',
        title: isSeller ? `Bill Created · ${bill.docId}` : `Purchase Bill · ${bill.docId}`,
        message: `${formatMat(bill.totalEmr)} EMR (${bill.paymentMode}) · ${bill.items.length} item${bill.items.length === 1 ? '' : 's'}${bill.sellerName ? ` at ${bill.sellerName}` : ''}.`,
        amountEmr: bill.totalEmr,
      });
    }

    // 6. Transit Passes
    for (const pass of myPasses) {
      const sig = `${pass.status}|${pass.readyForUse === false ? '0' : '1'}`;
      const prevSig = seenPassSigRef.current.get(pass.id);
      if (prevSig === sig) continue;
      seenPassSigRef.current.set(pass.id, sig);
      dispatchPushAlert({
        dedupeKey: `pass:${pass.id}:${sig}`,
        category: 'transit_gov',
        severity:
          pass.status === 'Revoked' || pass.status === 'Declined' || pass.status === 'Suspended'
            ? 'warning'
            : 'info',
        title: !prevSig ? `New Transit Pass · ${pass.docId}` : `Pass ${pass.docId} · ${pass.status}`,
        message: `${pass.mode.toUpperCase()} pass (${pass.kind}) status is ${pass.status}${pass.readyForUse === false ? ' (Emergency Hold)' : ''}.`,
      });
    }

    // 7. Gov Approvals
    for (const apr of myApprovals) {
      const sig = `${apr.status}`;
      const prevSig = seenApprovalSigRef.current.get(apr.id);
      if (prevSig === sig) continue;
      seenApprovalSigRef.current.set(apr.id, sig);
      if (prevSig) {
        dispatchPushAlert({
          dedupeKey: `apr:${apr.id}:${sig}`,
          category: 'transit_gov',
          severity: apr.status === 'Declined' ? 'warning' : 'info',
          title: `Gov Approval ${apr.status}`,
          message: `${apr.docType} (${apr.targetDocId}): ${apr.summary || apr.status}.`,
        });
      }
    }

    // 8. Property / Plots
    for (const plot of myPlots) {
      const sig = `${plot.approvalStatus || ''}|${plot.citizenDocId || ''}`;
      const prevSig = seenPlotSigRef.current.get(plot.id);
      if (prevSig === sig) continue;
      seenPlotSigRef.current.set(plot.id, sig);
      dispatchPushAlert({
        dedupeKey: `plot:${plot.id}:${sig}`,
        category: 'transit_gov',
        severity: 'info',
        title: `Property Update · ${plot.docId}`,
        message: `${plot.name || plot.docId} (${plot.areaCode}) status: ${plot.approvalStatus || 'Registered'}.`,
      });
    }

    // 9. Civic Records (Bans / Clearances / Warnings)
    if (myCivicRecords.length > seenCivicRecordCountRef.current) {
      const newRecs = myCivicRecords.slice(seenCivicRecordCountRef.current);
      seenCivicRecordCountRef.current = myCivicRecords.length;
      for (const rec of newRecs) {
        dispatchPushAlert({
          dedupeKey: `civic:${rec.docId}`,
          category: 'transit_gov',
          severity: rec.type === 'Ban' ? 'high' : rec.type === 'Warning' ? 'warning' : 'info',
          title: `Civic Record: ${rec.type}`,
          message: `${rec.reason || rec.type}${rec.madeByMark ? ` (by ${rec.madeByMark})` : ''}.`,
        });
      }
    }

    // 10. Direct & Group Messages (App Message Banner + Web/OS Notification)
    const myCzUpper = myCitizenId.trim().toUpperCase();
    for (const m of messages) {
      if (seenMessageIdsRef.current.has(m.id)) continue;
      seenMessageIdsRef.current.add(m.id);
      const senderUpper = (m.senderCitizenDocId || '').trim().toUpperCase();
      if (!senderUpper || senderUpper === myCzUpper) continue;
      const deletedFor = (m.deletedForCitizenDocIds || []).map((x) =>
        (x || '').trim().toUpperCase()
      );
      if (deletedFor.includes(myCzUpper)) continue;
      const readBy = (m.readByCitizenDocIds || []).map((x) =>
        (x || '').trim().toUpperCase()
      );
      if (m.threadType === 'group' ? readBy.includes(myCzUpper) : m.readByRecipient) {
        continue;
      }
      const group =
        m.threadType === 'group' && m.groupId
          ? messageGroups.find((g) => g.groupId === m.groupId)
          : undefined;
      const senderLabel = m.senderUsername || m.senderCitizenDocId || 'Citizen';
      const title = group ? `${senderLabel} · ${group.name}` : `Message from ${senderLabel}`;
      let body = 'New message';
      if (m.encrypted) {
        body =
          m.kind === 'photo'
            ? m.encryptionLabel === 'Using Encryption+'
              ? 'Sent an encrypted+ photo'
              : 'Sent an encrypted photo'
            : m.encryptionLabel === 'Using Encryption+'
              ? 'New encrypted+ message'
              : 'New encrypted message';
      } else if (m.kind === 'photo') {
        body = m.photoInfo?.fileName ? `Sent photo: ${m.photoInfo.fileName}` : 'Sent a photo';
      } else if (m.kind === 'share' && m.sharedItem) {
        body = `Shared ${m.sharedItem.docId}${m.sharedItem.title ? ` · ${m.sharedItem.title}` : ''}`;
      } else if (m.kind === 'tx_receipt' && m.txInfo) {
        body =
          m.txInfo.currency === 'MAT'
            ? `Payment receipt: ${(m.txInfo.amountIon ?? 0).toFixed(1)} ION`
            : `Payment receipt: ${(m.txInfo.amountEmr ?? 0).toLocaleString()} EMR`;
      } else if (m.text) {
        body = m.text.slice(0, 140);
      }
      dispatchPushAlert({
        dedupeKey: `msg:${m.id}`,
        category: 'messages',
        severity: 'info',
        title,
        message: body,
      });
    }
  }, [
    myCitizenId,
    activeCitizen,
    bankAlerts,
    bankAccounts,
    bankRequests,
    bankCards,
    bills,
    passes,
    approvals,
    plots,
    messages,
    messageGroups,
    myBankIds,
  ]);

  if (banners.length === 0) return null;

  const handleCopyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  return (
    <div
      className="fixed top-3 right-3 left-3 sm:left-auto sm:w-96 z-[70] flex flex-col gap-2 pointer-events-none"
      aria-live="assertive"
      aria-label="Push Notifications"
    >
      {banners.map((item) => {
        const meta = CATEGORY_STYLE[item.category] || {
          badge: 'bg-slate-800 text-white',
          icon: Bell,
        };
        const Icon = item.severity === 'high' && !item.code ? AlertTriangle : meta.icon;
        const borderClass =
          item.severity === 'high'
            ? 'border-amber-400 ring-1 ring-amber-200'
            : item.severity === 'warning'
              ? 'border-amber-300'
              : 'border-slate-200';

        return (
          <div
            key={item.id}
            className={`pointer-events-auto bg-white/95 backdrop-blur-sm border ${borderClass} rounded-2xl shadow-xl p-3.5 flex items-start gap-3`}
          >
            <div
              className={`w-8 h-8 rounded-xl ${meta.badge} flex items-center justify-center shrink-0 mt-0.5`}
            >
              <Icon className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-bold text-slate-900 leading-snug">
                  {item.title}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    setBanners((prev) => prev.filter((b) => b.id !== item.id))
                  }
                  className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed break-words">
                {item.message}
              </p>
              {item.code && (
                <div className="mt-2 flex items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  <span className="font-mono text-sm font-bold tracking-[0.12em] sm:tracking-[0.22em] text-amber-950 break-all">
                    {item.code}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode(item.id, item.code!)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold bg-amber-700 text-white rounded-md hover:bg-amber-800 cursor-pointer"
                  >
                    {copiedId === item.id ? (
                      <>
                        <Check className="w-3 h-3" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Code
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
