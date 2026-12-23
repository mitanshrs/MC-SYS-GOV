import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Dices,
  Gift,
  Percent,
  Plus,
  Sparkles,
  Store,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  CardRewardRule,
  CardTierDef,
  CardTierFixedReward,
  FinanceRecord,
} from '../types/civic';
import {
  DEFAULT_CASHBACK_PAYOUT_DAYS,
  calculateMastercardGambleOdds,
  claimFixedTierRewardForCard,
  formatCashbackCountdown,
  getEffectiveCardTiers,
  getEffectiveRewardRules,
  getEffectiveTierRewards,
  getEligibleGambleTransactionsForCard,
  getEligibleTierRewardsForCard,
  getTierBadgeClasses,
  isMastercard,
  isVisaOrMastercard,
  payoutSingleCashbackRecord,
  processDueCardCashbacks,
  recordMastercardGambleOutcome,
  resolveCardTier,
  rollMastercardGamble,
} from '../lib/cardRewards';

export type RewardsPanelTab = 'cashback' | 'tiers' | 'gamble';

interface CardRewardsAndGamblePanelProps {
  activeBank: FinanceRecord;
  activeBankCards: FinanceRecord[];
  canManageRewards: boolean;
  isGovTeller: boolean;
  actorMark: string;
  focusTab?: RewardsPanelTab;
  focusCardId?: string;
  focusNonce?: number;
}

