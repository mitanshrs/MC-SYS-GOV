import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clock,
  Coins,
  Crown,
  Dices,
  Gift,
  Lock,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  Repeat,
  Settings2,
  Sparkles,
  Store,
  Trash2,
  Trophy,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  CardRewardRule,
  CardTierDef,
  CardTierFixedReward,
  FinanceRecord,
  RewardRecurrenceCadence,
  RewardRedemptionItem,
  RewardRedemptionKind,
  RewardTierDef,
  TierRarity,
} from '../types/civic';
import {
  DEFAULT_CARD_TIERS,
  DEFAULT_CASHBACK_PAYOUT_DAYS,
  DEFAULT_REWARD_TIERS,
  MERCHANT_REWARD_CATEGORIES,
  RECURRENCE_CADENCE_OPTIONS,
  calculateMastercardGambleOdds,
  calculateRewardTierUpgradeFeeEmr,
  claimFixedTierRewardForCard,
  countRecurringRedemptionsInPeriod,
  formatCashbackCountdown,
  formatGambleCooldown,
  getCardTierIssuedCount,
  getEffectiveCardTiers,
  getEffectiveRewardCatalog,
  getEffectiveRewardRules,
  getEffectiveRewardTiers,
  getEffectiveTierRewards,
  getEligibleGambleTransactionsForCard,
  getEligibleTierRewardsForCard,
  getMastercardGambleCooldownStatus,
  getRarityMeta,
  getRecurrenceDisplayLabel,
  getTierBadgeClasses,
  grantRewardPointsByGov,
  isMastercard,
  isRewardScheduleActive,
  isVisaOrMastercard,
  payoutSingleCashbackRecord,
  processDueCardCashbacks,
  recordMastercardGambleOutcome,
  redeemRewardPointsForItem,
  redeemRewardPointsToMatVault,
  resolveCardPointsRate,
  resolveCardRewardTier,
  resolveCardTier,
  rollMastercardGamble,
  upgradeCardRewardSettings,
} from '../lib/cardRewards';
import {
  POINTS_PER_IUG,
  formatDecimalIonBreakdown,
  formatMat,
  getRewardPointsPreview,
  roundRewardPoints,
} from '../lib/currency';

