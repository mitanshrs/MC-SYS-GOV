import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Crown,
  Dices,
  Gift,
  Lock,
  Percent,
  Plus,
  RefreshCw,
  Settings2,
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
  RewardTierDef,
  TierRarity,
} from '../types/civic';
import {
  DEFAULT_CARD_TIERS,
  DEFAULT_CASHBACK_PAYOUT_DAYS,
  DEFAULT_REWARD_TIERS,
  calculateMastercardGambleOdds,
  claimFixedTierRewardForCard,
  formatCashbackCountdown,
  formatGambleCooldown,
  getCardTierIssuedCount,
  getEffectiveCardTiers,
  getEffectiveRewardRules,
  getEffectiveRewardTiers,
  getEffectiveTierRewards,
  getEligibleGambleTransactionsForCard,
  getEligibleTierRewardsForCard,
  getMastercardGambleCooldownStatus,
  getRarityMeta,
  getTierBadgeClasses,
  isMastercard,
  isVisaOrMastercard,
  payoutSingleCashbackRecord,
  processDueCardCashbacks,
  recordMastercardGambleOutcome,
  resolveCardRewardTier,
  resolveCardTier,
  rollMastercardGamble,
} from '../lib/cardRewards';

export type RewardsPanelTab = 'cashback' | 'tiers' | 'gamble' | 'manage';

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