const TIER_COLORS: Array<NonNullable<CardTierDef['colorHint']>> = [
  'slate',
  'sky',
  'amber',
  'emerald',
  'violet',
  'rose',
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  // 0° = 12 o'clock (top), clockwise
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArcSlice(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): string {
  const sweep = endDeg - startDeg;
  if (sweep >= 359.99) {
    return [
      `M ${cx} ${cy - r}`,
      `A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r}`,
      'Z',
    ].join(' ');
  }
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = sweep > 180 ? 1 : 0;
  return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
}

export function CardRewardsAndGamblePanel({
  activeBank,
  activeBankCards,
  canManageRewards,
  isGovTeller,
  actorMark,
  focusTab,
  focusCardId,
  focusNonce,
}: CardRewardsAndGamblePanelProps) {
  const {
    registry,
    merchants,
    bankAccounts,
    cardCashbacks,
    cardGambles,
    updateRegistrySettings,
    upsertDoc,
    notify,
  } = useCivic();

  const [tab, setTab] = useState<RewardsPanelTab>('cashback');
  const [busy, setBusy] = useState(false);

  // Sync external jump (e.g. clicking "Gamble Wheel" on a Mastercard card)
  useEffect(() => {
    if (focusTab) setTab(focusTab);
  }, [focusTab, focusNonce]);

  const tiers = useMemo(() => getEffectiveCardTiers(registry), [registry]);
  const rewardRules = useMemo(() => getEffectiveRewardRules(registry), [registry]);
  const tierRewards = useMemo(() => getEffectiveTierRewards(registry), [registry]);

  const vmCards = useMemo(
    () => activeBankCards.filter((c) => isVisaOrMastercard(c)),
    [activeBankCards]
  );
  const mcCards = useMemo(
    () => activeBankCards.filter((c) => isMastercard(c)),
    [activeBankCards]
  );

  // Cashback list for active bank (or all when teller inspects)
  const bankCashbacks = useMemo(() => {
    return cardCashbacks
      .filter(
        (c) =>
          c.bankAccountId === activeBank.id ||
          c.bankDocId === activeBank.docId
      )
      .sort((a, b) => (b.earnedAt || '').localeCompare(a.earnedAt || ''));
  }, [cardCashbacks, activeBank.id, activeBank.docId]);

  const pendingCashbacks = useMemo(
    () => bankCashbacks.filter((c) => c.status === 'Pending'),
    [bankCashbacks]
  );
  const paidCashbacks = useMemo(
    () => bankCashbacks.filter((c) => c.status === 'Paid'),
    [bankCashbacks]
  );
  const pendingTotalEmr = useMemo(
    () =>
      Number(
        pendingCashbacks
          .reduce((sum, c) => sum + (c.rewardAmountEmr ?? 0), 0)
          .toFixed(2)
      ),
    [pendingCashbacks]
  );
  const dueNowCount = useMemo(
    () =>
      pendingCashbacks.filter((c) => {
        const ms = c.payoutDueAt ? Date.parse(c.payoutDueAt) : NaN;
        return Number.isFinite(ms) && ms <= Date.now();
      }).length,
    [pendingCashbacks]
  );

  // Auto-process any due 7-day cashbacks once per bank session
  const autoProcessedRef = useRef<string>('');
  useEffect(() => {
    const dueIds = bankCashbacks
      .filter((c) => {
        if (c.status !== 'Pending') return false;
        const ms = c.payoutDueAt ? Date.parse(c.payoutDueAt) : NaN;
        return Number.isFinite(ms) && ms <= Date.now();
      })
      .map((c) => c.id)
      .join(',');
    if (!dueIds) return;
    const key = `${activeBank.id}:${dueIds}`;
    if (autoProcessedRef.current === key) return;
    autoProcessedRef.current = key;
    void processDueCardCashbacks({
      upsertDoc,
      cashbacks: bankCashbacks,
      bankAccounts,
      actorMark: 'AUTO-7D-CASHBACK',
    }).then((res) => {
      if (res.paidCount > 0) {
        notify(
          `Auto-paid ${res.paidCount} due cashback reward(s) (+${res.totalPaidEmr.toLocaleString()} EMR)!`,
          'success'
        );
      }
    });
  }, [activeBank.id, bankCashbacks, bankAccounts, upsertDoc, notify]);

  // ============================================================================
  // Management Forms: Tiers, Cashback Rules, Fixed Tier Rewards
  // ============================================================================
  const [newTierName, setNewTierName] = useState('');
  const [newTierRank, setNewTierRank] = useState<number>(() =>
    Math.max(1, ...tiers.map((t) => t.rank)) + 1
  );
  const [newTierColor, setNewTierColor] =
    useState<NonNullable<CardTierDef['colorHint']>>('amber');
  const [newTierDesc, setNewTierDesc] = useState('');
  const [newTierNets, setNewTierNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);

  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleNets, setNewRuleNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);
  const [newRuleMerchantDocId, setNewRuleMerchantDocId] = useState<string>('');
  const [newRuleMinSpend, setNewRuleMinSpend] = useState<number>(100);
  const [newRuleMinTierRank, setNewRuleMinTierRank] = useState<number>(0);
  const [newRuleCashbackPct, setNewRuleCashbackPct] = useState<number>(5);
  const [newRuleFixedBonus, setNewRuleFixedBonus] = useState<number>(0);
  const [newRuleMaxCap, setNewRuleMaxCap] = useState<number>(0);
  const [newRuleDelayDays, setNewRuleDelayDays] = useState<number>(
    DEFAULT_CASHBACK_PAYOUT_DAYS
  );

  const [newFixedTitle, setNewFixedTitle] = useState('');
  const [newFixedMinRank, setNewFixedMinRank] = useState<number>(
    tiers[1]?.rank ?? 2
  );
  const [newFixedNets, setNewFixedNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);
  const [newFixedBonusEmr, setNewFixedBonusEmr] = useState<number>(100);
  const [newFixedPerk, setNewFixedPerk] = useState('');

  const toggleNet = (
    list: ('Visa' | 'Mastercard')[],
    net: 'Visa' | 'Mastercard',
    setter: (next: ('Visa' | 'Mastercard')[]) => void
  ) => {
    if (list.includes(net)) {
      if (list.length === 1) return; // keep at least one
      setter(list.filter((n) => n !== net));
    } else {
      setter([...list, net]);
    }
  };

  const handleAddTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newTierName.trim()) return;
    setBusy(true);
    try {
      const id = `tier_${Date.now().toString(36)}`;
      const next: CardTierDef[] = [
        ...tiers,
        {
          id,
          name: newTierName.trim().slice(0, 40),
          rank: Math.max(1, Math.round(Number(newTierRank) || 1)),
          colorHint: newTierColor,
          description: newTierDesc.trim().slice(0, 120) || undefined,
          networks: newTierNets,
        },
      ].sort((a, b) => a.rank - b.rank);
      await updateRegistrySettings({ cardTiers: next });
      setNewTierName('');
      setNewTierDesc('');
      setNewTierRank(Math.max(1, ...next.map((t) => t.rank)) + 1);
      notify(`Added card tier "${newTierName.trim()}"`, 'success');
    } catch {
      notify('Could not save card tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTier = async (tierId: string) => {
    if (!canManageRewards || tiers.length <= 1) return;
    setBusy(true);
    try {
      const next = tiers.filter((t) => t.id !== tierId);
      await updateRegistrySettings({ cardTiers: next });
      notify('Card tier removed', 'info');
    } catch {
      notify('Could not remove card tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddRewardRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newRuleTitle.trim()) return;
    if ((Number(newRuleCashbackPct) || 0) <= 0 && (Number(newRuleFixedBonus) || 0) <= 0) {
      notify('Set a cashback % or fixed bonus EMR for the rule.', 'error');
      return;
    }
    setBusy(true);
    try {
      const rule: CardRewardRule = {
        id: `rule_${Date.now().toString(36)}`,
        title: newRuleTitle.trim().slice(0, 80),
        enabled: true,
        networks: newRuleNets,
        ...(newRuleMerchantDocId ? { merchantDocIds: [newRuleMerchantDocId] } : {}),
        ...(Number(newRuleMinSpend) > 0 ? { minSpendEmr: Number(newRuleMinSpend) } : {}),
        ...(Number(newRuleMinTierRank) > 0 ? { minTierRank: Math.round(Number(newRuleMinTierRank)) } : {}),
        ...(Number(newRuleCashbackPct) > 0 ? { cashbackPct: Math.min(100, Number(newRuleCashbackPct)) } : {}),
        ...(Number(newRuleFixedBonus) > 0 ? { fixedBonusEmr: Number(newRuleFixedBonus) } : {}),
        ...(Number(newRuleMaxCap) > 0 ? { maxCashbackEmr: Number(newRuleMaxCap) } : {}),
        payoutDelayDays: Math.min(30, Math.max(0, Math.round(Number(newRuleDelayDays) ?? 7))),
      };
      await updateRegistrySettings({ cardRewardRules: [rule, ...rewardRules] });
      setNewRuleTitle('');
      notify(`Added cashback rule "${rule.title}"`, 'success');
    } catch {
      notify('Could not save cashback rule.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (ruleId: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      const next = rewardRules.map((r) =>
        r.id === ruleId ? { ...r, enabled: !r.enabled } : r
      );
      await updateRegistrySettings({ cardRewardRules: next });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      await updateRegistrySettings({
        cardRewardRules: rewardRules.filter((r) => r.id !== ruleId),
      });
      notify('Cashback rule deleted', 'info');
    } finally {
      setBusy(false);
    }
  };

  const handleAddFixedReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newFixedTitle.trim()) return;
    setBusy(true);
    try {
      const item: CardTierFixedReward = {
        id: `frw_${Date.now().toString(36)}`,
        title: newFixedTitle.trim().slice(0, 80),
        minTierRank: Math.max(1, Math.round(Number(newFixedMinRank) || 1)),
        networks: newFixedNets,
        ...(Number(newFixedBonusEmr) > 0 ? { bonusEmr: Number(newFixedBonusEmr) } : {}),
        ...(newFixedPerk.trim() ? { perkLabel: newFixedPerk.trim().slice(0, 80) } : {}),
        enabled: true,
      };
      await updateRegistrySettings({ cardTierRewards: [...tierRewards, item] });
      setNewFixedTitle('');
      setNewFixedPerk('');
      notify(`Added fixed tier reward "${item.title}"`, 'success');
    } catch {
      notify('Could not save fixed tier reward.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFixedReward = async (rewardId: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      await updateRegistrySettings({
        cardTierRewards: tierRewards.filter((r) => r.id !== rewardId),
      });
      notify('Fixed tier reward removed', 'info');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimTierReward = async (
    card: FinanceRecord,
    reward: CardTierFixedReward
  ) => {
    setBusy(true);
    try {
      const res = await claimFixedTierRewardForCard({
        upsertDoc,
        card,
        bankAccount: activeBank,
        reward,
        actorMark,
      });
      notify(
        `Claimed "${reward.title}"${res.bonusEmr > 0 ? ` (+${res.bonusEmr.toLocaleString()} EMR)` : ''} · Ref ${res.receiptTxId}`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Failed to claim tier reward.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleProcessAllDue = async () => {
    setBusy(true);
    try {
      const res = await processDueCardCashbacks({
        upsertDoc,
        cashbacks: isGovTeller ? cardCashbacks : bankCashbacks,
        bankAccounts,
        actorMark,
      });
      if (res.paidCount === 0) {
        notify('No cashback payouts are due right now.', 'info');
      } else {
        notify(
          `Paid ${res.paidCount} due cashback reward(s) totaling +${res.totalPaidEmr.toLocaleString()} EMR`,
          'success'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForcePayCashback = async (cb: FinanceRecord) => {
    const bank =
      bankAccounts.find((b) => b.id === cb.bankAccountId || b.docId === cb.bankDocId) ||
      activeBank;
    setBusy(true);
    try {
      const res = await payoutSingleCashbackRecord({
        upsertDoc,
        cashback: cb,
        bankAccount: bank,
        actorMark,
      });
      notify(
        `Paid +${res.amountEmr.toLocaleString()} EMR cashback to ${bank.docId} (Ref ${res.receiptTxId})`,
        'success'
      );
    } catch {
      notify('Failed to pay cashback.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // ============================================================================
  // Mastercard Transaction Gamble Wheel
  // ============================================================================
  const [selectedMcCardId, setSelectedMcCardId] = useState<string>('');
  useEffect(() => {
    if (focusCardId && mcCards.some((c) => c.id === focusCardId)) {
      setSelectedMcCardId(focusCardId);
      return;
    }
    if (mcCards.length > 0 && !mcCards.some((c) => c.id === selectedMcCardId)) {
      setSelectedMcCardId(mcCards[0].id);
    } else if (mcCards.length === 0) {
      setSelectedMcCardId('');
    }
  }, [mcCards, selectedMcCardId, focusCardId, focusNonce]);

  const activeMcCard = mcCards.find((c) => c.id === selectedMcCardId) || mcCards[0];

  const gambleTxs = useMemo(
    () =>
      activeMcCard
        ? getEligibleGambleTransactionsForCard(activeMcCard, activeBank, cardGambles)
        : [],
    [activeMcCard, activeBank, cardGambles]
  );

  const [selectedTxId, setSelectedTxId] = useState<string>('');
  useEffect(() => {
    const available = gambleTxs.filter((t) => !t.alreadyGambled);
    if (available.length > 0 && !available.some((t) => t.id === selectedTxId)) {
      setSelectedTxId(available[0].id);
    } else if (available.length === 0) {
      setSelectedTxId('');
    }
  }, [gambleTxs, selectedTxId]);

  const selectedTx = gambleTxs.find((t) => t.id === selectedTxId);
  const selectedOdds = useMemo(
    () => calculateMastercardGambleOdds(selectedTx?.absAmountEmr ?? 100),
    [selectedTx?.absAmountEmr]
  );

  const [wheelRotation, setWheelRotation] = useState<number>(0);
  const [isSpinning, setIsSpinning] = useState<boolean>(false);
  const [lastSpinResult, setLastSpinResult] = useState<{
    outcome: 'Won' | 'Lost';
    txId: string;
    amountEmr: number;
    oddsPct: number;
    rollValue: number;
    refundTxId?: string;
  } | null>(null);
  const spinTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current) window.clearTimeout(spinTimerRef.current);
    };
  }, []);

  const mcGambleHistory = useMemo(() => {
    return cardGambles
      .filter((g) => g.bankAccountId === activeBank.id || g.bankDocId === activeBank.docId)
      .sort((a, b) => (b.earnedAt || '').localeCompare(a.earnedAt || ''));
  }, [cardGambles, activeBank.id, activeBank.docId]);

  const handleSpinWheel = () => {
    if (!activeMcCard || !selectedTx || selectedTx.alreadyGambled || isSpinning) return;
    const roll = rollMastercardGamble(selectedOdds.winChancePct);
    const baseNext = Math.ceil(wheelRotation / 360) * 360;
    const nextAngle = baseNext + roll.targetRotationDeg;

    setLastSpinResult(null);
    setIsSpinning(true);
    setWheelRotation(nextAngle);

    spinTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await recordMastercardGambleOutcome({
            upsertDoc,
            card: activeMcCard,
            bankAccount: activeBank,
            tx: selectedTx,
            odds: selectedOdds,
            roll,
            actorMark,
          });
          setLastSpinResult({
            outcome: roll.outcome,
            txId: selectedTx.txId || selectedTx.id,
            amountEmr: selectedOdds.amountEmr,
            oddsPct: selectedOdds.winChancePct,
            rollValue: roll.rollValue,
            refundTxId: res.refundTxId,
          });
          notify(
            roll.outcome === 'Won'
              ? `JACKPOT! Won ${selectedOdds.payoutEmr.toLocaleString()} EMR full payment coverage!`
              : `Missed the wheel (${selectedOdds.winChancePct}% odds). Better luck next transaction.`,
            roll.outcome === 'Won' ? 'success' : 'info'
          );
        } catch {
          notify('Could not record gamble outcome.', 'error');
        } finally {
          setIsSpinning(false);
        }
      })();
    }, 4500);
  };

  const winSweepDeg = (selectedOdds.winChancePct / 100) * 360;
  const merchantNameByDoc = useMemo(() => {
    const m = new Map<string, string>();
    for (const merch of merchants) {
      m.set(merch.docId, merch.businessName || merch.docId);
    }
    return m;
  }, [merchants]);

  if (vmCards.length === 0 && !canManageRewards) {
    return null;
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Visa &amp; Mastercard Rewards, Tiers &amp; Gamble Wheel
            </h3>
            <p className="text-[11px] text-slate-500">
              Store cashback auto-pays within 7 days · Custom tiers unlock fixed bonuses · Mastercard extra fee unlocks the full-coverage Gamble Wheel.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('cashback')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition ${
              tab === 'cashback'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Percent className="w-3.5 h-3.5 text-emerald-700" />
            <span>Cashback ({pendingCashbacks.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('tiers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition ${
              tab === 'tiers'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Award className="w-3.5 h-3.5 text-amber-600" />
            <span>Tiers &amp; Rewards</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('gamble')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition ${
              tab === 'gamble'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Dices className="w-3.5 h-3.5 text-rose-500" />
            <span>MC Gamble Wheel</span>
          </button>
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: CASHBACK & 7-DAY AUTO PAYOUTS                              */}
      {/* ================================================================= */}
      {tab === 'cashback' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
              <p className="text-[11px] font-medium text-emerald-800">Pending Auto-Cashback</p>
              <p className="text-lg font-mono font-bold text-emerald-950 tabular-nums mt-0.5">
                +{pendingTotalEmr.toLocaleString()} EMR
              </p>
              <p className="text-[10px] text-emerald-700">
                {pendingCashbacks.length} payout{pendingCashbacks.length === 1 ? '' : 's'} · auto-credited in 7 days
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] font-medium text-slate-600">Paid Out</p>
              <p className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                {paidCashbacks
                  .reduce((s, c) => s + (c.rewardAmountEmr ?? 0), 0)
                  .toLocaleString()}{' '}
                EMR
              </p>
              <p className="text-[10px] text-slate-500">
                {paidCashbacks.length} completed reward{paidCashbacks.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium text-slate-600">Active Cashback Rules</p>
                <p className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
                  {rewardRules.filter((r) => r.enabled).length} live offer{rewardRules.filter((r) => r.enabled).length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                disabled={busy || (dueNowCount === 0 && !isGovTeller)}
                onClick={() => void handleProcessAllDue()}
                className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
              >
                Process Due Cashback {dueNowCount > 0 ? `(${dueNowCount})` : ''}
              </button>
            </div>
          </div>

          {/* Active Rules Showcase */}
          {rewardRules.filter((r) => r.enabled).length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Live Store &amp; Spend Cashback Offers
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rewardRules
                  .filter((r) => r.enabled)
                  .map((rule) => {
                    const tierObj = rule.minTierRank
                      ? tiers.find((t) => t.rank === rule.minTierRank)
                      : null;
                    return (
                      <div
                        key={rule.id}
                        className="border border-emerald-200 bg-emerald-50/30 rounded-lg p-2.5 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{rule.title}</span>
                          <span className="text-[10px] font-mono font-semibold text-emerald-700">
                            {rule.cashbackPct ? `${rule.cashbackPct}%` : ''}
                            {rule.cashbackPct && rule.fixedBonusEmr ? ' + ' : ''}
                            {rule.fixedBonusEmr ? `${rule.fixedBonusEmr} EMR` : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
                          <span>Cards: {rule.networks.join(' & ')}</span>
                          {rule.minSpendEmr ? (
                            <span>· Min {rule.minSpendEmr.toLocaleString()} EMR</span>
                          ) : null}
                          {rule.merchantDocIds && rule.merchantDocIds.length > 0 ? (
                            <span className="inline-flex items-center gap-0.5 text-amber-800">
                              <Store className="w-3 h-3" />
                              {rule.merchantDocIds
                                .map((d) => merchantNameByDoc.get(d) || d)
                                .join(', ')}
                            </span>
                          ) : (
                            <span>· All stores</span>
                          )}
                          {rule.minTierRank ? (
                            <span>
                              · Tier ≥ {tierObj ? `${tierObj.name} (${rule.minTierRank})` : rule.minTierRank}
                            </span>
                          ) : null}
                          <span>· Auto in {rule.payoutDelayDays ?? 7}d</span>
                        </p>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Cashback Ledger */}
          {bankCashbacks.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
              No cashback earned on {activeBank.docId} yet. Pay with Visa or Mastercard on qualifying stores or spend thresholds to earn auto-cashback within 7 days.
            </p>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Reward</th>
                    <th className="py-2 px-3">Card / Store</th>
                    <th className="py-2 px-3 text-right">Spend</th>
                    <th className="py-2 px-3 text-right">Cashback</th>
                    <th className="py-2 px-3">Status</th>
                    {isGovTeller && <th className="py-2 px-3 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bankCashbacks.map((cb) => {
                    const isPaid = cb.status === 'Paid';
                    return (
                      <tr key={cb.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <p className="font-medium text-slate-900">{cb.ruleTitle || 'Cashback'}</p>
                          <p className="text-[10px] font-mono text-slate-500">
                            Tx {cb.txId} · {cb.docId}
                          </p>
                        </td>
                        <td className="py-2 px-3 text-[11px] text-slate-700">
                          {cb.cardNetwork} •••• {cb.cardLast4}
                          {cb.merchantName && (
                            <p className="text-[10px] text-slate-500">{cb.merchantName}</p>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                          {(cb.txAmountEmr ?? 0).toLocaleString()} EMR
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          +{(cb.rewardAmountEmr ?? 0).toLocaleString()} EMR
                        </td>
                        <td className="py-2 px-3">
                          {isPaid ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" />
                              Paid {cb.refundTxId ? `(${cb.refundTxId})` : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700">
                              <Clock className="w-3 h-3" />
                              {formatCashbackCountdown(cb.payoutDueAt)}
                            </span>
                          )}
                        </td>
                        {isGovTeller && (
                          <td className="py-2 px-3 text-right">
                            {!isPaid && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleForcePayCashback(cb)}
                                className="px-2 py-1 text-[10px] font-medium bg-emerald-600 text-white rounded hover:bg-emerald-700 cursor-pointer"
                              >
                                Pay Now
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: CARD TIERS, FIXED REWARDS & RULE BUILDER                   */}
      {/* ================================================================= */}
      {tab === 'tiers' && (
        <div className="space-y-5">
          {/* Cardholder Eligible Fixed Rewards */}
          {vmCards.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Your Visa &amp; Mastercard Tier Rewards
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {vmCards.map((card) => {
                  const tier = resolveCardTier(card, registry);
                  const eligible = getEligibleTierRewardsForCard(card, registry);
                  return (
                    <div
                      key={card.id}
                      className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {card.cardNetwork} {card.cardType} •••• {card.cardLast4}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded ${getTierBadgeClasses(
                            tier.colorHint
                          )}`}
                        >
                          {tier.name} · Rank {tier.rank}
                        </span>
                      </div>
                      {eligible.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          No fixed rewards active for Rank ≤ {tier.rank} yet.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {eligible.map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-[11px]"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate flex items-center gap-1">
                                  <Gift className="w-3 h-3 text-amber-600 shrink-0" />
                                  {r.title}
                                </p>
                                <p className="text-[10px] text-slate-500">
                                  Tier ≥ {r.minTierRank}
                                  {r.bonusEmr ? ` · +${r.bonusEmr.toLocaleString()} EMR` : ''}
                                  {r.perkLabel ? ` · ${r.perkLabel}` : ''}
                                </p>
                              </div>
                              {r.claimed ? (
                                <span className="text-[10px] font-mono text-emerald-700 shrink-0">
                                  Claimed
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleClaimTierReward(card, r)}
                                  className="px-2.5 py-1 text-[10px] font-semibold bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer shrink-0"
                                >
                                  Claim
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tier Ladder Overview */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
              Card Tier Ladder ({tiers.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {tiers.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center gap-2 border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-xs"
                >
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${getTierBadgeClasses(
                      t.colorHint
                    )}`}
                  >
                    R{t.rank}
                  </span>
                  <div>
                    <p className="font-semibold text-slate-900 leading-tight">{t.name}</p>
                    <p className="text-[10px] text-slate-500">{t.networks.join(' / ')}</p>
                  </div>
                  {canManageRewards && tiers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTier(t.id)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer ml-1"
                      title="Delete tier"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Management Section (Gov / Bank Teller / Registry Owner) */}
          {canManageRewards && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-2 border-t border-slate-200">
              {/* 1. Create Custom Card Tier */}
              <form
                onSubmit={(e) => void handleAddTier(e)}
                className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
              >
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-slate-700" />
                  Add Card Tier
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={newTierName}
                    onChange={(e) => setNewTierName(e.target.value)}
                    placeholder="e.g. Emerald"
                    className="col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                  />
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={newTierRank}
                    onChange={(e) => setNewTierRank(Number(e.target.value))}
                    title="Numeric rank (higher = better)"
                    className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <select
                    value={newTierColor}
                    onChange={(e) =>
                      setNewTierColor(e.target.value as NonNullable<CardTierDef['colorHint']>)
                    }
                    className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded"
                  >
                    {TIER_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 text-[11px]">
                    {(['Visa', 'Mastercard'] as const).map((n) => (
                      <label key={n} className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newTierNets.includes(n)}
                          onChange={() => toggleNet(newTierNets, n, setNewTierNets)}
                        />
                        {n === 'Mastercard' ? 'MC' : 'Visa'}
                      </label>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  value={newTierDesc}
                  onChange={(e) => setNewTierDesc(e.target.value)}
                  placeholder="Short description (optional)"
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
                >
                  Save Tier
                </button>
              </form>

              {/* 2. Create Fixed Reward for Tier (On or Above) */}
              <form
                onSubmit={(e) => void handleAddFixedReward(e)}
                className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
              >
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-amber-600" />
                  Add Fixed Tier Reward
                </p>
                <input
                  type="text"
                  required
                  value={newFixedTitle}
                  onChange={(e) => setNewFixedTitle(e.target.value)}
                  placeholder="e.g. Gold Welcome Bonus"
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500">Min Tier (≥)</label>
                    <select
                      value={newFixedMinRank}
                      onChange={(e) => setNewFixedMinRank(Number(e.target.value))}
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                    >
                      {tiers.map((t) => (
                        <option key={t.id} value={t.rank}>
                          {t.name} (R{t.rank})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">Bonus EMR</label>
                    <input
                      type="number"
                      min={0}
                      value={newFixedBonusEmr}
                      onChange={(e) => setNewFixedBonusEmr(Number(e.target.value))}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600">Cards:</span>
                  <div className="flex items-center gap-2">
                    {(['Visa', 'Mastercard'] as const).map((n) => (
                      <label key={n} className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newFixedNets.includes(n)}
                          onChange={() => toggleNet(newFixedNets, n, setNewFixedNets)}
                        />
                        {n === 'Mastercard' ? 'MC' : 'Visa'}
                      </label>
                    ))}
                  </div>
                </div>
                <input
                  type="text"
                  value={newFixedPerk}
                  onChange={(e) => setNewFixedPerk(e.target.value)}
                  placeholder="Optional perk label (e.g. Free Rail Pass)"
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-1.5 text-xs font-medium bg-amber-600 text-white rounded hover:bg-amber-700 cursor-pointer"
                >
                  Save Fixed Reward
                </button>
              </form>

              {/* 3. Create Store / Spend Cashback Rule (Auto 7 Days) */}
              <form
                onSubmit={(e) => void handleAddRewardRule(e)}
                className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
              >
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Percent className="w-3.5 h-3.5 text-emerald-700" />
                  Add Cashback Rule
                </p>
                <input
                  type="text"
                  required
                  value={newRuleTitle}
                  onChange={(e) => setNewRuleTitle(e.target.value)}
                  placeholder="e.g. 5% Back over 200 EMR"
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <select
                  value={newRuleMerchantDocId}
                  onChange={(e) => setNewRuleMerchantDocId(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="">All Stores &amp; Card Spends</option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.docId}>
                      Store: {m.businessName || m.docId} ({m.docId})
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="block text-[9px] text-slate-500">Min EMR</label>
                    <input
                      type="number"
                      min={0}
                      value={newRuleMinSpend}
                      onChange={(e) => setNewRuleMinSpend(Number(e.target.value))}
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] text-slate-500">CB %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={newRuleCashbackPct}
                      onChange={(e) => setNewRuleCashbackPct(Number(e.target.value))}
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] text-slate-500">+Flat EMR</label>
                    <input
                      type="number"
                      min={0}
                      value={newRuleFixedBonus}
                      onChange={(e) => setNewRuleFixedBonus(Number(e.target.value))}
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="block text-[9px] text-slate-500">Min Tier</label>
                    <select
                      value={newRuleMinTierRank}
                      onChange={(e) => setNewRuleMinTierRank(Number(e.target.value))}
                      className="w-full px-1 py-1 text-[10px] bg-white border border-slate-300 rounded"
                    >
                      <option value={0}>Any</option>
                      {tiers.map((t) => (
                        <option key={t.id} value={t.rank}>
                          R{t.rank}+
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[9px] text-slate-500">Max Cap</label>
                    <input
                      type="number"
                      min={0}
                      value={newRuleMaxCap}
                      onChange={(e) => setNewRuleMaxCap(Number(e.target.value))}
                      placeholder="0=none"
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] text-slate-500">Pay Days</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={newRuleDelayDays}
                      onChange={(e) => setNewRuleDelayDays(Number(e.target.value))}
                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-600">Cards:</span>
                  <div className="flex items-center gap-2">
                    {(['Visa', 'Mastercard'] as const).map((n) => (
                      <label key={n} className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newRuleNets.includes(n)}
                          onChange={() => toggleNet(newRuleNets, n, setNewRuleNets)}
                        />
                        {n === 'Mastercard' ? 'MC' : 'Visa'}
                      </label>
                    ))}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                >
                  Save Cashback Rule
                </button>
              </form>
            </div>
          )}

          {/* Configured Lists for Managers */}
          {canManageRewards && (tierRewards.length > 0 || rewardRules.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase text-slate-500">
                  Configured Fixed Tier Rewards ({tierRewards.length})
                </p>
                {tierRewards.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{r.title}</p>
                      <p className="text-[10px] text-slate-500">
                        Rank ≥ {r.minTierRank} · {r.networks.join('/')}
                        {r.bonusEmr ? ` · +${r.bonusEmr} EMR` : ''}
                        {r.perkLabel ? ` · ${r.perkLabel}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteFixedReward(r.id)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase text-slate-500">
                  Configured Cashback Rules ({rewardRules.length})
                </p>
                {rewardRules.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className={`font-medium truncate ${r.enabled ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                        {r.title}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {r.networks.join('/')} · {r.cashbackPct || 0}%{r.fixedBonusEmr ? ` +${r.fixedBonusEmr}` : ''} · {r.payoutDelayDays ?? 7}d
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleToggleRule(r.id)}
                        className="px-1.5 py-0.5 text-[10px] border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                      >
                        {r.enabled ? 'Pause' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(r.id)}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: MASTERCARD FULL-COVERAGE GAMBLE WHEEL                      */}
      {/* ================================================================= */}
      {tab === 'gamble' && (
        <div className="space-y-4">
          {mcCards.length === 0 ? (
            <div className="bg-slate-50 border border-dashed border-slate-300 rounded-xl p-6 text-center space-y-1">
              <Dices className="w-6 h-6 text-slate-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700">
                Mastercard Exclusive Feature
              </p>
              <p className="text-[11px] text-slate-500">
                Issue a Mastercard Debit or Credit card on this account to unlock the transaction Gamble Wheel (100% full-payment coverage perk for Mastercard&apos;s extra 0.5% fee).
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Card + Transaction Picker + Odds Table */}
              <div className="lg:col-span-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wide font-semibold text-slate-500 mb-1">
                      Select Mastercard
                    </label>
                    <select
                      value={selectedMcCardId}
                      onChange={(e) => {
                        setSelectedMcCardId(e.target.value);
                        setLastSpinResult(null);
                      }}
                      disabled={isSpinning}
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    >
                      {mcCards.map((c) => (
                        <option key={c.id} value={c.id}>
                          Mastercard {c.cardType} •••• {c.cardLast4} ({resolveCardTier(c, registry).name})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase tracking-wide font-semibold text-amber-700">
                      Extra Fee Perk
                    </p>
                    <p className="text-[11px] text-slate-600">
                      1 spin per tx · Win = 100% covered!
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-700">
                    Choose Transaction from Card List ({gambleTxs.filter((t) => !t.alreadyGambled).length} eligible)
                  </p>
                  {gambleTxs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                      No outgoing purchases on this Mastercard yet. Spend at any store or POS to spin the wheel!
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {gambleTxs.map((tx) => {
                        const txOdds = calculateMastercardGambleOdds(tx.absAmountEmr);
                        const active = tx.id === selectedTxId;
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            disabled={tx.alreadyGambled || isSpinning}
                            onClick={() => {
                              setSelectedTxId(tx.id);
                              setLastSpinResult(null);
                            }}
                            className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition ${
                              tx.alreadyGambled
                                ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                : active
                                ? 'bg-emerald-50 border-l-4 border-l-emerald-600 cursor-pointer'
                                : 'hover:bg-slate-50 cursor-pointer'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="font-medium truncate">
                                {tx.merchantName || tx.counterparty || tx.type}
                              </p>
                              <p className="text-[10px] font-mono text-slate-500 truncate">
                                {tx.txId || tx.id} · {tx.timestamp.slice(0, 10)}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-mono font-semibold tabular-nums">
                                {tx.absAmountEmr.toLocaleString()} EMR
                              </p>
                              {tx.alreadyGambled ? (
                                <p
                                  className={`text-[10px] font-semibold ${
                                    tx.gambleOutcome === 'Won' ? 'text-emerald-600' : 'text-rose-500'
                                  }`}
                                >
                                  {tx.gambleOutcome === 'Won' ? 'WON (Covered)' : 'Gambled (Miss)'}
                                </p>
                              ) : (
                                <p className="text-[10px] font-mono text-emerald-700">
                                  {txOdds.winChancePct}% win
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Amount-Scaled Odds Curve */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Amount-Scaled Odds Curve
                    </span>
                    <span className="text-slate-500">Bigger amount → lower odds</span>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 text-center font-mono">
                    {selectedOdds.curveSamples.map((s) => (
                      <div
                        key={s.amountEmr}
                        className="bg-white border border-slate-200 rounded px-1 py-1"
                      >
                        <p className="text-[9px] text-slate-500">{s.amountEmr}</p>
                        <p className="text-[10px] font-bold text-emerald-700">{s.winChancePct}%</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Animated SVG Gamble Wheel */}
              <div className="lg:col-span-6 bg-slate-900 text-white rounded-xl p-5 flex flex-col items-center gap-4">
                <div className="w-full flex items-center justify-between text-xs">
                  <span className="font-semibold tracking-wide text-slate-200">
                    Full-Coverage Spin Wheel
                  </span>
                  <span className="font-mono text-emerald-300 font-semibold">
                    {selectedOdds.bracketLabel}
                  </span>
                </div>

                {/* Pointer + SVG Wheel */}
                <div className="relative flex items-center justify-center">
                  {/* Top Pointer Triangle */}
                  <div className="absolute -top-2.5 left-1/2 -translate-x-1/2 z-10 w-0 h-0 border-l-[10px] border-l-transparent border-r-[10px] border-r-transparent border-t-[16px] border-t-amber-400 drop-shadow" />

                  <svg
                    viewBox="0 0 240 240"
                    className="w-56 h-56 sm:w-64 sm:h-64 drop-shadow-xl"
                    style={{
                      transform: `rotate(${wheelRotation}deg)`,
                      transition: isSpinning
                        ? 'transform 4.4s cubic-bezier(0.12, 0.88, 0.18, 1)'
                        : 'none',
                    }}
                  >
                    {/* Outer Rim */}
                    <circle cx="120" cy="120" r="116" fill="#1e293b" stroke="#475569" strokeWidth="4" />

                    {/* MISS Wedge (full rest of circle) */}
                    <path
                      d={describeArcSlice(120, 120, 108, winSweepDeg, 360)}
                      fill="#334155"
                      stroke="#0f172a"
                      strokeWidth="1.5"
                    />
                    {/* WIN Wedge (emerald) */}
                    <path
                      d={describeArcSlice(120, 120, 108, 0, winSweepDeg)}
                      fill="#10b981"
                      stroke="#0f172a"
                      strokeWidth="1.5"
                    />

                    {/* Subtle degree ticks */}
                    {Array.from({ length: 24 }).map((_, idx) => {
                      const a = idx * 15;
                      const p1 = polarToCartesian(120, 120, 101, a);
                      const p2 = polarToCartesian(120, 120, 108, a);
                      return (
                        <line
                          key={idx}
                          x1={p1.x}
                          y1={p1.y}
                          x2={p2.x}
                          y2={p2.y}
                          stroke="rgba(255,255,255,0.35)"
                          strokeWidth="1.5"
                        />
                      );
                    })}

                    {/* Labels */}
                    {(() => {
                      const winMid = winSweepDeg / 2;
                      const wp = polarToCartesian(120, 120, 68, winMid);
                      const missMid = winSweepDeg + (360 - winSweepDeg) / 2;
                      const mp = polarToCartesian(120, 120, 68, missMid);
                      return (
                        <>
                          {selectedOdds.winChancePct >= 8 && (
                            <text
                              x={wp.x}
                              y={wp.y}
                              fill="#022c22"
                              fontSize="12"
                              fontWeight="800"
                              textAnchor="middle"
                              dominantBaseline="middle"
                            >
                              WIN
                            </text>
                          )}
                          <text
                            x={mp.x}
                            y={mp.y}
                            fill="#cbd5e1"
                            fontSize="12"
                            fontWeight="700"
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            MISS
                          </text>
                        </>
                      );
                    })()}

                    {/* Center Hub */}
                    <circle cx="120" cy="120" r="24" fill="#0f172a" stroke="#f59e0b" strokeWidth="3" />
                    <text
                      x="120"
                      y="120"
                      fill="#fbbf24"
                      fontSize="10"
                      fontWeight="700"
                      textAnchor="middle"
                      dominantBaseline="middle"
                    >
                      MC
                    </text>
                  </svg>
                </div>

                {/* Live Odds Stats */}
                <div className="w-full grid grid-cols-3 gap-2 text-center font-mono">
                  <div className="bg-slate-800 rounded-lg p-2">
                    <p className="text-[10px] text-slate-400">Win Chance</p>
                    <p className="text-sm font-bold text-emerald-400">
                      {selectedTx ? `${selectedOdds.winChancePct}%` : '—'}
                    </p>
                  </div>
                  <div className="bg-slate-800 rounded-lg p-2">
                    <p className="text-[10px] text-slate-400">Odds</p>
                    <p className="text-sm font-bold text-amber-300">
                      {selectedTx ? selectedOdds.oddsLabel : '—'}
                    </p>
                  </div>
                  <div className="bg-slate-800 rounded-lg p-2">
                    <p className="text-[10px] text-slate-400">Win Covers</p>
                    <p className="text-sm font-bold text-white">
                      {selectedTx ? `${selectedOdds.payoutEmr.toLocaleString()} EMR` : '—'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!selectedTx || selectedTx.alreadyGambled || isSpinning}
                  onClick={handleSpinWheel}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg disabled:opacity-40 cursor-pointer transition"
                >
                  <Dices className="w-4 h-4" />
                  <span>
                    {isSpinning
                      ? 'Spinning...'
                      : selectedTx
                      ? `Spin for ${selectedOdds.payoutEmr.toLocaleString()} EMR Coverage`
                      : 'Select an Eligible Transaction'}
                  </span>
                </button>

                {/* Outcome Banner */}
                {lastSpinResult && (
                  <div
                    className={`w-full rounded-lg p-3 text-xs border flex items-start gap-2 ${
                      lastSpinResult.outcome === 'Won'
                        ? 'bg-emerald-950/80 border-emerald-500 text-emerald-100'
                        : 'bg-rose-950/70 border-rose-500/70 text-rose-100'
                    }`}
                  >
                    {lastSpinResult.outcome === 'Won' ? (
                      <Trophy className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-bold">
                        {lastSpinResult.outcome === 'Won'
                          ? `FULL COVERAGE WON! +${lastSpinResult.amountEmr.toLocaleString()} EMR Refunded`
                          : 'Missed the Green Sector'}
                      </p>
                      <p className="text-[11px] opacity-85 font-mono">
                        Tx {lastSpinResult.txId} · Roll {lastSpinResult.rollValue} vs &lt; {lastSpinResult.oddsPct}%
                        {lastSpinResult.refundTxId ? ` · Ref ${lastSpinResult.refundTxId}` : ''}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Gamble History */}
          {mcGambleHistory.length > 0 && (
            <div className="space-y-1.5 pt-2 border-t border-slate-200">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Mastercard Gamble History ({mcGambleHistory.length})
              </p>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-3">Tx / Card</th>
                      <th className="py-1.5 px-3 text-right">Amount</th>
                      <th className="py-1.5 px-3 text-right">Odds</th>
                      <th className="py-1.5 px-3">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mcGambleHistory.slice(0, 12).map((g) => (
                      <tr key={g.id}>
                        <td className="py-1.5 px-3 font-mono text-[11px]">
                          {g.txId} · MC •••• {g.cardLast4}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                          {(g.txAmountEmr ?? 0).toLocaleString()} EMR
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {g.oddsPct}% (roll {g.rollValue})
                        </td>
                        <td className="py-1.5 px-3 font-semibold">
                          {g.outcome === 'Won' ? (
                            <span className="text-emerald-700">
                              WON +{((g.rewardAmountEmr ?? g.txAmountEmr ?? 0)).toLocaleString()} EMR
                            </span>
                          ) : (
                            <span className="text-rose-600">Miss</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