export type RewardsPanelTab = 'cashback' | 'points' | 'tiers' | 'gamble' | 'manage';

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
    mapFeatures,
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

  // Reward Points Redemption & Gov Grant state
  const [pointsToRedeemInput, setPointsToRedeemInput] = useState<string>('100');
  const [grantPointsInput, setGrantPointsInput] = useState<string>('11700');
  const [grantPointsNote, setGrantPointsNote] = useState<string>('');
  const [catalogTargetCardId, setCatalogTargetCardId] = useState<string>('');
  const [lastVoucherCode, setLastVoucherCode] = useState<{ title: string; code: string } | null>(null);
  // Redemption Catalog Editor state (manage tab)
  const [newCatTitle, setNewCatTitle] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatKind, setNewCatKind] = useState<RewardRedemptionKind>('emr_credit');
  const [newCatCost, setNewCatCost] = useState('500');
  const [newCatEmr, setNewCatEmr] = useState('400');
  const [newCatIon, setNewCatIon] = useState('1');
  const [newCatVoucher, setNewCatVoucher] = useState('');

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
      setTab('points');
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
  const rewardCatalog = useMemo(() => getEffectiveRewardCatalog(registry), [registry]);
  const knownChainGroups = useMemo(() => {
    const set = new Set<string>();
    for (const m of merchants) {
      if (m.chainGroup?.trim()) set.add(m.chainGroup.trim());
    }
    for (const mf of mapFeatures) {
      if (mf.chainGroup?.trim()) set.add(mf.chainGroup.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [merchants, mapFeatures]);
  const activeCreditCards = useMemo(
    () => activeBankCards.filter((c) => c.cardType === 'Credit'),
    [activeBankCards]
  );

  const vmCards = useMemo(
    () => activeBankCards.filter((c) => isVisaOrMastercard(c)),
    [activeBankCards]
  );
  const mcCards = useMemo(
    () => activeBankCards.filter((c) => isMastercard(c)),
    [activeBankCards]
  );

  // Default to Points tab if user has no Visa/Mastercard and isn't Gov
  useEffect(() => {
    if (vmCards.length === 0 && !canManageRewards && !focusTab && tab === 'cashback') {
      setTab('points');
    }
  }, [vmCards.length, canManageRewards, focusTab, tab]);

  const bankPointsBalance = roundRewardPoints(activeBank.rewardPoints ?? 0);
  const bankPointsEarned = roundRewardPoints(activeBank.totalRewardPointsEarned ?? 0);
  const bankPointsRedeemed = roundRewardPoints(activeBank.totalRewardPointsRedeemed ?? 0);
  const bankPointsPreview = useMemo(
    () => getRewardPointsPreview(bankPointsBalance),
    [bankPointsBalance]
  );
  const redeemInputPreview = useMemo(
    () => getRewardPointsPreview(Number(pointsToRedeemInput) || 0),
    [pointsToRedeemInput]
  );

  const handleRedeemPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const requested = Number(pointsToRedeemInput) || 0;
    setBusy(true);
    try {
      const res = await redeemRewardPointsToMatVault({
        upsertDoc,
        bankAccount: activeBank,
        pointsRequested: requested,
        actorMark,
      });
      notify(
        `Redeemed ${res.pointsRedeemed.toLocaleString()} pts → +${res.breakdownLabel} in MAT Vault (Ref ${res.receiptTxId})`,
        'success'
      );
      setPointsToRedeemInput('100');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to redeem reward points.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemCatalogItem = async (item: RewardRedemptionItem) => {
    if (busy) return;
    setBusy(true);
    try {
      const targetCard =
        item.kind === 'credit_bill'
          ? activeCreditCards.find((c) => c.id === catalogTargetCardId) || activeCreditCards[0] || null
          : null;
      const res = await redeemRewardPointsForItem({
        upsertDoc,
        bankAccount: activeBank,
        item,
        targetCard,
        actorMark,
      });
      if (res.voucherCode) {
        setLastVoucherCode({ title: item.title, code: res.voucherCode });
      }
      notify(
        `Redeemed ${res.pointsRedeemed.toLocaleString()} pts for "${item.title}": ${res.summary} (Ref ${res.receiptTxId})`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not redeem reward item.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCatalogItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newCatTitle.trim()) return;
    setBusy(true);
    try {
      const cost = Math.max(1, Math.round(Number(newCatCost) || 100));
      const newItem: RewardRedemptionItem = {
        id: `cat_${Date.now().toString(36)}`,
        title: newCatTitle.trim().slice(0, 80),
        ...(newCatDesc.trim() ? { description: newCatDesc.trim().slice(0, 160) } : {}),
        kind: newCatKind,
        pointsCost: cost,
        ...(newCatKind === 'emr_credit' || newCatKind === 'credit_bill'
          ? { valueEmr: Math.max(1, Math.round(Number(newCatEmr) || 100)) }
          : {}),
        ...(newCatKind === 'mat_ion'
          ? { valueIon: Math.max(0.1, Number(newCatIon) || 1) }
          : {}),
        ...(newCatKind === 'perk_voucher' && newCatVoucher.trim()
          ? { perkLabel: newCatVoucher.trim().slice(0, 80) }
          : {}),
        enabled: true,
      };
      await updateRegistrySettings({ rewardCatalog: [newItem, ...rewardCatalog] });
      setNewCatTitle('');
      setNewCatDesc('');
      setNewCatVoucher('');
      notify(`Added "${newItem.title}" to redemption catalog`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add catalog item.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCatalogItem = async (id: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      const next = rewardCatalog.map((it) => (it.id === id ? { ...it, enabled: !it.enabled } : it));
      await updateRegistrySettings({ rewardCatalog: next });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCatalogItem = async (id: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      const next = rewardCatalog.filter((it) => it.id !== id);
      await updateRegistrySettings({ rewardCatalog: next });
      notify('Removed catalog item', 'info');
    } finally {
      setBusy(false);
    }
  };

  const handleGrantPoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || (!canManageRewards && !isGovTeller)) return;
    const pts = Number(grantPointsInput) || 0;
    setBusy(true);
    try {
      const res = await grantRewardPointsByGov({
        upsertDoc,
        bankAccount: activeBank,
        pointsToAdd: pts,
        note: grantPointsNote,
        actorMark,
      });
      notify(
        `Granted +${res.pointsAdded.toLocaleString()} pts to ${activeBank.docId} (New balance: ${res.nextPoints.toLocaleString()} pts)`,
        'success'
      );
      setGrantPointsNote('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to grant reward points.', 'error');
    } finally {
      setBusy(false);
    }
  };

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

  // Inline edit state for existing Card Tiers & Reward Tiers
  const [editingCTierId, setEditingCTierId] = useState<string | null>(null);
  const [editCTierName, setEditCTierName] = useState('');
  const [editCTierRank, setEditCTierRank] = useState<number>(1);
  const [editCTierRarity, setEditCTierRarity] = useState<TierRarity>('basic');
  const [editCTierMaxSupply, setEditCTierMaxSupply] = useState<number>(0);
  const [editCTierUnlockReq, setEditCTierUnlockReq] = useState('');
  const [editCTierDefaultRTierId, setEditCTierDefaultRTierId] = useState('');
  const [editCTierColor, setEditCTierColor] =
    useState<NonNullable<CardTierDef['colorHint']>>('slate');
  const [editCTierDesc, setEditCTierDesc] = useState('');
  const [editCTierPointsRate, setEditCTierPointsRate] = useState<string>('1');
  const [editCTierNets, setEditCTierNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);

  const [editingRTierId, setEditingRTierId] = useState<string | null>(null);
  const [editRTierName, setEditRTierName] = useState('');
  const [editRTierRank, setEditRTierRank] = useState<number>(1);
  const [editRTierRarity, setEditRTierRarity] = useState<TierRarity>('basic');
  const [editRTierColor, setEditRTierColor] =
    useState<NonNullable<RewardTierDef['colorHint']>>('slate');
  const [editRTierPerk, setEditRTierPerk] = useState('');
  const [editRTierDesc, setEditRTierDesc] = useState('');

  // Unified Reward / Offer Form State (merges Fixed & Limited-Time + Claimable & Cashback)
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleNets, setNewRuleNets] = useState<('Visa' | 'Mastercard')[]>([
    'Visa',
    'Mastercard',
  ]);
  const [newRuleIsFixed, setNewRuleIsFixed] = useState<boolean>(true);
  const [newRuleIsRecurring, setNewRuleIsRecurring] = useState<boolean>(false);
  const [newRuleRecurrenceCadence, setNewRuleRecurrenceCadence] =
    useState<RewardRecurrenceCadence>('weekly');
  const [newRuleRecurrenceLabel, setNewRuleRecurrenceLabel] = useState<string>('');
  const [newRuleRecurrenceLimit, setNewRuleRecurrenceLimit] = useState<number>(1);
  const [newRuleStartsAt, setNewRuleStartsAt] = useState<string>('');
  const [newRuleEndsAt, setNewRuleEndsAt] = useState<string>('');
  const [newRuleMode, setNewRuleMode] = useState<'cashback' | 'claimable_bonus'>('cashback');
  const [newRulePerkLabel, setNewRulePerkLabel] = useState<string>('');
  const [newRuleMerchantDocIds, setNewRuleMerchantDocIds] = useState<string[]>([]);
  const [newRuleMerchantCategories, setNewRuleMerchantCategories] = useState<string[]>([]);
  const [newRuleChainGroups, setNewRuleChainGroups] = useState<string[]>([]);
  const [newRuleChainInput, setNewRuleChainInput] = useState<string>('');
  const [newRuleMinSpend, setNewRuleMinSpend] = useState<number>(100);
  const [newRuleFirstPaymentOnly, setNewRuleFirstPaymentOnly] = useState<boolean>(false);
  const [newRuleFirstPaymentScope, setNewRuleFirstPaymentScope] = useState<
    'first_qualifying_tx' | 'first_ever_tx'
  >('first_qualifying_tx');
  const [newRuleMinTierRank, setNewRuleMinTierRank] = useState<number>(0);
  const [newRuleRewardTierId, setNewRuleRewardTierId] = useState<string>('');
  const [newRuleCashbackPct, setNewRuleCashbackPct] = useState<number>(5);
  const [newRuleFixedBonus, setNewRuleFixedBonus] = useState<number>(0);
  const [newRuleMaxCap, setNewRuleMaxCap] = useState<number>(0);
  const [newRuleDelayDays, setNewRuleDelayDays] = useState<number>(
    DEFAULT_CASHBACK_PAYOUT_DAYS
  );
  const [newRuleDisableGamble, setNewRuleDisableGamble] = useState<boolean>(false);

  // Per-card Upgrade Rewards / Change Card Tier UI State
  const [upgradingCardId, setUpgradingCardId] = useState<string | null>(null);
  const [upgradeTargetCTierId, setUpgradeTargetCTierId] = useState<string>('');
  const [upgradeTargetRTierId, setUpgradeTargetRTierId] = useState<string>('');
  const [upgradeBoostPct, setUpgradeBoostPct] = useState<number>(0);
  const [upgradePointsRate, setUpgradePointsRate] = useState<string>('');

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
      if (editingRTierId === id) setEditingRTierId(null);
      notify('Reward tier removed', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not remove reward tier: ${err.message}` : 'Could not remove reward tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStartEditCardTier = (t: CardTierDef) => {
    setEditingCTierId(t.id);
    setEditCTierName(t.name);
    setEditCTierRank(t.rank);
    setEditCTierRarity(t.rarity || 'basic');
    setEditCTierMaxSupply(t.maxSupply || 0);
    setEditCTierUnlockReq(t.unlockRequirement || '');
    setEditCTierDefaultRTierId(t.defaultRewardTierId || '');
    setEditCTierColor(t.colorHint || 'slate');
    setEditCTierDesc(t.description || '');
    setEditCTierPointsRate(String(t.pointsPerEmr ?? 1));
    setEditCTierNets(t.networks.length > 0 ? [...t.networks] : ['Visa', 'Mastercard']);
  };

  const handleSaveEditCardTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !editingCTierId || !editCTierName.trim()) return;
    setBusy(true);
    try {
      const parsedPtsRate = Math.max(0, Math.min(25, Number(editCTierPointsRate) || 0));
      const updated: CardTierDef = {
        id: editingCTierId,
        name: editCTierName.trim().slice(0, 40),
        rank: Math.max(1, Math.round(Number(editCTierRank) || 1)),
        rarity: editCTierRarity,
        colorHint: editCTierColor,
        pointsPerEmr: parsedPtsRate,
        ...(editCTierDesc.trim() ? { description: editCTierDesc.trim().slice(0, 120) } : {}),
        ...(editCTierUnlockReq.trim()
          ? { unlockRequirement: editCTierUnlockReq.trim().slice(0, 120) }
          : {}),
        ...(editCTierRarity === 'unique_limited' && Number(editCTierMaxSupply) > 0
          ? { maxSupply: Math.round(Number(editCTierMaxSupply)) }
          : {}),
        ...(editCTierDefaultRTierId ? { defaultRewardTierId: editCTierDefaultRTierId } : {}),
        networks: editCTierNets,
      };
      const next = cardTiers
        .map((t) => (t.id === editingCTierId ? updated : t))
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      await updateRegistrySettings({ cardTiers: next });
      setEditingCTierId(null);
      notify(`Updated card tier "${updated.name}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? `Could not update card tier: ${err.message}` : 'Could not update card tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStartEditRewardTier = (rt: RewardTierDef) => {
    setEditingRTierId(rt.id);
    setEditRTierName(rt.name);
    setEditRTierRank(rt.rank);
    setEditRTierRarity(rt.rarity || 'basic');
    setEditRTierColor(rt.colorHint || 'slate');
    setEditRTierPerk(rt.perkSummary || '');
    setEditRTierDesc(rt.description || '');
  };

  const handleSaveEditRewardTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !editingRTierId || !editRTierName.trim()) return;
    setBusy(true);
    try {
      const updated: RewardTierDef = {
        id: editingRTierId,
        name: editRTierName.trim().slice(0, 40),
        rank: Math.max(1, Math.round(Number(editRTierRank) || 1)),
        rarity: editRTierRarity,
        colorHint: editRTierColor,
        ...(editRTierPerk.trim() ? { perkSummary: editRTierPerk.trim().slice(0, 100) } : {}),
        ...(editRTierDesc.trim() ? { description: editRTierDesc.trim().slice(0, 140) } : {}),
      };
      const next = rewardTiers
        .map((rt) => (rt.id === editingRTierId ? updated : rt))
        .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
      await updateRegistrySettings({ rewardTiers: next });
      setEditingRTierId(null);
      notify(`Updated reward tier "${updated.name}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? `Could not update reward tier: ${err.message}` : 'Could not update reward tier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleStringItem = (
    list: string[],
    value: string,
    setter: (next: string[]) => void
  ) => {
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  const applyRewardPreset = (
    preset: 'first_100_5pct' | 'food_5pct_14d' | 'recurring_50_weekly'
  ) => {
    if (preset === 'recurring_50_weekly') {
      setNewRuleTitle('50% Off Every Week');
      setNewRuleMode('cashback');
      setNewRuleIsFixed(true);
      setNewRuleIsRecurring(true);
      setNewRuleRecurrenceCadence('weekly');
      setNewRuleRecurrenceLabel('');
      setNewRuleRecurrenceLimit(1);
      setNewRuleStartsAt('');
      setNewRuleEndsAt('');
      setNewRuleMinSpend(0);
      setNewRuleCashbackPct(50);
      setNewRuleFixedBonus(0);
      setNewRuleFirstPaymentOnly(false);
      setNewRuleMerchantDocIds([]);
      setNewRuleMerchantCategories([]);
      setNewRuleDelayDays(0);
      return;
    }
    if (preset === 'first_100_5pct') {
      setNewRuleTitle('First 100+ EMR Payment · 5% Back');
      setNewRuleMode('cashback');
      setNewRuleIsFixed(true);
      setNewRuleIsRecurring(false);
      setNewRuleStartsAt('');
      setNewRuleEndsAt('');
      setNewRuleMinSpend(100);
      setNewRuleCashbackPct(5);
      setNewRuleFixedBonus(0);
      setNewRuleFirstPaymentOnly(true);
      setNewRuleFirstPaymentScope('first_qualifying_tx');
      setNewRuleMerchantDocIds([]);
      setNewRuleMerchantCategories([]);
      setNewRuleDelayDays(7);
      return;
    }
    const endIso = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 16);
    setNewRuleTitle('Food & Tavern 5% Back');
    setNewRuleMode('cashback');
    setNewRuleIsFixed(false);
    setNewRuleIsRecurring(false);
    setNewRuleStartsAt('');
    setNewRuleEndsAt(endIso);
    setNewRuleMinSpend(0);
    setNewRuleCashbackPct(5);
    setNewRuleFixedBonus(0);
    setNewRuleFirstPaymentOnly(false);
    setNewRuleMerchantCategories(['Food & Tavern']);
    setNewRuleDelayDays(7);
  };

  const handleAddRewardRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRewards || !newRuleTitle.trim()) return;
    if (newRuleMode === 'cashback') {
      if ((Number(newRuleCashbackPct) || 0) <= 0 && (Number(newRuleFixedBonus) || 0) <= 0) {
        notify('Set a cashback % or bonus EMR for this cashback offer.', 'error');
        return;
      }
    } else {
      if ((Number(newRuleFixedBonus) || 0) <= 0 && !newRulePerkLabel.trim()) {
        notify('Set a bonus EMR amount or perk label for this claimable reward.', 'error');
        return;
      }
    }
    if (!newRuleIsFixed && !newRuleIsRecurring && newRuleEndsAt) {
      const endMs = Date.parse(newRuleEndsAt);
      if (!Number.isFinite(endMs)) {
        notify('Pick a valid end date for a limited-time reward.', 'error');
        return;
      }
      if (newRuleStartsAt && Date.parse(newRuleStartsAt) >= endMs) {
        notify('Start date must be before the end date.', 'error');
        return;
      }
    }

    setBusy(true);
    try {
      const selectedRTier = newRuleRewardTierId
        ? rewardTiers.find((rt) => rt.id === newRuleRewardTierId)
        : undefined;
      const effectiveIsFixed = newRuleIsRecurring ? true : newRuleIsFixed;
      const rule: CardRewardRule = {
        id: `rule_${Date.now().toString(36)}`,
        title: newRuleTitle.trim().slice(0, 80),
        enabled: true,
        networks: newRuleNets,
        isFixed: effectiveIsFixed,
        ...(newRuleIsRecurring
          ? {
              isRecurring: true,
              recurrenceCadence: newRuleRecurrenceCadence,
              ...(newRuleRecurrenceLabel.trim()
                ? { recurrenceLabel: newRuleRecurrenceLabel.trim().slice(0, 40) }
                : {}),
              recurrenceLimitPerPeriod: Math.max(0, Math.floor(Number(newRuleRecurrenceLimit) || 0)),
            }
          : {}),
        ...(!effectiveIsFixed && newRuleStartsAt
          ? { startsAt: new Date(newRuleStartsAt).toISOString() }
          : {}),
        ...(!effectiveIsFixed && newRuleEndsAt
          ? { endsAt: new Date(newRuleEndsAt).toISOString() }
          : {}),
        rewardMode: newRuleMode,
        ...(newRuleMode === 'claimable_bonus' && newRulePerkLabel.trim()
          ? { perkLabel: newRulePerkLabel.trim().slice(0, 80) }
          : {}),
        ...(newRuleMode === 'cashback' && newRuleMerchantDocIds.length > 0
          ? { merchantDocIds: newRuleMerchantDocIds }
          : {}),
        ...(newRuleMode === 'cashback' && newRuleMerchantCategories.length > 0
          ? { merchantCategories: newRuleMerchantCategories }
          : {}),
        ...(newRuleMode === 'cashback' && newRuleChainGroups.length > 0
          ? { chainGroups: newRuleChainGroups }
          : {}),
        ...(newRuleMode === 'cashback' && Number(newRuleMinSpend) > 0
          ? { minSpendEmr: Number(newRuleMinSpend) }
          : {}),
        ...(newRuleMode === 'cashback' && !newRuleIsRecurring && newRuleFirstPaymentOnly
          ? { firstPaymentOnly: true, firstPaymentScope: newRuleFirstPaymentScope }
          : {}),
        ...(Number(newRuleMinTierRank) > 0 ? { minTierRank: Math.round(Number(newRuleMinTierRank)) } : {}),
        ...(selectedRTier
          ? { rewardTierId: selectedRTier.id, minRewardTierRank: selectedRTier.rank }
          : {}),
        ...(newRuleMode === 'cashback' && Number(newRuleCashbackPct) > 0
          ? { cashbackPct: Math.min(100, Number(newRuleCashbackPct)) }
          : {}),
        ...(Number(newRuleFixedBonus) > 0 ? { fixedBonusEmr: Number(newRuleFixedBonus) } : {}),
        ...(newRuleMode === 'cashback' && Number(newRuleMaxCap) > 0
          ? { maxCashbackEmr: Number(newRuleMaxCap) }
          : {}),
        payoutDelayDays:
          newRuleMode === 'cashback'
            ? Math.min(30, Math.max(0, Math.round(Number(newRuleDelayDays) ?? 7)))
            : 0,
        ...(newRuleMode === 'cashback' && newRuleDisableGamble
          ? { disableGamble: true }
          : {}),
      };
      await updateRegistrySettings({ cardRewardRules: [rule, ...rewardRules] });
      setNewRuleTitle('');
      setNewRulePerkLabel('');
      setNewRuleMerchantDocIds([]);
      setNewRuleMerchantCategories([]);
      setNewRuleChainGroups([]);
      setNewRuleChainInput('');
      setNewRuleRecurrenceLabel('');
      setNewRuleRecurrenceLimit(1);
      setNewRuleFirstPaymentOnly(false);
      setNewRuleDisableGamble(false);
      notify(
        newRuleIsRecurring
          ? `Added recurring fixed reward "${rule.title}" (${getRecurrenceDisplayLabel(rule)})`
          : `Added ${effectiveIsFixed ? 'fixed' : 'limited-time'} reward "${rule.title}"`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? `Could not save reward: ${err.message}` : 'Could not save reward.',
        'error'
      );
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
      notify(err instanceof Error ? `Could not update reward: ${err.message}` : 'Could not update reward.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRuleDisableGamble = async (ruleId: string) => {
    if (!canManageRewards) return;
    setBusy(true);
    try {
      const next = rewardRules.map((r) =>
        r.id === ruleId ? { ...r, disableGamble: !r.disableGamble } : r
      );
      await updateRegistrySettings({ cardRewardRules: next });
    } catch (err) {
      notify(err instanceof Error ? `Could not update offer: ${err.message}` : 'Could not update offer.', 'error');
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
      notify('Reward deleted', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not delete reward: ${err.message}` : 'Could not delete reward.', 'error');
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
      notify('Reward removed', 'info');
    } catch (err) {
      notify(err instanceof Error ? `Could not remove reward: ${err.message}` : 'Could not remove reward.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenUpgradeRewards = (card: FinanceRecord) => {
    if (!canManageRewards && !isGovTeller) {
      notify('Only a Bank Teller or Manager can change a card’s rewards tier.', 'error');
      return;
    }
    if (upgradingCardId === card.id) {
      setUpgradingCardId(null);
      return;
    }
    const curCT = resolveCardTier(card, registry);
    const curRT = resolveCardRewardTier(card, registry);
    const nextHigher = rewardTiers.find((rt) => rt.rank > curRT.rank) || rewardTiers.find((rt) => rt.id === curRT.id) || rewardTiers[0];
    setUpgradingCardId(card.id);
    setUpgradeTargetCTierId(curCT.id);
    setUpgradeTargetRTierId(nextHigher?.id || '');
    setUpgradeBoostPct(Math.max(0, Math.min(25, Number(card.rewardBoostPct ?? 0))));
    setUpgradePointsRate(card.pointsPerEmr !== undefined ? String(card.pointsPerEmr) : '');
  };

  const handleConfirmUpgradeRewards = async (card: FinanceRecord) => {
    const isTellerEdit = canManageRewards || isGovTeller;
    if (!isTellerEdit) {
      notify('Only a Bank Teller or Manager can change a card’s rewards tier.', 'error');
      return;
    }
    const targetRT = rewardTiers.find((rt) => rt.id === upgradeTargetRTierId);
    if (!targetRT) return;
    const targetCT = cardTiers.find(
      (t) =>
        t.id === upgradeTargetCTierId &&
        (!card.cardNetwork || t.networks.includes(card.cardNetwork as 'Visa' | 'Mastercard'))
    );

    if (
      targetCT &&
      targetCT.id !== card.cardTierId &&
      typeof targetCT.maxSupply === 'number' &&
      targetCT.maxSupply > 0 &&
      getCardTierIssuedCount(targetCT.id, bankCards) >= targetCT.maxSupply
    ) {
      notify(
        `Limited card "${targetCT.name}" is sold out (${targetCT.maxSupply}/${targetCT.maxSupply} issued).`,
        'error'
      );
      return;
    }

    const curRT = resolveCardRewardTier(card, registry);
    const cTier = resolveCardTier(card, registry);
    const cardDefaultRT = cTier.defaultRewardTierId
      ? rewardTiers.find((rt) => rt.id === cTier.defaultRewardTierId)
      : undefined;
    const unlockedRank = Math.max(curRT.rank, cardDefaultRT?.rank ?? 1);
    const feeEmr = isTellerEdit
      ? 0
      : targetRT.rank <= unlockedRank
      ? 0
      : calculateRewardTierUpgradeFeeEmr(unlockedRank, targetRT.rank);

    setBusy(true);
    try {
      const res = await upgradeCardRewardSettings({
        upsertDoc,
        card,
        bankAccount: activeBank,
        targetCardTier: targetCT,
        targetRewardTier: targetRT,
        rewardBoostPct: isTellerEdit ? upgradeBoostPct : undefined,
        feeEmr,
        actorMark,
      });
      if (isTellerEdit) {
        const defaultRate = resolveCardTier(card, registry).pointsPerEmr ?? 1;
        const cleanPts =
          upgradePointsRate.trim() !== ''
            ? Math.max(0, Math.min(25, Number(upgradePointsRate) || 0))
            : defaultRate;
        if (cleanPts !== card.pointsPerEmr) {
          await upsertDoc(
            'finance',
            card.id,
            { pointsPerEmr: cleanPts },
            false
          );
        }
      }
      setUpgradingCardId(null);
      notify(
        `Updated ${card.cardNetwork} •••• ${card.cardLast4}${
          targetCT ? ` · Card Tier: ${targetCT.name}` : ''
        } · Offers: ${targetRT.name}${
          res.feeChargedEmr > 0
            ? ` (Fee ${res.feeChargedEmr.toLocaleString()} EMR · ${res.receiptTxId})`
            : ''
        }`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Could not update card tier / rewards.',
        'error'
      );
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
        ? getEligibleGambleTransactionsForCard(
            activeMcCard,
            activeBank,
            cardGambles,
            cardCashbacks,
            rewardRules
          )
        : [],
    [activeMcCard, activeBank, cardGambles, cardCashbacks, rewardRules]
  );

  const [selectedTxId, setSelectedTxId] = useState<string>('');
  useEffect(() => {
    const available = gambleTxs.filter((t) => !t.alreadyGambled && !t.gambleBlockedByOffer);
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
      !selectedTx.gambleBlockedByOffer &&
      cooldownStatus?.canGambleNow &&
      !isSpinning
  );

  const handleSpinWheel = () => {
    if (!activeMcCard || !selectedTx || isSpinning) return;
    if (selectedTx.alreadyGambled) {
      notify('This transaction has already been gambled and cannot be retried.', 'error');
      return;
    }
    if (selectedTx.gambleBlockedByOffer) {
      notify(
        `Gambling is disabled for this transaction because offer "${selectedTx.gambleBlockedOfferTitle || 'Discount/Offer'}" was applied.`,
        'error'
      );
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
            existingCashbacks: cardCashbacks,
            rewardRules,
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

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Rewards Points, Cashback, Tiers &amp; Gamble Wheel
            </h3>
            <p className="text-[11px] text-slate-500">
              1 EMR = 1 pt · 100 pts = 0.1 ION (1 IUG) · 1 ION = 2 GUG = 10 IUG · Cashback auto-pays in 7 days.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('points')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition ${
              tab === 'points'
                ? 'bg-violet-700 text-white shadow-sm'
                : 'text-violet-800 hover:bg-violet-50'
            }`}
          >
            <Coins className="w-3.5 h-3.5" />
            <span>Points ({bankPointsBalance.toLocaleString()})</span>
          </button>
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
                <p className="text-[11px] font-medium text-slate-600">Active Offers</p>
                <p className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
                  {rewardRules.filter((r) => r.enabled && r.rewardMode !== 'claimable_bonus' && isRewardScheduleActive(r, nowMs).active).length} live offer
                  {rewardRules.filter((r) => r.enabled && r.rewardMode !== 'claimable_bonus' && isRewardScheduleActive(r, nowMs).active).length === 1 ? '' : 's'}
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

          {rewardRules.filter((r) => r.enabled && r.rewardMode !== 'claimable_bonus' && isRewardScheduleActive(r, nowMs).active).length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700 uppercase tracking-wide">
                Live Store, Category &amp; First-Payment Offers
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {rewardRules
                  .filter((r) => r.enabled && r.rewardMode !== 'claimable_bonus' && isRewardScheduleActive(r, nowMs).active)
                  .map((rule) => {
                    const sched = isRewardScheduleActive(rule, nowMs);
                    const cardTierObj = rule.minTierRank
                      ? cardTiers.find((t) => t.rank === rule.minTierRank)
                      : null;
                    const rewardTierObj = rule.rewardTierId
                      ? rewardTiers.find((rt) => rt.id === rule.rewardTierId)
                      : null;
                    const hasStores = Boolean(rule.merchantDocIds && rule.merchantDocIds.length > 0);
                    const hasCats = Boolean(rule.merchantCategories && rule.merchantCategories.length > 0);
                    const hasChains = Boolean(rule.chainGroups && rule.chainGroups.length > 0);
                    return (
                      <div
                        key={rule.id}
                        className={`border rounded-lg p-2.5 text-xs space-y-1 ${
                          sched.status === 'live'
                            ? 'border-amber-200 bg-amber-50/40'
                            : sched.status === 'recurring'
                            ? 'border-violet-200 bg-violet-50/40'
                            : 'border-emerald-200 bg-emerald-50/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{rule.title}</span>
                          <span className="text-[10px] font-mono font-semibold text-emerald-700 shrink-0">
                            {rule.cashbackPct ? `${rule.cashbackPct}%` : ''}
                            {rule.cashbackPct && rule.fixedBonusEmr ? ' + ' : ''}
                            {rule.fixedBonusEmr ? `${rule.fixedBonusEmr} EMR` : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span
                            className={`px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase rounded border inline-flex items-center gap-1 ${
                              sched.status === 'live'
                                ? 'bg-amber-100 text-amber-800 border-amber-300'
                                : sched.status === 'recurring'
                                ? 'bg-violet-100 text-violet-900 border-violet-300'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {sched.status === 'recurring' && <Repeat className="w-2.5 h-2.5" />}
                            {sched.status === 'live'
                              ? `Limited · ${sched.label}`
                              : sched.status === 'recurring'
                              ? `Fixed · ${sched.label}`
                              : 'Fixed'}
                          </span>
                          {rule.isRecurring && (
                            <span className="px-1.5 py-0.5 text-[9px] font-mono font-semibold rounded bg-white text-violet-800 border border-violet-200">
                              {(rule.recurrenceLimitPerPeriod ?? 1) > 0
                                ? `${rule.recurrenceLimitPerPeriod ?? 1}× / period`
                                : 'Unlimited / period'}
                            </span>
                          )}
                          {rule.firstPaymentOnly && !rule.isRecurring && (
                            <span className="px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase rounded bg-indigo-100 text-indigo-800 border border-indigo-300">
                              {rule.firstPaymentScope === 'first_ever_tx'
                                ? '1st Ever Payment'
                                : '1st Qualifying Payment'}
                            </span>
                          )}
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
                          {hasStores || hasCats || hasChains ? (
                            <span className="inline-flex flex-wrap items-center gap-1 text-amber-800">
                              <Store className="w-3 h-3 shrink-0" />
                              {[
                                ...(rule.chainGroups || []).map((cg) => `Chain: ${cg}`),
                                ...(rule.merchantDocIds || []).map((d) => merchantNameByDoc.get(d) || d),
                                ...(rule.merchantCategories || []).map((c) => c),
                              ].join(' OR ')}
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
      {/* TAB: REWARDS POINTS (1 EMR = 1 pt · 100 pts = 0.1 ION = 1 IUG)    */}
      {/* ================================================================= */}
      {tab === 'points' && (
        <div className="space-y-4">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-violet-50/80 border border-violet-200 rounded-lg p-3">
              <p className="text-[11px] font-medium text-violet-800">Available Reward Points</p>
              <p className="text-xl font-mono font-bold text-violet-950 tabular-nums mt-0.5">
                {bankPointsBalance.toLocaleString()} pts
              </p>
              <p className="text-[10px] text-violet-700">
                Account {activeBank.docId} · 1 EMR spent = 1 pt
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] font-medium text-slate-600">Redeemable MAT Value</p>
              <p className="text-lg font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                {bankPointsPreview.ionTotal.toFixed(1)} ION
              </p>
              <p className="text-[10px] font-mono text-slate-600 mt-0.5">
                {bankPointsPreview.ionTotal > 0
                  ? formatDecimalIonBreakdown(bankPointsPreview.ionTotal)
                  : `Earn ${POINTS_PER_IUG - Math.floor(bankPointsBalance)} more pts for 0.1 ION (1 IUG)`}
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-[11px] font-medium text-slate-600">Lifetime Points</p>
              <p className="text-sm font-mono font-bold text-emerald-800 tabular-nums mt-1">
                +{bankPointsEarned.toLocaleString()} earned
              </p>
              <p className="text-[10px] font-mono text-slate-500 tabular-nums">
                -{bankPointsRedeemed.toLocaleString()} redeemed
              </p>
            </div>
          </div>

          {/* Conversion Reference Strip */}
          <div className="bg-slate-900 text-slate-100 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <span>1 EMR = 1 pt</span>
            <span className="text-slate-400">·</span>
            <span>100 pts = 0.1 ION (1 IUG)</span>
            <span className="text-slate-400">·</span>
            <span>500 pts = 0.5 ION (1 GUG)</span>
            <span className="text-slate-400">·</span>
            <span>1,000 pts = 1 ION</span>
            <span className="text-slate-400">·</span>
            <span className="text-violet-300">1 ION = 2 GUG = 10 IUG</span>
          </div>

          {/* Redeem Points -> MAT Vault Form */}
          <form
            onSubmit={(e) => void handleRedeemPoints(e)}
            className="bg-violet-50/40 border border-violet-200 rounded-lg p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-violet-950">
                  Redeem Points → MAT Currency Vault
                </h4>
                <p className="text-[11px] text-slate-600">
                  Credits decimal ION directly to your MAT Vault using GUG (0.5 ION) and IUG (0.1 ION). Leftover points below 100 stay in your balance.
                </p>
              </div>
              <span className="text-[10px] font-mono font-semibold text-violet-800 bg-white border border-violet-200 rounded px-2 py-0.5">
                Vault: {(activeBank.matVaultIon ?? 0).toLocaleString()} ION
              </span>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div className="flex-1 min-w-0 sm:min-w-[180px]">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Points to Redeem (in multiples of 100 pts)
                </label>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={pointsToRedeemInput}
                  onChange={(e) => setPointsToRedeemInput(e.target.value)}
                  placeholder="e.g. 11700"
                  className="w-full px-3 py-2 text-sm font-mono font-bold text-slate-900 bg-white border border-violet-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-600 tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={
                  busy ||
                  redeemInputPreview.redeemablePoints < POINTS_PER_IUG ||
                  redeemInputPreview.redeemablePoints > bankPointsBalance
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 disabled:opacity-50 rounded-lg cursor-pointer whitespace-nowrap transition"
              >
                {busy
                  ? 'Redeeming...'
                  : `Redeem ${redeemInputPreview.redeemablePoints.toLocaleString()} pts → +${redeemInputPreview.ionTotal.toFixed(1)} ION`}
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { label: '100 pts (1 IUG)', val: 100 },
                { label: '500 pts (1 GUG)', val: 500 },
                { label: '1,000 pts (1 ION)', val: 1000 },
                { label: '11,700 pts (11.7 ION)', val: 11700 },
              ].map((p) => (
                <button
                  key={p.val}
                  type="button"
                  onClick={() => setPointsToRedeemInput(String(p.val))}
                  className="px-2 py-1 text-[10px] font-mono font-medium bg-white text-violet-900 border border-violet-200 hover:bg-violet-100 rounded cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
              {bankPointsPreview.redeemablePoints >= POINTS_PER_IUG && (
                <button
                  type="button"
                  onClick={() => setPointsToRedeemInput(String(bankPointsPreview.redeemablePoints))}
                  className="px-2 py-1 text-[10px] font-mono font-semibold bg-violet-700 text-white hover:bg-violet-800 rounded cursor-pointer"
                >
                  Max ({bankPointsPreview.redeemablePoints.toLocaleString()} pts)
                </button>
              )}
            </div>

            {/* Live Decimal MAT Breakdown Preview */}
            <div className="bg-white border border-violet-200 rounded-md p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Conversion Preview
                </p>
                <p className="font-mono font-bold text-slate-900 mt-0.5">
                  {redeemInputPreview.redeemablePoints.toLocaleString()} pts ={' '}
                  {redeemInputPreview.decimalLabel}
                </p>
                {redeemInputPreview.ionTotal > 0 && (
                  <p className="text-[11px] font-mono text-indigo-700">
                    Bank/Cash Sub-Units: {formatMat(redeemInputPreview.ionTotal, { includeSubUnits: true, includeAltIug: true })}
                  </p>
                )}
              </div>
              {redeemInputPreview.leftoverPoints > 0 && (
                <span className="text-[10px] font-mono text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                  +{redeemInputPreview.leftoverPoints.toLocaleString()} pts kept in balance
                </span>
              )}
            </div>
          </form>

          {/* Points Redemption Catalog (EMR Cash, Credit Card Bill Credit, MAT ION, Perk Vouchers) */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-900">
                  Redeem Points for Rewards &amp; Perks
                </h4>
                <p className="text-[11px] text-slate-600">
                  Use your points for bank cash, credit card bill credits, MAT Vault ION, or store/fee vouchers.
                </p>
              </div>
              {activeCreditCards.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-slate-500">Bill Credit Card:</span>
                  <select
                    value={catalogTargetCardId || activeCreditCards[0]?.id || ''}
                    onChange={(e) => setCatalogTargetCardId(e.target.value)}
                    className="px-2 py-1 text-[11px] font-mono bg-slate-50 border border-slate-300 rounded"
                  >
                    {activeCreditCards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.cardNetwork} •••• {c.cardLast4} (Due {(c.creditUsedEmr ?? 0).toLocaleString()} EMR)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {lastVoucherCode && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-semibold text-emerald-900">Voucher Ready ({lastVoucherCode.title}): </span>
                  <span className="font-mono font-bold text-emerald-800">{lastVoucherCode.code}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLastVoucherCode(null)}
                  className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {rewardCatalog
                .filter((it) => it.enabled)
                .map((item) => {
                  const canAfford = bankPointsBalance >= item.pointsCost;
                  const missingCredit = item.kind === 'credit_bill' && activeCreditCards.length === 0;
                  return (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900">{item.title}</p>
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded bg-violet-100 text-violet-900 shrink-0">
                            {item.pointsCost.toLocaleString()} pts
                          </span>
                        </div>
                        {item.description && (
                          <p className="text-[11px] text-slate-600">{item.description}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy || !canAfford || missingCredit}
                        onClick={() => void handleRedeemCatalogItem(item)}
                        className="w-full px-3 py-1.5 text-[11px] font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer transition"
                      >
                        {missingCredit
                          ? 'No Credit Card Linked'
                          : !canAfford
                          ? `Need ${(item.pointsCost - bankPointsBalance).toLocaleString()} more pts`
                          : 'Redeem Now'}
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Gov / Bank Teller Manual Grant Tool */}
          {(canManageRewards || isGovTeller) && (
            <form
              onSubmit={(e) => void handleGrantPoints(e)}
              className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3.5 space-y-2.5"
            >
              <p className="text-xs font-semibold text-indigo-950">
                Gov / Bank Teller — Grant Bonus Reward Points to {activeBank.docId}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={grantPointsInput}
                  onChange={(e) => setGrantPointsInput(e.target.value)}
                  placeholder="Points (e.g. 11700)"
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-indigo-300 rounded-md tabular-nums"
                />
                <input
                  type="text"
                  value={grantPointsNote}
                  onChange={(e) => setGrantPointsNote(e.target.value)}
                  placeholder="Optional reason / note"
                  className="px-2.5 py-1.5 text-xs bg-white border border-indigo-300 rounded-md"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  + Grant Points
                </button>
              </div>
              <p className="text-[10px] font-mono text-indigo-800">
                Preview: {(Number(grantPointsInput) || 0).toLocaleString()} pts ≈{' '}
                {getRewardPointsPreview(Number(grantPointsInput) || 0).decimalLabel}
              </p>
            </form>
          )}

          {/* Points Ledger History */}
          {(() => {
            const pointTxs = (activeBank.transactions || []).filter(
              (t) => t.type === 'PointsRedeem' || t.type === 'PointsEarned'
            );
            if (pointTxs.length === 0) return null;
            return (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 border-b border-slate-200">
                  Recent Points Redemptions &amp; Grants
                </div>
                <div className="divide-y divide-slate-100">
                  {pointTxs.slice(0, 12).map((tx) => (
                    <div
                      key={tx.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div>
                        <p className="font-medium text-slate-900">{tx.note}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          {tx.txId ? `${tx.txId} · ` : ''}
                          {new Date(tx.timestamp).toLocaleString()}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-semibold ${
                          tx.type === 'PointsRedeem' ? 'text-violet-700' : 'text-emerald-700'
                        }`}
                      >
                        {tx.type === 'PointsRedeem' && typeof tx.amountIon === 'number'
                          ? `+${tx.amountIon.toFixed(1)} ION`
                          : 'GRANT'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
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
                  const eligible = getEligibleTierRewardsForCard(card, registry, nowMs);
                  const cardBoost = Math.max(0, Number(card.rewardBoostPct ?? 0));
                  const isUpgrading = upgradingCardId === card.id;
                  const targetRTObj = rewardTiers.find((rt) => rt.id === upgradeTargetRTierId);
                  const cardDefaultRT = tier.defaultRewardTierId
                    ? rewardTiers.find((rt) => rt.id === tier.defaultRewardTierId)
                    : undefined;
                  const unlockedRank = Math.max(rTier.rank, cardDefaultRT?.rank ?? 1);
                  const estFee =
                    !targetRTObj || isGovTeller || canManageRewards || targetRTObj.rank <= unlockedRank
                      ? 0
                      : calculateRewardTierUpgradeFeeEmr(unlockedRank, targetRTObj.rank);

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
                          {cardBoost > 0 && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-100 text-amber-800 border border-amber-300 rounded">
                              +{cardBoost}% Boost
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <span className="text-[10px] text-slate-500">
                          Reward Tier R{rTier.rank} · <strong className="text-violet-700 font-mono">{resolveCardPointsRate(card, registry)} pts/EMR</strong>
                          {cardBoost > 0 ? ` · +${cardBoost}% extra cashback` : ''}
                        </span>
                        {canManageRewards || isGovTeller ? (
                          <button
                            type="button"
                            onClick={() => handleOpenUpgradeRewards(card)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                          >
                            <TrendingUp className="w-3 h-3" />
                            {isUpgrading ? 'Close' : 'Change Tier / Rewards'}
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
                            <Lock className="w-3 h-3 text-slate-400" />
                            Teller / Manager only
                          </span>
                        )}
                      </div>

                      {isUpgrading && (canManageRewards || isGovTeller) && (
                        <div className="bg-white border border-indigo-200 rounded-md p-2.5 space-y-2 text-[11px]">
                          <p className="font-semibold text-indigo-950">
                            Change Card Tier &amp; Rewards Settings
                          </p>
                          {(canManageRewards || isGovTeller) && (
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Card Tier (fix wrong tier picked when issuing)
                              </label>
                              <select
                                value={upgradeTargetCTierId}
                                onChange={(e) => {
                                  const nextId = e.target.value;
                                  setUpgradeTargetCTierId(nextId);
                                  const match = cardTiers.find((t) => t.id === nextId);
                                  if (match?.defaultRewardTierId) {
                                    setUpgradeTargetRTierId(match.defaultRewardTierId);
                                  }
                                }}
                                className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded"
                              >
                                {cardTiers
                                  .filter(
                                    (t) =>
                                      !card.cardNetwork ||
                                      t.networks.includes(card.cardNetwork as 'Visa' | 'Mastercard')
                                  )
                                  .map((t) => {
                                    const issued = getCardTierIssuedCount(t.id, bankCards);
                                    const hasCap = typeof t.maxSupply === 'number' && t.maxSupply > 0;
                                    return (
                                      <option key={t.id} value={t.id}>
                                        [{getRarityMeta(t.rarity).shortLabel}] {t.name} (R{t.rank})
                                        {hasCap ? ` · ${issued}/${t.maxSupply}` : ''}
                                      </option>
                                    );
                                  })}
                              </select>
                            </div>
                          )}
                          <div className={`grid gap-2 ${canManageRewards || isGovTeller ? 'grid-cols-2' : 'grid-cols-1'}`}>
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Target Reward Tier
                              </label>
                              <select
                                value={upgradeTargetRTierId}
                                onChange={(e) => setUpgradeTargetRTierId(e.target.value)}
                                className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded"
                              >
                                {rewardTiers.map((rt) => {
                                  const f =
                                    isGovTeller || canManageRewards || rt.rank <= unlockedRank
                                      ? 'Free'
                                      : `${calculateRewardTierUpgradeFeeEmr(unlockedRank, rt.rank).toLocaleString()} EMR`;
                                  return (
                                    <option key={rt.id} value={rt.id}>
                                      {rt.name} (R{rt.rank}) — {f}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            {(canManageRewards || isGovTeller) && (
                              <div>
                                <label className="block text-[10px] text-slate-500 mb-0.5">
                                  Cashback Boost % (0–25)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  max={25}
                                  step="0.5"
                                  value={upgradeBoostPct}
                                  onChange={(e) => setUpgradeBoostPct(Number(e.target.value))}
                                  className="w-full px-2 py-1 text-xs font-mono bg-slate-50 border border-slate-300 rounded"
                                />
                              </div>
                            )}
                          </div>
                          {(canManageRewards || isGovTeller) && (
                            <div>
                              <label className="block text-[10px] text-slate-500 mb-0.5">
                                Custom Points Rate (pts per 1 EMR, blank = tier default {resolveCardTier(card, registry).pointsPerEmr ?? 1})
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={25}
                                step="0.25"
                                value={upgradePointsRate}
                                onChange={(e) => setUpgradePointsRate(e.target.value)}
                                placeholder={`Tier default (${resolveCardTier(card, registry).pointsPerEmr ?? 1})`}
                                className="w-full px-2 py-1 text-xs font-mono bg-slate-50 border border-slate-300 rounded"
                              />
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-mono text-slate-600">
                              {estFee > 0 ? `Fee: ${estFee.toLocaleString()} EMR` : 'Free update'}
                            </span>
                            <button
                              type="button"
                              disabled={busy || !targetRTObj}
                              onClick={() => void handleConfirmUpgradeRewards(card)}
                              className="px-2.5 py-1 text-[10px] font-semibold bg-indigo-700 text-white rounded hover:bg-indigo-800 disabled:opacity-45 cursor-pointer"
                            >
                              {estFee > 0 ? `Pay ${estFee.toLocaleString()} & Upgrade` : 'Apply Upgrade'}
                            </button>
                          </div>
                        </div>
                      )}

                      {eligible.length === 0 ? (
                        <p className="text-[11px] text-slate-500">
                          No claimable rewards active for {tier.name} (R{tier.rank}) / {rTier.name} yet.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {eligible.map((r) => {
                            const sched = isRewardScheduleActive(r, nowMs);
                            return (
                              <div
                                key={r.id}
                                className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-slate-900 truncate flex items-center gap-1">
                                    <Gift className="w-3 h-3 text-amber-600 shrink-0" />
                                    {r.title}
                                  </p>
                                  <p className="text-[10px] text-slate-500 flex flex-wrap items-center gap-1">
                                    <span
                                      className={`px-1 py-0.2 rounded font-mono text-[9px] font-bold inline-flex items-center gap-0.5 ${
                                        sched.status === 'live'
                                          ? 'bg-amber-100 text-amber-800'
                                          : sched.status === 'recurring'
                                          ? 'bg-violet-100 text-violet-900'
                                          : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {sched.status === 'recurring' && (
                                        <Repeat className="w-2.5 h-2.5" />
                                      )}
                                      {sched.status === 'live'
                                        ? sched.label
                                        : sched.status === 'recurring'
                                        ? `FIXED · ${sched.label.toUpperCase()}`
                                        : 'FIXED'}
                                    </span>
                                    <span>Card ≥ R{r.minTierRank}</span>
                                    {r.bonusEmr ? <span>· +{r.bonusEmr.toLocaleString()} EMR</span> : null}
                                    {r.perkLabel ? <span>· {r.perkLabel}</span> : null}
                                  </p>
                                </div>
                                {r.claimed ? (
                                  <span className="text-[10px] font-mono text-emerald-700 shrink-0">
                                    {r.isRecurring
                                      ? `Used (${countRecurringRedemptionsInPeriod(
                                          card.claimedTierRewardIds,
                                          r.id,
                                          r.recurrenceCadence,
                                          nowMs
                                        )}/${r.recurrenceLimitPerPeriod ?? 1})`
                                      : 'Claimed'}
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
                            );
                          })}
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
                    Choose Transaction from Card List (
                    {gambleTxs.filter((t) => !t.alreadyGambled && !t.gambleBlockedByOffer).length} eligible)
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
                        const blockedByOffer = Boolean(tx.gambleBlockedByOffer) && !tx.alreadyGambled;
                        const lockedByCooldown =
                          !cooldownStatus?.canGambleNow && !tx.alreadyGambled && !blockedByOffer;
                        return (
                          <button
                            key={tx.id}
                            type="button"
                            disabled={
                              tx.alreadyGambled || blockedByOffer || isSpinning || lockedByCooldown
                            }
                            onClick={() => {
                              setSelectedTxId(tx.id);
                              setLastSpinResult(null);
                            }}
                            className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition ${
                              tx.alreadyGambled
                                ? 'bg-slate-50 text-slate-400 cursor-not-allowed'
                                : blockedByOffer
                                ? 'bg-amber-50/60 text-slate-500 cursor-not-allowed'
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
                              ) : blockedByOffer ? (
                                <p className="text-[10px] font-semibold text-amber-700 inline-flex items-center gap-0.5">
                                  <Lock className="w-2.5 h-2.5" />
                                  No Gamble ({tx.gambleBlockedOfferTitle || 'Offer'})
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

            {/* 3. Merged Reward & Offer Creator (Fixed OR Limited-Time + Claimable OR Cashback + Multi-Store & Categories + First Payment) */}
            <form
              onSubmit={(e) => void handleAddRewardRule(e)}
              className="lg:col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Gift className="w-3.5 h-3.5 text-emerald-700" />
                  Add Reward / Offer (Fixed or Limited-Time)
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyRewardPreset('first_100_5pct')}
                    className="px-2 py-1 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                  >
                    Preset: 1st 100+ EMR → 5%
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRewardPreset('recurring_50_weekly')}
                    className="px-2 py-1 text-[10px] font-semibold bg-violet-50 text-violet-900 border border-violet-200 rounded hover:bg-violet-100 cursor-pointer inline-flex items-center gap-1"
                  >
                    <Repeat className="w-2.5 h-2.5" />
                    Preset: 50% Weekly
                  </button>
                  <button
                    type="button"
                    onClick={() => applyRewardPreset('food_5pct_14d')}
                    className="px-2 py-1 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                  >
                    Preset: Food 5% (14d)
                  </button>
                </div>
              </div>

              {/* Fixed vs Recurring (Fixed) vs Limited-Time Toggle + Mode Toggle */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                <div className="flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded-md p-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setNewRuleIsFixed(true);
                      setNewRuleIsRecurring(false);
                    }}
                    className={`flex-1 min-w-[70px] px-2 py-1 text-[10px] sm:text-[11px] font-semibold rounded cursor-pointer ${
                      newRuleIsFixed && !newRuleIsRecurring
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Fixed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewRuleIsFixed(true);
                      setNewRuleIsRecurring(true);
                      setNewRuleFirstPaymentOnly(false);
                    }}
                    className={`flex-1 min-w-[100px] px-2 py-1 text-[10px] sm:text-[11px] font-semibold rounded cursor-pointer inline-flex items-center justify-center gap-1 ${
                      newRuleIsRecurring
                        ? 'bg-violet-700 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Repeat className="w-3 h-3 shrink-0" />
                    <span>Recurring (Fixed)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewRuleIsFixed(false);
                      setNewRuleIsRecurring(false);
                    }}
                    className={`flex-1 min-w-[85px] px-2 py-1 text-[10px] sm:text-[11px] font-semibold rounded cursor-pointer ${
                      !newRuleIsFixed && !newRuleIsRecurring
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Limited-Time
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1 bg-white border border-slate-200 rounded-md p-1 min-w-0">
                  <button
                    type="button"
                    onClick={() => setNewRuleMode('cashback')}
                    className={`flex-1 min-w-[110px] px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      newRuleMode === 'cashback'
                        ? 'bg-emerald-700 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Cashback Offer (Spend)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewRuleMode('claimable_bonus')}
                    className={`flex-1 min-w-[110px] px-2 py-1 text-[11px] font-semibold rounded cursor-pointer ${
                      newRuleMode === 'claimable_bonus'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Claimable Bonus (Perk)
                  </button>
                </div>
              </div>

              {/* Recurring Fixed Reward schedule inputs */}
              {newRuleIsRecurring && (
                <div className="bg-violet-50/70 border border-violet-200 rounded-md p-2.5 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[10px] text-violet-950 font-medium mb-0.5">
                        Repeats Every (Fixed Schedule)
                      </label>
                      <select
                        value={newRuleRecurrenceCadence}
                        onChange={(e) =>
                          setNewRuleRecurrenceCadence(e.target.value as RewardRecurrenceCadence)
                        }
                        className="w-full px-2 py-1 text-[11px] bg-white border border-violet-300 rounded"
                      >
                        {RECURRENCE_CADENCE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] text-violet-950 font-medium mb-0.5">
                        Custom Schedule Label (optional)
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={newRuleRecurrenceLabel}
                        onChange={(e) => setNewRuleRecurrenceLabel(e.target.value)}
                        placeholder="e.g. Wednesday, 1st of Month"
                        className="w-full px-2 py-1 text-[11px] bg-white border border-violet-300 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-violet-950 font-medium mb-0.5">
                        Uses Per Period (0 = unlimited)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={99}
                        value={newRuleRecurrenceLimit}
                        onChange={(e) => setNewRuleRecurrenceLimit(Number(e.target.value))}
                        className="w-full px-2 py-1 text-[11px] font-mono bg-white border border-violet-300 rounded"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-violet-900 bg-white/80 border border-violet-200 rounded px-2 py-1">
                    <strong>Recurring Fixed Preview:</strong>{' '}
                    {newRuleMode === 'cashback'
                      ? `${Number(newRuleCashbackPct) > 0 ? `${newRuleCashbackPct}% off/back` : ''}${Number(newRuleCashbackPct) > 0 && Number(newRuleFixedBonus) > 0 ? ' + ' : ''}${Number(newRuleFixedBonus) > 0 ? `${newRuleFixedBonus} EMR` : ''}`
                      : `${Number(newRuleFixedBonus) > 0 ? `+${newRuleFixedBonus} EMR` : ''}${newRulePerkLabel.trim() ? ` ${newRulePerkLabel.trim()}` : 'Perk'}`}{' '}
                    {newRuleMode === 'cashback' &&
                    (newRuleMerchantDocIds.length > 0 || newRuleMerchantCategories.length > 0)
                      ? `at ${[
                          ...newRuleMerchantDocIds.map((d) => merchantNameByDoc.get(d) || d),
                          ...newRuleMerchantCategories,
                        ].join(' / ')} `
                      : 'at any store '}
                    <strong>
                      {getRecurrenceDisplayLabel({
                        recurrenceCadence: newRuleRecurrenceCadence,
                        recurrenceLabel: newRuleRecurrenceLabel,
                      }).toLowerCase()}
                    </strong>{' '}
                    (Fixed ·{' '}
                    {Math.max(0, Math.floor(Number(newRuleRecurrenceLimit) || 0)) > 0
                      ? `${Math.floor(Number(newRuleRecurrenceLimit))}× per period`
                      : 'unlimited per period'}
                    )
                  </p>
                </div>
              )}

              {/* Limited-time schedule inputs */}
              {!newRuleIsFixed && !newRuleIsRecurring && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-amber-50/70 border border-amber-200 rounded-md p-2.5">
                  <div>
                    <label className="block text-[10px] text-amber-900 font-medium mb-0.5">
                      Start (optional)
                    </label>
                    <input
                      type="datetime-local"
                      value={newRuleStartsAt}
                      onChange={(e) => setNewRuleStartsAt(e.target.value)}
                      className="w-full px-2 py-1 text-[11px] bg-white border border-amber-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-amber-900 font-medium mb-0.5">
                      End / Expires
                    </label>
                    <input
                      type="datetime-local"
                      value={newRuleEndsAt}
                      onChange={(e) => setNewRuleEndsAt(e.target.value)}
                      className="w-full px-2 py-1 text-[11px] bg-white border border-amber-300 rounded"
                    />
                  </div>
                  <div className="flex items-end gap-1">
                    {[7, 14, 30].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() =>
                          setNewRuleEndsAt(
                            new Date(Date.now() + days * 86400000).toISOString().slice(0, 16)
                          )
                        }
                        className="flex-1 py-1 text-[10px] font-mono font-semibold bg-white border border-amber-300 text-amber-900 rounded hover:bg-amber-100 cursor-pointer"
                      >
                        +{days}d
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newRuleTitle}
                  onChange={(e) => setNewRuleTitle(e.target.value)}
                  placeholder={
                    newRuleIsRecurring
                      ? 'e.g. 50% Off at Central Bakery Every Week'
                      : newRuleMode === 'cashback'
                      ? 'e.g. First 100+ EMR Payment · 5% Back'
                      : 'e.g. Platinum Welcome Bonus'
                  }
                  className="sm:col-span-2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                />
                <select
                  value={newRuleRewardTierId}
                  onChange={(e) => setNewRuleRewardTierId(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                >
                  <option value="">Any Reward Tier</option>
                  {rewardTiers.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      Offer Tier: {rt.name} (R{rt.rank})
                    </option>
                  ))}
                </select>
              </div>

              {/* Numeric / Value controls */}
              {newRuleMode === 'cashback' ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-1.5">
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
                  </div>

                  {/* First Payment Only option (hidden for recurring fixed rewards) */}
                  {!newRuleIsRecurring && (
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/70 border border-indigo-200 rounded-md px-2.5 py-1.5 text-[11px]">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-indigo-950">
                        <input
                          type="checkbox"
                          checked={newRuleFirstPaymentOnly}
                          onChange={(e) => setNewRuleFirstPaymentOnly(e.target.checked)}
                        />
                        First payment only (one-time per card)
                      </label>
                      {newRuleFirstPaymentOnly && (
                        <select
                          value={newRuleFirstPaymentScope}
                          onChange={(e) =>
                            setNewRuleFirstPaymentScope(
                              e.target.value as 'first_qualifying_tx' | 'first_ever_tx'
                            )
                          }
                          className="px-2 py-0.5 text-[10px] bg-white border border-indigo-300 rounded"
                        >
                          <option value="first_qualifying_tx">First qualifying payment (≥ Min EMR)</option>
                          <option value="first_ever_tx">Card&apos;s first-ever payment only</option>
                        </select>
                      )}
                    </div>
                  )}

                  {/* Optional: Disable Mastercard gambling when this offer applies */}
                  <div className="bg-amber-50/70 border border-amber-200 rounded-md px-2.5 py-1.5 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium text-amber-950">
                      <input
                        type="checkbox"
                        checked={newRuleDisableGamble}
                        onChange={(e) => setNewRuleDisableGamble(e.target.checked)}
                      />
                      Disable gambling on transactions using this offer (optional)
                    </label>
                  </div>

                  {/* Multi-Store & Category OR Matcher */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold text-slate-600 uppercase">
                        Categories (OR matched · {newRuleMerchantCategories.length === 0 ? 'All' : newRuleMerchantCategories.length})
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {MERCHANT_REWARD_CATEGORIES.map((cat) => {
                          const active = newRuleMerchantCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() =>
                                toggleStringItem(
                                  newRuleMerchantCategories,
                                  cat,
                                  setNewRuleMerchantCategories
                                )
                              }
                              className={`px-2 py-1 text-[10px] font-medium rounded border cursor-pointer ${
                                active
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                              }`}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold text-slate-600 uppercase">
                        Specific Stores (Multi-select · {newRuleMerchantDocIds.length === 0 ? 'All' : newRuleMerchantDocIds.length})
                      </p>
                      {merchants.length === 0 ? (
                        <p className="text-[10px] text-slate-400 italic">No registered stores yet.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto bg-white border border-slate-200 rounded p-1.5">
                          {merchants.map((m) => {
                            const active = newRuleMerchantDocIds.includes(m.docId);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() =>
                                  toggleStringItem(
                                    newRuleMerchantDocIds,
                                    m.docId,
                                    setNewRuleMerchantDocIds
                                  )
                                }
                                className={`px-2 py-0.5 text-[10px] rounded border cursor-pointer ${
                                  active
                                    ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                                    : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                {m.businessName || m.docId}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[10px] font-semibold text-slate-600 uppercase">
                      Store Chains / Groups (e.g. Starbara, Civic Bank · {newRuleChainGroups.length === 0 ? 'None' : newRuleChainGroups.length})
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {knownChainGroups.map((cg) => {
                        const active = newRuleChainGroups.includes(cg);
                        return (
                          <button
                            key={cg}
                            type="button"
                            onClick={() =>
                              toggleStringItem(newRuleChainGroups, cg, setNewRuleChainGroups)
                            }
                            className={`px-2 py-0.5 text-[10px] rounded border cursor-pointer ${
                              active
                                ? 'bg-indigo-700 text-white border-indigo-700 font-semibold'
                                : 'bg-white text-indigo-800 border-indigo-200 hover:bg-indigo-50'
                            }`}
                          >
                            {cg}
                          </button>
                        );
                      })}
                      {newRuleChainGroups
                        .filter((cg) => !knownChainGroups.includes(cg))
                        .map((cg) => (
                          <button
                            key={cg}
                            type="button"
                            onClick={() =>
                              toggleStringItem(newRuleChainGroups, cg, setNewRuleChainGroups)
                            }
                            className="px-2 py-0.5 text-[10px] rounded border bg-indigo-700 text-white border-indigo-700 font-semibold cursor-pointer"
                          >
                            {cg} ×
                          </button>
                        ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newRuleChainInput}
                        onChange={(e) => setNewRuleChainInput(e.target.value)}
                        placeholder="Add chain name (e.g. Starbara)"
                        className="px-2 py-1 text-[10px] bg-white border border-slate-300 rounded w-48"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const clean = newRuleChainInput.trim();
                          if (!clean) return;
                          if (!newRuleChainGroups.includes(clean)) {
                            setNewRuleChainGroups((prev) => [...prev, clean]);
                          }
                          setNewRuleChainInput('');
                        }}
                        className="px-2 py-1 text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200 rounded hover:bg-indigo-100 cursor-pointer"
                      >
                        + Add Chain
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500">Min Card Tier</label>
                    <select
                      value={newRuleMinTierRank}
                      onChange={(e) => setNewRuleMinTierRank(Number(e.target.value))}
                      className="w-full px-1.5 py-1.5 text-xs bg-white border border-slate-300 rounded"
                    >
                      <option value={0}>Any (R1+)</option>
                      {cardTiers.map((t) => (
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
                      value={newRuleFixedBonus}
                      onChange={(e) => setNewRuleFixedBonus(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500">Perk Label</label>
                    <input
                      type="text"
                      value={newRulePerkLabel}
                      onChange={(e) => setNewRulePerkLabel(e.target.value)}
                      placeholder="e.g. Free Rail Pass"
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-slate-600">Cards:</span>
                  {(['Visa', 'Mastercard'] as const).map((n) => (
                    <label key={n} className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newRuleNets.includes(n)}
                        onChange={() => toggleNet(newRuleNets, n, setNewRuleNets)}
                      />
                      {n === 'Mastercard' ? 'Mastercard' : 'Visa'}
                    </label>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-4 py-1.5 text-xs font-semibold text-white rounded cursor-pointer disabled:opacity-45 ${
                    newRuleIsFixed
                      ? 'bg-emerald-700 hover:bg-emerald-800'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  Save {newRuleIsFixed ? 'Fixed' : 'Limited-Time'}{' '}
                  {newRuleMode === 'cashback' ? 'Cashback Offer' : 'Claimable Reward'}
                </button>
              </div>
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
                if (editingCTierId === t.id) {
                  return (
                    <form
                      key={t.id}
                      onSubmit={(e) => void handleSaveEditCardTier(e)}
                      className="border border-indigo-300 bg-indigo-50/50 rounded-md p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase text-indigo-800">
                          Editing Card Tier
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingCTierId(null)}
                          className="p-0.5 rounded text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label="Cancel editing card tier"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="text"
                          required
                          value={editCTierName}
                          onChange={(e) => setEditCTierName(e.target.value)}
                          placeholder="Tier name"
                          className="col-span-2 px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={editCTierRank}
                          onChange={(e) => setEditCTierRank(Number(e.target.value))}
                          title="Rank"
                          className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={editCTierRarity}
                          onChange={(e) => setEditCTierRarity(e.target.value as TierRarity)}
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {RARITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editCTierColor}
                          onChange={(e) =>
                            setEditCTierColor(e.target.value as NonNullable<CardTierDef['colorHint']>)
                          }
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {TIER_COLORS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      {editCTierRarity === 'unique_limited' && (
                        <div>
                          <label className="block text-[10px] text-slate-600 mb-0.5">
                            Max Supply Cap (0 = unlimited)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={999}
                            value={editCTierMaxSupply}
                            onChange={(e) => setEditCTierMaxSupply(Number(e.target.value))}
                            className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                          />
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={editCTierDefaultRTierId}
                          onChange={(e) => setEditCTierDefaultRTierId(e.target.value)}
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          <option value="">Auto Reward Tier</option>
                          {rewardTiers.map((rt) => (
                            <option key={rt.id} value={rt.id}>
                              {rt.name} (R{rt.rank})
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-2.5 text-[11px] px-1">
                          {(['Visa', 'Mastercard'] as const).map((n) => (
                            <label key={n} className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editCTierNets.includes(n)}
                                onChange={() => toggleNet(editCTierNets, n, setEditCTierNets)}
                              />
                              {n === 'Mastercard' ? 'MC' : 'Visa'}
                            </label>
                          ))}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={editCTierUnlockReq}
                        onChange={(e) => setEditCTierUnlockReq(e.target.value)}
                        placeholder="Unlock requirement (optional)"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                      <input
                        type="text"
                        value={editCTierDesc}
                        onChange={(e) => setEditCTierDesc(e.target.value)}
                        placeholder="Description (optional)"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                      <div className="flex items-center gap-2">
                        <label className="text-[10px] text-slate-600">
                          Points earned per 1 EMR:
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={25}
                          step="0.25"
                          value={editCTierPointsRate}
                          onChange={(e) => setEditCTierPointsRate(e.target.value)}
                          className="w-24 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingCTierId(null)}
                          className="px-2.5 py-1 text-[10px] font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-2.5 py-1 text-[10px] font-semibold bg-indigo-700 text-white rounded hover:bg-indigo-800 disabled:opacity-45 cursor-pointer"
                        >
                          Save Changes
                        </button>
                      </div>
                    </form>
                  );
                }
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
                        {rm.label} · {t.networks.join('/')} · {t.pointsPerEmr ?? 1} pts/EMR
                        {t.maxSupply ? ` · ${issued}/${t.maxSupply}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStartEditCardTier(t)}
                        className="p-1.5 rounded text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Edit card tier"
                        aria-label={`Edit card tier ${t.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {cardTiers.length > 1 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteCardTier(t.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          title="Delete card tier"
                          aria-label={`Delete card tier ${t.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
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
                if (editingRTierId === rt.id) {
                  return (
                    <form
                      key={rt.id}
                      onSubmit={(e) => void handleSaveEditRewardTier(e)}
                      className="border border-emerald-300 bg-emerald-50/50 rounded-md p-2.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase text-emerald-800">
                          Editing Reward Tier
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingRTierId(null)}
                          className="p-0.5 rounded text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label="Cancel editing reward tier"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="text"
                          required
                          value={editRTierName}
                          onChange={(e) => setEditRTierName(e.target.value)}
                          placeholder="Reward tier name"
                          className="col-span-2 px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={editRTierRank}
                          onChange={(e) => setEditRTierRank(Number(e.target.value))}
                          title="Rank"
                          className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={editRTierRarity}
                          onChange={(e) => setEditRTierRarity(e.target.value as TierRarity)}
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {RARITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editRTierColor}
                          onChange={(e) =>
                            setEditRTierColor(e.target.value as NonNullable<RewardTierDef['colorHint']>)
                          }
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {TIER_COLORS.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        value={editRTierPerk}
                        onChange={(e) => setEditRTierPerk(e.target.value)}
                        placeholder="Perk summary (optional)"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                      <input
                        type="text"
                        value={editRTierDesc}
                        onChange={(e) => setEditRTierDesc(e.target.value)}
                        placeholder="Description (optional)"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingRTierId(null)}
                          className="px-2.5 py-1 text-[10px] font-medium bg-white border border-slate-300 text-slate-700 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-2.5 py-1 text-[10px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 disabled:opacity-45 cursor-pointer"
                        >
                          Save Changes
                        </button>
                      </div>
                    </form>
                  );
                }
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
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleStartEditRewardTier(rt)}
                        className="p-1.5 rounded text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        title="Edit reward tier"
                        aria-label={`Edit reward tier ${rt.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {rewardTiers.length > 1 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteRewardTier(rt.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          title="Delete reward tier"
                          aria-label={`Delete reward tier ${rt.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="md:col-span-2 space-y-1.5 pt-2 border-t border-slate-200">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                All Rewards &amp; Offers — Fixed &amp; Limited-Time ({rewardRules.length + tierRewards.length})
              </p>
              {rewardRules.length === 0 && tierRewards.length === 0 ? (
                <p className="text-[11px] text-slate-400 italic">None configured yet.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {rewardRules.map((r) => {
                    const sched = isRewardScheduleActive(r, nowMs);
                    const targetLabels = [
                      ...(r.merchantDocIds || []).map((d) => merchantNameByDoc.get(d) || d),
                      ...(r.merchantCategories || []),
                    ];
                    return (
                      <div
                        key={r.id}
                        className="flex items-start justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <p className={`font-medium truncate ${r.enabled ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                              {r.title}
                            </p>
                            <span
                              className={`px-1 py-0.2 rounded font-mono text-[9px] font-bold border inline-flex items-center gap-0.5 ${
                                sched.status === 'expired'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : sched.status === 'live'
                                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                                  : sched.status === 'recurring'
                                  ? 'bg-violet-50 text-violet-900 border-violet-300'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {sched.status === 'recurring' && <Repeat className="w-2.5 h-2.5" />}
                              {sched.status === 'fixed'
                                ? 'FIXED'
                                : sched.status === 'recurring'
                                ? `RECURRING · ${sched.label.toUpperCase()}`
                                : sched.label.toUpperCase()}
                            </span>
                            <span className="px-1 py-0.2 rounded font-mono text-[9px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              {r.rewardMode === 'claimable_bonus' ? 'CLAIMABLE' : 'CASHBACK'}
                            </span>
                            {r.isRecurring && (
                              <span className="px-1 py-0.2 rounded font-mono text-[9px] font-semibold bg-white text-violet-800 border border-violet-200">
                                {(r.recurrenceLimitPerPeriod ?? 1) > 0
                                  ? `${r.recurrenceLimitPerPeriod ?? 1}×/PERIOD`
                                  : 'UNLIMITED'}
                              </span>
                            )}
                            {r.firstPaymentOnly && !r.isRecurring && (
                              <span className="px-1 py-0.2 rounded font-mono text-[9px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                                1ST PAY
                              </span>
                            )}
                            {r.disableGamble && (
                              <span className="px-1 py-0.2 rounded font-mono text-[9px] font-semibold bg-amber-50 text-amber-800 border border-amber-300">
                                NO GAMBLE
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-500">
                            {r.networks.join('/')}
                            {r.rewardMode === 'claimable_bonus'
                              ? `${r.fixedBonusEmr ? ` · +${r.fixedBonusEmr} EMR` : ''}${r.perkLabel ? ` · ${r.perkLabel}` : ''}`
                              : ` · ${r.cashbackPct || 0}%${r.fixedBonusEmr ? ` +${r.fixedBonusEmr}` : ''}${r.minSpendEmr ? ` · ≥${r.minSpendEmr} EMR` : ''} · ${r.payoutDelayDays ?? 7}d`}
                            {targetLabels.length > 0 ? ` · ${targetLabels.join(' OR ')}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {r.rewardMode !== 'claimable_bonus' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleRuleDisableGamble(r.id)}
                              className={`px-1.5 py-0.5 text-[10px] border rounded disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                                r.disableGamble
                                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                                  : 'border-slate-300 text-slate-600 hover:bg-slate-100'
                              }`}
                              title="Toggle whether Mastercard gambling is disabled when this offer applies"
                            >
                              {r.disableGamble ? 'Allow Gamble' : 'No Gamble'}
                            </button>
                          )}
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
                            title="Delete reward"
                            aria-label={`Delete reward ${r.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {tierRewards.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-start justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-2"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1">
                          <p className="font-medium text-slate-900 truncate">{r.title}</p>
                          <span className="px-1 py-0.2 rounded font-mono text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            FIXED
                          </span>
                          <span className="px-1 py-0.2 rounded font-mono text-[9px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                            CLAIMABLE
                          </span>
                        </div>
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
                        title="Delete reward"
                        aria-label={`Delete reward ${r.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Points Redemption Catalog Manager */}
          <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white">
            <h4 className="text-xs font-semibold text-slate-900">
              Points Redemption Catalog ({rewardCatalog.length})
            </h4>
            <form onSubmit={(e) => void handleAddCatalogItem(e)} className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
              <input
                type="text"
                required
                value={newCatTitle}
                onChange={(e) => setNewCatTitle(e.target.value)}
                placeholder="Reward title (e.g. Free Starbara Coffee)"
                className="sm:col-span-2 px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded"
              />
              <select
                value={newCatKind}
                onChange={(e) => setNewCatKind(e.target.value as RewardRedemptionKind)}
                className="px-2 py-1.5 bg-slate-50 border border-slate-300 rounded"
              >
                <option value="emr_credit">EMR Cash Credit</option>
                <option value="credit_bill">Credit Card Bill Credit</option>
                <option value="mat_ion">MAT Vault ION</option>
                <option value="perk_voucher">Perk / Store Voucher</option>
              </select>
              <input
                type="number"
                min={1}
                value={newCatCost}
                onChange={(e) => setNewCatCost(e.target.value)}
                placeholder="Points cost"
                className="px-2 py-1.5 font-mono bg-slate-50 border border-slate-300 rounded"
              />
              {newCatKind === 'mat_ion' ? (
                <input
                  type="number"
                  min={0.1}
                  step="0.1"
                  value={newCatIon}
                  onChange={(e) => setNewCatIon(e.target.value)}
                  placeholder="ION value"
                  className="px-2 py-1.5 font-mono bg-slate-50 border border-slate-300 rounded"
                />
              ) : newCatKind === 'perk_voucher' ? (
                <input
                  type="text"
                  value={newCatVoucher}
                  onChange={(e) => setNewCatVoucher(e.target.value)}
                  placeholder="Voucher label"
                  className="px-2 py-1.5 bg-slate-50 border border-slate-300 rounded"
                />
              ) : (
                <input
                  type="number"
                  min={1}
                  value={newCatEmr}
                  onChange={(e) => setNewCatEmr(e.target.value)}
                  placeholder="EMR value"
                  className="px-2 py-1.5 font-mono bg-slate-50 border border-slate-300 rounded"
                />
              )}
              <button
                type="submit"
                disabled={busy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-700 hover:bg-violet-800 rounded cursor-pointer"
              >
                + Add Item
              </button>
              <input
                type="text"
                value={newCatDesc}
                onChange={(e) => setNewCatDesc(e.target.value)}
                placeholder="Optional short description..."
                className="sm:col-span-6 px-2.5 py-1 text-[11px] bg-slate-50 border border-slate-300 rounded"
              />
            </form>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
              {rewardCatalog.map((it) => (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-2 border border-slate-200 rounded-md px-2.5 py-1.5 bg-slate-50/50"
                >
                  <div className="min-w-0">
                    <p className={`font-semibold truncate ${it.enabled ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                      {it.title}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500">
                      {it.pointsCost.toLocaleString()} pts · {it.kind}
                      {it.valueEmr ? ` · ${it.valueEmr} EMR` : ''}
                      {it.valueIon ? ` · ${it.valueIon} ION` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleCatalogItem(it.id)}
                      className="px-1.5 py-0.5 text-[10px] border border-slate-300 rounded bg-white hover:bg-slate-100 cursor-pointer"
                    >
                      {it.enabled ? 'Pause' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCatalogItem(it.id)}
                      className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