const RARITY_OPTIONS: Array<{ value: TierRarity; label: string }> = [
  { value: 'basic', label: 'Basic' },
  { value: 'hard_to_get', label: 'Hard to Get' },
  { value: 'unique_limited', label: 'Unique · Limited' },
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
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
    bankCards,
    cardCashbacks,
    cardGambles,
    updateRegistrySettings,
    upsertDoc,
    notify,
  } = useCivic();

  const [tab, setTab] = useState<RewardsPanelTab>('cashback');
  const [busy, setBusy] = useState(false);

  // Live clock tick for gamble cooldown countdown
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (tab !== 'gamble') return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [tab]);

  // Never allow citizens to stay on 'manage' tab
  useEffect(() => {
    if (!canManageRewards && tab === 'manage') {
      setTab('cashback');
    }
  }, [canManageRewards, tab]);

  // Sync external jump (e.g. clicking "Gamble Wheel" on a Mastercard card)
  useEffect(() => {
    if (focusTab && (focusTab !== 'manage' || canManageRewards)) {
      setTab(focusTab);
    }
  }, [focusTab, focusNonce, canManageRewards]);

  const cardTiers = useMemo(() => getEffectiveCardTiers(registry), [registry]);
  const rewardTiers = useMemo(() => getEffectiveRewardTiers(registry), [registry]);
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
  // Management Forms (Strictly Gov / Bank Teller only)
  // ============================================================================
  const [newTierName, setNewTierName] = useState('');
  const [newTierRank, setNewTierRank] = useState<number>(() =>
    Math.max(1, ...cardTiers.map((t) => t.rank)) + 1
  );
  const [newTierRarity, setNewTierRarity] = useState<TierRarity>('hard_to_get');
  const [newTierMaxSupply, setNewTierMaxSupply] = useState<number>(0);
  const [newTierUnlockReq, setNewTierUnlockReq] = useState('');
  const [newTierDefaultRTierId, setNewTierDefaultRTierId] = useState<string>('');
  const [newTierColor, setNewTierColor] =
    useState<NonNullable<CardTierDef['colorHint']>>('amber');
  const [newTierDesc, setNewTierDesc] = useState('');
  const [newTierNets, setNewTierNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);

  const [newRTierName, setNewRTierName] = useState('');
  const [newRTierRank, setNewRTierRank] = useState<number>(() =>
    Math.max(1, ...rewardTiers.map((t) => t.rank)) + 1
  );
  const [newRTierRarity, setNewRTierRarity] = useState<TierRarity>('hard_to_get');
  const [newRTierColor, setNewRTierColor] =
    useState<NonNullable<RewardTierDef['colorHint']>>('emerald');
  const [newRTierPerk, setNewRTierPerk] = useState('');
  const [newRTierDesc, setNewRTierDesc] = useState('');

  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleNets, setNewRuleNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);
  const [newRuleMerchantDocId, setNewRuleMerchantDocId] = useState<string>('');
  const [newRuleMinSpend, setNewRuleMinSpend] = useState<number>(100);
  const [newRuleMinTierRank, setNewRuleMinTierRank] = useState<number>(0);
  const [newRuleRewardTierId, setNewRuleRewardTierId] = useState<string>('');
  const [newRuleCashbackPct, setNewRuleCashbackPct] = useState<number>(5);
  const [newRuleFixedBonus, setNewRuleFixedBonus] = useState<number>(0);
  const [newRuleMaxCap, setNewRuleMaxCap] = useState<number>(0);
  const [newRuleDelayDays, setNewRuleDelayDays] = useState<number>(
    DEFAULT_CASHBACK_PAYOUT_DAYS
  );

  const [newFixedTitle, setNewFixedTitle] = useState('');
  const [newFixedMinRank, setNewFixedMinRank] = useState<number>(
    cardTiers[1]?.rank ?? 2
  );
  const [newFixedRewardTierId, setNewFixedRewardTierId] = useState<string>('');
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
      if (list.length === 1) return;
      setter(list.filter((n) => n !== net));
    } else {
      setter([...list, net]);
    }
  };

  const handleLoadDefaultCatalog = async () => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      await updateRegistrySettings({
        cardTiers: DEFAULT_CARD_TIERS,
        rewardTiers: DEFAULT_REWARD_TIERS,
      });
      notify(
        'Loaded full Basic, Hard-to-Get & Unique Limited Card Tiers + Reward Tiers catalog!',
        'success'
      );
    } catch {
      notify('Could not load default tier catalog.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCardTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newTierName.trim()) return;
    setBusy(true);
    try {
      const id = `tier_${Date.now().toString(36)}`;
      const entry: CardTierDef = {
        id,
        name: newTierName.trim().slice(0, 40),
        rank: Math.max(1, Math.round(Number(newTierRank) || 1)),
        rarity: newTierRarity,
        colorHint: newTierColor,
        ...(newTierDesc.trim() ? { description: newTierDesc.trim().slice(0, 120) } : {}),
        ...(newTierUnlockReq.trim()
          ? { unlockRequirement: newTierUnlockReq.trim().slice(0, 120) }
          : {}),
        ...(newTierRarity === 'unique_limited' && Number(newTierMaxSupply) > 0
          ? { maxSupply: Math.round(Number(newTierMaxSupply)) }
          : {}),
        ...(newTierDefaultRTierId ? { defaultRewardTierId: newTierDefaultRTierId } : {}),
        networks: newTierNets,
      };
      const next = [...cardTiers, entry].sort((a, b) => a.rank - b.rank);
      await updateRegistrySettings({ cardTiers: next });
      setNewTierName('');
      setNewTierDesc('');
      setNewTierUnlockReq('');
      setNewTierMaxSupply(0);
      setNewTierRank(Math.max(1, ...next.map((t) => t.rank)) + 1);
      notify(`Added card tier "${entry.name}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? `Could not save card tier: ${err.message}` : 'Could not save card tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCardTier = async (tierId: string) => {
    if (!canManageRewards || cardTiers.length <= 1) return;
    setBusy(true);
    try {
      await updateRegistrySettings({
        cardTiers: cardTiers.filter((t) => t.id !== tierId),
      });
      notify('Card tier removed', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not remove card tier: ${err.message}` : 'Could not remove card tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddRewardTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newRTierName.trim()) return;
    setBusy(true);
    try {
      const entry: RewardTierDef = {
        id: `rtier_${Date.now().toString(36)}`,
        name: newRTierName.trim().slice(0, 40),
        rank: Math.max(1, Math.round(Number(newRTierRank) || 1)),
        rarity: newRTierRarity,
        colorHint: newRTierColor,
        ...(newRTierPerk.trim() ? { perkSummary: newRTierPerk.trim().slice(0, 100) } : {}),
        ...(newRTierDesc.trim() ? { description: newRTierDesc.trim().slice(0, 140) } : {}),
      };
      const next = [...rewardTiers, entry].sort((a, b) => a.rank - b.rank);
      await updateRegistrySettings({ rewardTiers: next });
      setNewRTierName('');
      setNewRTierPerk('');
      setNewRTierDesc('');
      setNewRTierRank(Math.max(1, ...next.map((t) => t.rank)) + 1);
      notify(`Added reward tier "${entry.name}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? `Could not save reward tier: ${err.message}` : 'Could not save reward tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteRewardTier = async (id: string) => {
    if (!canManageRewards || rewardTiers.length <= 1) return;
    setBusy(true);
    try {
      await updateRegistrySettings({
        rewardTiers: rewardTiers.filter((t) => t.id !== id),
      });
      notify('Reward tier removed', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not remove reward tier: ${err.message}` : 'Could not remove reward tier.', 'error');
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
      const selectedRTier = newRuleRewardTierId
        ? rewardTiers.find((rt) => rt.id === newRuleRewardTierId)
        : undefined;
      const rule: CardRewardRule = {
        id: `rule_${Date.now().toString(36)}`,
        title: newRuleTitle.trim().slice(0, 80),
        enabled: true,
        networks: newRuleNets,
        ...(newRuleMerchantDocId ? { merchantDocIds: [newRuleMerchantDocId] } : {}),
        ...(Number(newRuleMinSpend) > 0 ? { minSpendEmr: Number(newRuleMinSpend) } : {}),
        ...(Number(newRuleMinTierRank) > 0 ? { minTierRank: Math.round(Number(newRuleMinTierRank)) } : {}),
        ...(selectedRTier
          ? { rewardTierId: selectedRTier.id, minRewardTierRank: selectedRTier.rank }
          : {}),
        ...(Number(newRuleCashbackPct) > 0 ? { cashbackPct: Math.min(100, Number(newRuleCashbackPct)) } : {}),
        ...(Number(newRuleFixedBonus) > 0 ? { fixedBonusEmr: Number(newRuleFixedBonus) } : {}),
        ...(Number(newRuleMaxCap) > 0 ? { maxCashbackEmr: Number(newRuleMaxCap) } : {}),
        payoutDelayDays: Math.min(30, Math.max(0, Math.round(Number(newRuleDelayDays) ?? 7))),
      };
      await updateRegistrySettings({ cardRewardRules: [rule, ...rewardRules] });
      setNewRuleTitle('');
      notify(`Added cashback offer "${rule.title}"`, 'success');
    } catch {
      notify('Could not save cashback offer.', 'error');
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
    } catch (err) {
      notify(err instanceof Error ? `Could not update cashback offer: ${err.message}` : 'Could not update cashback offer.', 'error');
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
      notify('Cashback offer deleted', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not delete cashback offer: ${err.message}` : 'Could not delete cashback offer.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddFixedReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newFixedTitle.trim()) return;
    setBusy(true);
    try {
      const selectedRTier = newFixedRewardTierId
        ? rewardTiers.find((rt) => rt.id === newFixedRewardTierId)
        : undefined;
      const item: CardTierFixedReward = {
        id: `frw_${Date.now().toString(36)}`,
        title: newFixedTitle.trim().slice(0, 80),
        minTierRank: Math.max(1, Math.round(Number(newFixedMinRank) || 1)),
        ...(selectedRTier
          ? { rewardTierId: selectedRTier.id, minRewardTierRank: selectedRTier.rank }
          : {}),
        networks: newFixedNets,
        ...(Number(newFixedBonusEmr) > 0 ? { bonusEmr: Number(newFixedBonusEmr) } : {}),
        ...(newFixedPerk.trim() ? { perkLabel: newFixedPerk.trim().slice(0, 80) } : {}),
        enabled: true,
      };
      await updateRegistrySettings({ cardTierRewards: [...tierRewards, item] });
      setNewFixedTitle('');
      setNewFixedPerk('');
      notify(`Added fixed tier reward "${item.title}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? `Could not save fixed tier reward: ${err.message}` : 'Could not save fixed tier reward.', 'error');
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
    } catch (err) {
      notify(err instanceof Error ? `Could not remove fixed tier reward: ${err.message}` : 'Could not remove fixed tier reward.', 'error');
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
  // Mastercard Transaction Gamble Wheel (Debit 24h / Credit 12h / No Retry)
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

  const cooldownStatus = useMemo(
    () =>
      activeMcCard
        ? getMastercardGambleCooldownStatus(activeMcCard, cardGambles, nowMs)
        : null,
    [activeMcCard, cardGambles, nowMs]
  );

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

  const canSpinNow = Boolean(
    activeMcCard &&
      selectedTx &&
      !selectedTx.alreadyGambled &&
      cooldownStatus?.canGambleNow &&
      !isSpinning
  );

  const handleSpinWheel = () => {
    if (!activeMcCard || !selectedTx || isSpinning) return;
    if (selectedTx.alreadyGambled) {
      notify('This transaction has already been gambled and cannot be retried.', 'error');
      return;
    }
    const freshCooldown = getMastercardGambleCooldownStatus(activeMcCard, cardGambles, Date.now());
    if (!freshCooldown.canGambleNow) {
      notify(
        `Cooldown active (${freshCooldown.cooldownHours}h limit for ${activeMcCard.cardType}). Next spin in ${formatGambleCooldown(freshCooldown.remainingMs)}.`,
        'error'
      );
      return;
    }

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
            existingGambles: cardGambles,
          });
          setNowMs(Date.now());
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
              : `Missed the wheel (${selectedOdds.winChanceLabel} · ${selectedOdds.oddsLabel}). This transaction is locked and cannot be retried.`,
            roll.outcome === 'Won' ? 'success' : 'info'
          );
        } catch (err) {
          notify(
            err instanceof Error ? err.message : 'Could not record gamble outcome.',
            'error'
          );
        } finally {
          setIsSpinning(false);
        }
      })();
    }, 4500);
  };

  const winSweepDeg = Math.max(0.8, (selectedOdds.winChancePct / 100) * 360);
  const merchantNameByDoc = useMemo(() => {
    const m = new Map<string, string>();
    for (const merch of merchants) {
      m.set(merch.docId, merch.businessName || merch.docId);
    }
    return m;
  }, [merchants]);

  const cardTierByRarity = useMemo(() => {
    return {
      basic: cardTiers.filter((t) => (t.rarity || 'basic') === 'basic'),
      hard_to_get: cardTiers.filter((t) => t.rarity === 'hard_to_get'),
      unique_limited: cardTiers.filter((t) => t.rarity === 'unique_limited'),
    };
  }, [cardTiers]);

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
              Cashback auto-pays within 7 days · Card Tiers &amp; Offer Reward Tiers · Mastercard Gamble Wheel (Debit 24h / Credit 12h, no retries).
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
            <span>Card &amp; Reward Tiers</span>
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
          {canManageRewards && (
            <button
              type="button"
              onClick={() => setTab('manage')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition ${
                tab === 'manage'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-indigo-700 hover:bg-indigo-50'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Manage (Gov)</span>
            </button>
          )}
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
                <p className="text-[11px] font-medium text-slate-600">Active Cashback Offers</p>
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

          {rewardRules.filter((r) => r.enabled).length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Live Store &amp; Spend Cashback Offers
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rewardRules
                  .filter((r) => r.enabled)
                  .map((rule) => {
                    const cardTierObj = rule.minTierRank
                      ? cardTiers.find((t) => t.rank === rule.minTierRank)
                      : null;
                    const rewardTierObj = rule.rewardTierId
                      ? rewardTiers.find((rt) => rt.id === rule.rewardTierId)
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
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {rewardTierObj && (
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded ${getTierBadgeClasses(
                                rewardTierObj.colorHint
                              )}`}
                            >
                              Offer Tier: {rewardTierObj.name}
                            </span>
                          )}
                          {cardTierObj && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-700 border border-slate-200 rounded">
                              Card ≥ {cardTierObj.name}
                            </span>
                          )}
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
                          <span>· Auto in {rule.payoutDelayDays ?? 7}d</span>
                        </p>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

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
      {/* TAB 2: CARD TIERS & REWARD TIERS (CITIZEN VIEW — NO ADMIN MENU)   */}
      {/* ================================================================= */}
      {tab === 'tiers' && (
        <div className="space-y-5">
          {/* Cardholder Active Cards & Claimable Fixed Rewards */}
          {vmCards.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Your Cards &amp; Unlocked Tier Rewards
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {vmCards.map((card) => {
                  const tier = resolveCardTier(card, registry);
                  const rTier = resolveCardRewardTier(card, registry);
                  const rm = getRarityMeta(tier.rarity);
                  const eligible = getEligibleTierRewardsForCard(card, registry);
                  return (
                    <div
                      key={card.id}
                      className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {card.cardNetwork} {card.cardType} •••• {card.cardLast4}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded ${getTierBadgeClasses(
                              tier.colorHint
                            )}`}
                          >
                            {tier.name} · {rm.shortLabel}
                          </span>
                          <span className="px-1.5 py-0.5 text-[10px] font-mono bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                            {rTier.name}
                          </span>
                        </div>
                      </div>
                      {eligible.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          No fixed rewards active for {tier.name} (R{tier.rank}) / {rTier.name} yet.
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
                                  Card ≥ R{r.minTierRank}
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

          {/* Card Tiers Catalog grouped by Basic / Hard to Get / Unique Limited */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5 text-amber-600" />
                Card Tiers Catalog ({cardTiers.length})
              </p>
              <span className="text-[10px] text-slate-500">
                Basic · Hard to Get · Unique Limited
              </span>
            </div>

            {(['basic', 'hard_to_get', 'unique_limited'] as TierRarity[]).map((rarityKey) => {
              const items = cardTierByRarity[rarityKey];
              if (items.length === 0) return null;
              const rm = getRarityMeta(rarityKey);
              return (
                <div key={rarityKey} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded ${rm.badgeClass}`}>
                      {rm.label}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {rarityKey === 'basic'
                        ? 'Easy access for everyday banking'
                        : rarityKey === 'hard_to_get'
                        ? 'Higher balance, credit, or manager approval required'
                        : 'Strictly capped editions with Mythic offer access'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {items.map((t) => {
                      const linkedRT = rewardTiers.find((rt) => rt.id === t.defaultRewardTierId);
                      const issued = getCardTierIssuedCount(t.id, bankCards);
                      const hasCap = typeof t.maxSupply === 'number' && t.maxSupply > 0;
                      const soldOut = hasCap && issued >= (t.maxSupply as number);
                      return (
                        <div
                          key={t.id}
                          className={`border rounded-lg p-3 text-xs space-y-1.5 ${
                            rarityKey === 'unique_limited'
                              ? 'bg-gradient-to-br from-slate-900 to-violet-950 text-white border-violet-700'
                              : rarityKey === 'hard_to_get'
                              ? 'bg-amber-50/40 border-amber-200 text-slate-900'
                              : 'bg-white border-slate-200 text-slate-900'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-bold leading-tight">{t.name}</p>
                              <p
                                className={`text-[10px] font-mono ${
                                  rarityKey === 'unique_limited' ? 'text-violet-200' : 'text-slate-500'
                                }`}
                              >
                                Rank {t.rank} · {t.networks.join(' / ')}
                              </p>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 text-[9px] font-mono font-bold rounded ${
                                rarityKey === 'unique_limited'
                                  ? 'bg-violet-500/30 text-violet-100 border border-violet-400/50'
                                  : getTierBadgeClasses(t.colorHint)
                              }`}
                            >
                              {hasCap ? (soldOut ? 'SOLD OUT' : `${issued}/${t.maxSupply}`) : `R${t.rank}`}
                            </span>
                          </div>
                          {t.description && (
                            <p
                              className={`text-[11px] leading-snug ${
                                rarityKey === 'unique_limited' ? 'text-slate-200' : 'text-slate-600'
                              }`}
                            >
                              {t.description}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px]">
                            {linkedRT && (
                              <span
                                className={`px-1.5 py-0.5 font-mono rounded ${
                                  rarityKey === 'unique_limited'
                                    ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                }`}
                              >
                                Reward Tier: {linkedRT.name}
                              </span>
                            )}
                          </div>
                          {t.unlockRequirement && (
                            <p
                              className={`text-[10px] font-medium pt-0.5 ${
                                rarityKey === 'unique_limited' ? 'text-amber-300' : 'text-slate-500'
                              }`}
                            >
                              {t.unlockRequirement}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Separate Reward Tiers (for Offers & Cashback) */}
          <div className="space-y-2 pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5 text-emerald-700" />
                Reward Tiers for Offers ({rewardTiers.length})
              </p>
              <span className="text-[10px] text-slate-500">
                Determines which cashback &amp; fixed offers your card accesses
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {rewardTiers.map((rt) => {
                const rm = getRarityMeta(rt.rarity);
                const offerCount = rewardRules.filter((r) => r.enabled && r.rewardTierId === rt.id).length;
                const fixedCount = tierRewards.filter((r) => r.enabled && r.rewardTierId === rt.id).length;
                return (
                  <div
                    key={rt.id}
                    className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">{rt.name}</span>
                      <span className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded ${rm.badgeClass}`}>
                        R{rt.rank} · {rm.shortLabel}
                      </span>
                    </div>
                    {rt.perkSummary && (
                      <p className="text-[11px] font-medium text-emerald-800">{rt.perkSummary}</p>
                    )}
                    {rt.description && (
                      <p className="text-[10px] text-slate-500">{rt.description}</p>
                    )}
                    <p className="text-[10px] font-mono text-slate-500 pt-1">
                      {offerCount} cashback offer{offerCount === 1 ? '' : 's'} · {fixedCount} fixed reward{fixedCount === 1 ? '' : 's'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: MASTERCARD GAMBLE WHEEL (DEBIT 24h / CREDIT 12h / NO RETRY)*/}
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
              {/* Left: Card + Cooldown Rule Banner + Transaction Picker */}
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
                      Strict Limit
                    </p>
                    <p className="text-[11px] text-slate-600 font-medium">
                      Debit: 1 / 24h · Credit: 1 / 12h
                    </p>
                  </div>
                </div>

                {/* Cooldown Status Banner */}
                {cooldownStatus && (
                  <div
                    className={`rounded-lg border p-3 text-xs flex items-start gap-2.5 ${
                      cooldownStatus.canGambleNow
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-300 text-amber-950'
                    }`}
                  >
                    {cooldownStatus.canGambleNow ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {cooldownStatus.canGambleNow
                          ? `Spin Available Now (Mastercard ${activeMcCard?.cardType})`
                          : `Cooldown Active — Next spin in ${formatGambleCooldown(cooldownStatus.remainingMs)}`}
                      </p>
                      <p className="text-[11px] opacity-85">
                        {activeMcCard?.cardType === 'Credit'
                          ? 'Credit cards allow 1 transaction gamble every 12 hours.'
                          : 'Debit cards allow 1 transaction gamble once per day (24 hours).'}{' '}
                        Once a transaction is gambled (even if it fails), it can never be retried.
                      </p>
                      {cooldownStatus.lastGambleAt && (
                        <p className="text-[10px] font-mono opacity-75">
                          Last spin: {cooldownStatus.lastGambleTxId} ({cooldownStatus.lastGambleOutcome}) ·{' '}
                          {new Date(cooldownStatus.lastGambleAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                  </div>
                )}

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
                        const lockedByCooldown = !cooldownStatus?.canGambleNow && !tx.alreadyGambled;
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            disabled={tx.alreadyGambled || isSpinning || lockedByCooldown}
                            onClick={() => {
                              setSelectedTxId(tx.id);
                              setLastSpinResult(null);
                            }}
                            className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition ${
                              tx.alreadyGambled
                                ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                : lockedByCooldown
                                ? 'bg-slate-50/60 text-slate-500 cursor-not-allowed'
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
                                  className={`text-[10px] font-semibold inline-flex items-center gap-0.5 ${
                                    tx.gambleOutcome === 'Won' ? 'text-emerald-600' : 'text-rose-600'
                                  }`}
                                >
                                  <Lock className="w-2.5 h-2.5" />
                                  {tx.gambleOutcome === 'Won' ? 'WON · Refunded' : 'LOST · No Retry'}
                                </p>
                              ) : (
                                <p className="text-[10px] font-mono text-emerald-700">
                                  {txOdds.winChanceLabel} · {txOdds.oddsLabel}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Real-World Lottery Odds Curve
                    </span>
                    <span className="text-slate-500">Powerball · Mega Millions · Scratch-Offs</span>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 text-center font-mono">
                    {selectedOdds.curveSamples.map((s) => (
                      <div
                        key={s.amountEmr}
                        className="bg-white border border-slate-200 rounded px-1 py-1"
                        title={`1 in ${s.oneIn.toLocaleString()}`}
                      >
                        <p className="text-[9px] text-slate-500">{s.amountEmr}</p>
                        <p className="text-[10px] font-bold text-emerald-700">{s.winChanceLabel}</p>
                        <p className="text-[8px] text-slate-400">1/{s.oneIn >= 1000 ? `${(s.oneIn / 1000).toFixed(s.oneIn >= 10000 ? 0 : 1)}k` : s.oneIn}</p>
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

                <div className="relative flex items-center justify-center">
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
                    <circle cx="120" cy="120" r="116" fill="#1e293b" stroke="#475569" strokeWidth="4" />
                    <path
                      d={describeArcSlice(120, 120, 108, winSweepDeg, 360)}
                      fill="#334155"
                      stroke="#0f172a"
                      strokeWidth="1.5"
                    />
                    <path
                      d={describeArcSlice(120, 120, 108, 0, winSweepDeg)}
                      fill="#10b981"
                      stroke="#0f172a"
                      strokeWidth="1.5"
                    />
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

                <div className="w-full grid grid-cols-3 gap-2 text-center font-mono">
                  <div className="bg-slate-800 rounded-lg p-2">
                    <p className="text-[10px] text-slate-400">Win Chance</p>
                    <p className="text-sm font-bold text-emerald-400">
                      {selectedTx ? selectedOdds.winChanceLabel : '—'}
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
                {selectedTx && (
                  <p className="text-[10px] text-slate-400 font-mono text-center -mt-2">
                    Nearest real-world tier: <span className="text-amber-300">{selectedOdds.realWorldRef}</span>
                  </p>
                )}

                <button
                  type="button"
                  disabled={!canSpinNow}
                  onClick={handleSpinWheel}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg disabled:opacity-40 cursor-pointer transition"
                >
                  {cooldownStatus && !cooldownStatus.canGambleNow ? (
                    <Lock className="w-4 h-4" />
                  ) : (
                    <Dices className="w-4 h-4" />
                  )}
                  <span>
                    {isSpinning
                      ? 'Spinning...'
                      : cooldownStatus && !cooldownStatus.canGambleNow
                      ? `Locked · Next Spin in ${formatGambleCooldown(cooldownStatus.remainingMs)}`
                      : selectedTx
                      ? `Spin for ${selectedOdds.payoutEmr.toLocaleString()} EMR Coverage`
                      : 'Select an Eligible Transaction'}
                  </span>
                </button>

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
                          : 'Missed — Transaction Permanently Locked (No Retry)'}
                      </p>
                      <p className="text-[11px] opacity-85 font-mono">
                        Tx {lastSpinResult.txId} · Roll {lastSpinResult.rollValue} vs &lt; {lastSpinResult.oddsPct}%
                        {lastSpinResult.refundTxId ? ` · Ref ${lastSpinResult.refundTxId}` : ''}
                      </p>
                    </div>
                  </div>
                )}

                {mcGambleHistory.length > 0 && (
                  <div className="w-full pt-2 border-t border-slate-700/80 space-y-1.5">
                    <p className="text-[10px] uppercase tracking-wide text-slate-400 font-semibold">
                      Recent Gamble History ({mcGambleHistory.length})
                    </p>
                    <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] font-mono">
                      {mcGambleHistory.slice(0, 8).map((g) => (
                        <div
                          key={g.id}
                          className="flex items-center justify-between gap-2 bg-slate-800/70 rounded px-2 py-1"
                        >
                          <span className="truncate text-slate-200">
                            {g.txId} · •••• {g.cardLast4}
                          </span>
                          <span
                            className={
                              g.outcome === 'Won'
                                ? 'text-emerald-400 font-semibold shrink-0'
                                : 'text-rose-400 shrink-0'
                            }
                          >
                            {g.outcome === 'Won'
                              ? `WON +${(g.rewardAmountEmr ?? 0).toLocaleString()}`
                              : `LOST (${g.oddsPct}%)`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: GOV / BANK MANAGEMENT (STRICTLY HIDDEN IN CITIZEN BANK APP)*/}
      {/* ================================================================= */}
      {tab === 'manage' && canManageRewards && (
        <div className="space-y-5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50 border border-indigo-200 rounded-lg p-3">
            <div className="text-xs text-indigo-950">
              <p className="font-semibold flex items-center gap-1.5">
                <Settings2 className="w-3.5 h-3.5 text-indigo-700" />
                Government / Bank Teller Rewards &amp; Tier Manager
              </p>
              <p className="text-[11px] text-indigo-800">
                Hidden from the citizen Bank App. Configure Basic / Hard-to-Get / Unique Limited Card Tiers, separate Offer Reward Tiers, Fixed Rewards, and 7-day Cashback Rules.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLoadDefaultCatalog()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-indigo-700 text-white rounded-md hover:bg-indigo-800 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Load Full Default Catalog
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* 1. Create Custom Card Tier (Basic / Hard to Get / Unique Limited) */}
            <form
              onSubmit={(e) => void handleAddCardTier(e)}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-slate-700" />
                Add Card Tier (Card Level &amp; Rarity)
              </p>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newTierName}
                  onChange={(e) => setNewTierName(e.target.value)}
                  placeholder="e.g. Emerald Reserve"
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
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-500">Rarity</label>
                  <select
                    value={newTierRarity}
                    onChange={(e) => setNewTierRarity(e.target.value as TierRarity)}
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    {RARITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500">
                    {newTierRarity === 'unique_limited' ? 'Max Supply Cap' : 'Color Theme'}
                  </label>
                  {newTierRarity === 'unique_limited' ? (
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={newTierMaxSupply || ''}
                      onChange={(e) => setNewTierMaxSupply(Number(e.target.value))}
                      placeholder="e.g. 5"
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  ) : (
                    <select
                      value={newTierColor}
                      onChange={(e) =>
                        setNewTierColor(e.target.value as NonNullable<CardTierDef['colorHint']>)
                      }
                      className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                    >
                      {TIER_COLORS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-500">Default Reward Tier</label>
                  <select
                    value={newTierDefaultRTierId}
                    onChange={(e) => setNewTierDefaultRTierId(e.target.value)}
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    <option value="">Auto by Rank</option>
                    {rewardTiers.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.name} (R{rt.rank})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-end gap-3 text-[11px] pb-1">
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
                value={newTierUnlockReq}
                onChange={(e) => setNewTierUnlockReq(e.target.value)}
                placeholder="Unlock requirement (e.g. 5,000+ EMR balance · Approval)"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <input
                type="text"
                value={newTierDesc}
                onChange={(e) => setNewTierDesc(e.target.value)}
                placeholder="Short card tier description (optional)"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
              >
                Save Card Tier
              </button>
            </form>

            {/* 2. Create Custom Reward Tier (for Offers) */}
            <form
              onSubmit={(e) => void handleAddRewardTier(e)}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5 text-emerald-700" />
                Add Reward Tier (For Offers &amp; Perks)
              </p>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newRTierName}
                  onChange={(e) => setNewRTierName(e.target.value)}
                  placeholder="e.g. Diamond Offers"
                  className="col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={newRTierRank}
                  onChange={(e) => setNewRTierRank(Number(e.target.value))}
                  title="Numeric rank (higher = better)"
                  className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-500">Rarity</label>
                  <select
                    value={newRTierRarity}
                    onChange={(e) => setNewRTierRarity(e.target.value as TierRarity)}
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    {RARITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500">Badge Color</label>
                  <select
                    value={newRTierColor}
                    onChange={(e) =>
                      setNewRTierColor(e.target.value as NonNullable<RewardTierDef['colorHint']>)
                    }
                    className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    {TIER_COLORS.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <input
                type="text"
                value={newRTierPerk}
                onChange={(e) => setNewRTierPerk(e.target.value)}
                placeholder="Perk summary (e.g. 5–10% merchant cashback)"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <input
                type="text"
                value={newRTierDesc}
                onChange={(e) => setNewRTierDesc(e.target.value)}
                placeholder="Short offer tier description (optional)"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-1.5 text-xs font-medium bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
              >
                Save Reward Tier
              </button>
            </form>

            {/* 3. Create Fixed Reward for Tier (On or Above) */}
            <form
              onSubmit={(e) => void handleAddFixedReward(e)}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Award className="w-3.5 h-3.5 text-amber-600" />
                Add Fixed Tier Reward
              </p>
              <input
                type="text"
                required
                value={newFixedTitle}
                onChange={(e) => setNewFixedTitle(e.target.value)}
                placeholder="e.g. Platinum Welcome Bonus"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[10px] text-slate-500">Min Card Tier</label>
                  <select
                    value={newFixedMinRank}
                    onChange={(e) => setNewFixedMinRank(Number(e.target.value))}
                    className="w-full px-1.5 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    {cardTiers.map((t) => (
                      <option key={t.id} value={t.rank}>
                        {t.name} (R{t.rank})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500">Offer Tier Gate</label>
                  <select
                    value={newFixedRewardTierId}
                    onChange={(e) => setNewFixedRewardTierId(e.target.value)}
                    className="w-full px-1.5 py-1 text-xs bg-white border border-slate-300 rounded"
                  >
                    <option value="">Any</option>
                    {rewardTiers.map((rt) => (
                      <option key={rt.id} value={rt.id}>
                        {rt.name}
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

            {/* 4. Create Store / Spend Cashback Rule (Auto 7 Days) */}
            <form
              onSubmit={(e) => void handleAddRewardRule(e)}
              className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2"
            >
              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Percent className="w-3.5 h-3.5 text-emerald-700" />
                Add Cashback Offer Rule
              </p>
              <input
                type="text"
                required
                value={newRuleTitle}
                onChange={(e) => setNewRuleTitle(e.target.value)}
                placeholder="e.g. 5% Back over 200 EMR"
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newRuleMerchantDocId}
                  onChange={(e) => setNewRuleMerchantDocId(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="">All Stores &amp; Card Spends</option>
                  {merchants.map((m) => (
                    <option key={m.id} value={m.docId}>
                      Store: {m.businessName || m.docId}
                    </option>
                  ))}
                </select>
                <select
                  value={newRuleRewardTierId}
                  onChange={(e) => setNewRuleRewardTierId(e.target.value)}
                  className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="">Any Reward Tier</option>
                  {rewardTiers.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      Tier: {rt.name} (R{rt.rank})
                    </option>
                  ))}
                </select>
              </div>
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
                  <label className="block text-[9px] text-slate-500">Min Card Tier</label>
                  <select
                    value={newRuleMinTierRank}
                    onChange={(e) => setNewRuleMinTierRank(Number(e.target.value))}
                    className="w-full px-1 py-1 text-[10px] bg-white border border-slate-300 rounded"
                  >
                    <option value={0}>Any</option>
                    {cardTiers.map((t) => (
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
                Save Cashback Offer
              </button>
            </form>
          </div>

          {/* Configured Lists for Managers */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-200">
            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Card Tiers ({cardTiers.length})
              </p>
              {cardTiers.map((t) => {
                const rm = getRarityMeta(t.rarity);
                const issued = getCardTierIssuedCount(t.id, bankCards);
                return (
                  <div
                    key={t.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">
                        {t.name} <span className="text-[10px] font-mono text-slate-500">(R{t.rank})</span>
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {rm.label} · {t.networks.join('/')}
                        {t.maxSupply ? ` · ${issued}/${t.maxSupply}` : ''}
                      </p>
                    </div>
                    {cardTiers.length > 1 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteCardTier(t.id)}
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                        title="Delete card tier"
                        aria-label={`Delete card tier ${t.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Reward Tiers ({rewardTiers.length})
              </p>
              {rewardTiers.map((rt) => {
                const rm = getRarityMeta(rt.rarity);
                return (
                  <div
                    key={rt.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">
                        {rt.name} <span className="text-[10px] font-mono text-slate-500">(R{rt.rank})</span>
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {rm.label}
                        {rt.perkSummary ? ` · ${rt.perkSummary}` : ''}
                      </p>
                    </div>
                    {rewardTiers.length > 1 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteRewardTier(rt.id)}
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                        title="Delete reward tier"
                        aria-label={`Delete reward tier ${rt.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Fixed Tier Rewards ({tierRewards.length})
              </p>
              {tierRewards.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">None configured yet.</p>
              ) : (
                tierRewards.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{r.title}</p>
                      <p className="text-[10px] text-slate-500">
                        Card ≥ R{r.minTierRank} · {r.networks.join('/')}
                        {r.bonusEmr ? ` · +${r.bonusEmr} EMR` : ''}
                        {r.perkLabel ? ` · ${r.perkLabel}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteFixedReward(r.id)}
                      className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
                      title="Delete fixed tier reward"
                      aria-label={`Delete fixed tier reward ${r.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Cashback Offers ({rewardRules.length})
              </p>
              {rewardRules.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">None configured yet.</p>
              ) : (
                rewardRules.map((r) => (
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
                        disabled={busy}
                        onClick={() => void handleToggleRule(r.id)}
                        className="px-1.5 py-0.5 text-[10px] border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {r.enabled ? 'Pause' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteRule(r.id)}
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Delete cashback offer"
                        aria-label={`Delete cashback offer ${r.title}`}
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
      )}
    </div>
  );
}
