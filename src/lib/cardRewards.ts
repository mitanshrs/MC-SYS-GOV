import {
  BankTransaction,
  CardRewardRule,
  CardTierDef,
  CardTierFixedReward,
  FinanceRecord,
  RegistryMeta,
  RewardRecurrenceCadence,
  RewardRedemptionItem,
  RewardTierDef,
  TierRarity,
} from '../types/civic';
import {
  POINTS_PER_IUG,
  emrToRewardPoints,
  formatDecimalIonBreakdown,
  formatMat,
  generateBankTxId,
  generateDocId,
  getRewardPointsPreview,
  roundIonTenths,
  roundRewardPoints,
} from './currency';

export const DEFAULT_CASHBACK_PAYOUT_DAYS = 7;

export const GAMBLE_COOLDOWN_DEBIT_MS = 24 * 60 * 60 * 1000; // Once per day (24h) for Debit
export const GAMBLE_COOLDOWN_CREDIT_MS = 12 * 60 * 60 * 1000; // Once per 12h for Credit

export const DEFAULT_REWARD_TIERS: RewardTierDef[] = [
  {
    id: 'rtier_starter',
    name: 'Starter Offers',
    rank: 1,
    rarity: 'basic',
    colorHint: 'slate',
    perkSummary: 'Open everyday merchant cashback',
    description: 'Entry offer tier available to all basic Visa & Mastercard holders.',
  },
  {
    id: 'rtier_bronze',
    name: 'Bronze Perks',
    rank: 2,
    rarity: 'basic',
    colorHint: 'sky',
    perkSummary: 'Standard spend bonuses',
    description: 'Unlocks recurring store deals and modest spend-threshold offers.',
  },
  {
    id: 'rtier_silver',
    name: 'Silver Rewards',
    rank: 3,
    rarity: 'hard_to_get',
    colorHint: 'amber',
    perkSummary: 'Boosted cashback & partner offers',
    description: 'Reserved for Gold Select and above — higher cashback caps and bonuses.',
  },
  {
    id: 'rtier_gold_elite',
    name: 'Gold Elite Offers',
    rank: 4,
    rarity: 'hard_to_get',
    colorHint: 'emerald',
    perkSummary: 'Premium merchant & transit perks',
    description: 'Unlocked by Platinum, Signature, and World Elite cards.',
  },
  {
    id: 'rtier_mythic',
    name: 'Mythic VIP Offers',
    rank: 5,
    rarity: 'unique_limited',
    colorHint: 'violet',
    perkSummary: 'Ultra-rare founder & crown exclusives',
    description: 'Top reward tier exclusively for Unique / Limited Edition cardholders.',
  },
];

export const DEFAULT_CARD_TIERS: CardTierDef[] = [
  // Basic Tiers
  {
    id: 'tier_classic',
    name: 'Classic',
    rank: 1,
    rarity: 'basic',
    colorHint: 'slate',
    description: 'Essential Visa & Mastercard for everyday payments.',
    unlockRequirement: 'Open to all citizens',
    defaultRewardTierId: 'rtier_starter',
    pointsPerEmr: 1,
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_plus',
    name: 'Plus',
    rank: 2,
    rarity: 'basic',
    colorHint: 'sky',
    description: 'Everyday upgrade with broader merchant cashback access.',
    unlockRequirement: 'Open account in good standing',
    defaultRewardTierId: 'rtier_bronze',
    pointsPerEmr: 1.25,
    networks: ['Visa', 'Mastercard'],
  },
  // Hard to Get Tiers
  {
    id: 'tier_gold',
    name: 'Gold Select',
    rank: 3,
    rarity: 'hard_to_get',
    colorHint: 'amber',
    description: 'Higher spend perks, partner store offers, and tier bonus EMR.',
    unlockRequirement: '1,500+ EMR balance or credit review',
    defaultRewardTierId: 'rtier_silver',
    pointsPerEmr: 1.5,
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_platinum',
    name: 'Platinum',
    rank: 4,
    rarity: 'hard_to_get',
    colorHint: 'emerald',
    description: 'High-limit prestige card with elevated rewards and lower friction.',
    unlockRequirement: '5,000+ EMR balance & branch approval',
    defaultRewardTierId: 'rtier_gold_elite',
    pointsPerEmr: 2,
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_signature',
    name: 'Signature',
    rank: 5,
    rarity: 'hard_to_get',
    colorHint: 'rose',
    description: 'Visa high-tier flagship for established merchants & civic members.',
    unlockRequirement: '10,000+ EMR credit/balance · Manager approval',
    defaultRewardTierId: 'rtier_gold_elite',
    pointsPerEmr: 2.5,
    networks: ['Visa'],
  },
  {
    id: 'tier_world_elite',
    name: 'World Elite',
    rank: 5,
    rarity: 'hard_to_get',
    colorHint: 'rose',
    description: 'Mastercard flagship card pairing elite offers with the 12h/24h Gamble Wheel.',
    unlockRequirement: '10,000+ EMR credit/balance · Manager approval',
    defaultRewardTierId: 'rtier_gold_elite',
    pointsPerEmr: 2.5,
    networks: ['Mastercard'],
  },
  // Unique / Limited Edition Tiers
  {
    id: 'tier_obsidian_ltd',
    name: 'Obsidian Founders',
    rank: 6,
    rarity: 'unique_limited',
    maxSupply: 10,
    colorHint: 'violet',
    description: 'Limited founding-era edition minted strictly in small numbers.',
    unlockRequirement: 'Limited edition · Only 10 cards worldwide',
    defaultRewardTierId: 'rtier_mythic',
    pointsPerEmr: 3,
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_sovereign_emerald',
    name: 'Sovereign Emerald',
    rank: 7,
    rarity: 'unique_limited',
    maxSupply: 5,
    colorHint: 'emerald',
    description: 'Ultra-rare emerald reserve edition with Mythic VIP offer access.',
    unlockRequirement: 'Unique limited · Only 5 cards worldwide',
    defaultRewardTierId: 'rtier_mythic',
    pointsPerEmr: 4,
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_civic_crown',
    name: 'Civic Crown',
    rank: 8,
    rarity: 'unique_limited',
    maxSupply: 3,
    colorHint: 'amber',
    description: 'One-of-a-kind civic honor card issued solely by government decree.',
    unlockRequirement: 'Invite-only · Strictly 3 cards ever',
    defaultRewardTierId: 'rtier_mythic',
    pointsPerEmr: 5,
    networks: ['Visa', 'Mastercard'],
  },
];

export const DEFAULT_CARD_REWARD_RULES: CardRewardRule[] = [];
export const DEFAULT_CARD_TIER_REWARDS: CardTierFixedReward[] = [];

export type UpsertDocFn = (
  subcollection: string,
  id: string,
  data: Record<string, unknown>,
  isCreate?: boolean
) => Promise<void>;

export function getRarityMeta(rarity?: TierRarity): {
  key: TierRarity;
  label: string;
  shortLabel: string;
  badgeClass: string;
  darkBadgeClass: string;
} {
  switch (rarity) {
    case 'unique_limited':
      return {
        key: 'unique_limited',
        label: 'Unique · Limited',
        shortLabel: 'LIMITED',
        badgeClass: 'bg-violet-100 text-violet-800 border border-violet-300',
        darkBadgeClass: 'bg-violet-500/25 text-violet-200 border border-violet-400/50',
      };
    case 'hard_to_get':
      return {
        key: 'hard_to_get',
        label: 'Hard to Get',
        shortLabel: 'RARE',
        badgeClass: 'bg-amber-100 text-amber-800 border border-amber-300',
        darkBadgeClass: 'bg-amber-500/25 text-amber-200 border border-amber-400/50',
      };
    default:
      return {
        key: 'basic',
        label: 'Basic',
        shortLabel: 'BASIC',
        badgeClass: 'bg-slate-100 text-slate-700 border border-slate-300',
        darkBadgeClass: 'bg-white/10 text-slate-200 border border-white/25',
      };
  }
}

export function getEffectiveCardTiers(registry?: RegistryMeta | null): CardTierDef[] {
  const raw =
    registry?.cardTiers && registry.cardTiers.length > 0
      ? registry.cardTiers
      : DEFAULT_CARD_TIERS;
  return [...raw].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

export function getEffectiveRewardTiers(registry?: RegistryMeta | null): RewardTierDef[] {
  const raw =
    registry?.rewardTiers && registry.rewardTiers.length > 0
      ? registry.rewardTiers
      : DEFAULT_REWARD_TIERS;
  return [...raw].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
}

export function getEffectiveRewardRules(registry?: RegistryMeta | null): CardRewardRule[] {
  return registry?.cardRewardRules ?? DEFAULT_CARD_REWARD_RULES;
}

export function getEffectiveTierRewards(registry?: RegistryMeta | null): CardTierFixedReward[] {
  return [...(registry?.cardTierRewards ?? DEFAULT_CARD_TIER_REWARDS)].sort(
    (a, b) => a.minTierRank - b.minTierRank || a.title.localeCompare(b.title)
  );
}

export function getCardTierIssuedCount(
  tierId: string,
  allCards: FinanceRecord[]
): number {
  return allCards.filter((c) => c.kind === 'card' && c.cardTierId === tierId).length;
}

export function isVisaOrMastercard(card?: Pick<FinanceRecord, 'cardNetwork'> | null): boolean {
  return card?.cardNetwork === 'Visa' || card?.cardNetwork === 'Mastercard';
}

export function isMastercard(card?: Pick<FinanceRecord, 'cardNetwork'> | null): boolean {
  return card?.cardNetwork === 'Mastercard';
}

export function resolveCardTier(
  card: Pick<FinanceRecord, 'cardNetwork' | 'cardTierId' | 'cardTierName' | 'cardTierRank'>,
  registry?: RegistryMeta | null
): {
  id: string;
  name: string;
  rank: number;
  rarity: TierRarity;
  colorHint: NonNullable<CardTierDef['colorHint']>;
  defaultRewardTierId?: string;
  maxSupply?: number;
  pointsPerEmr?: number;
} {
  const tiers = getEffectiveCardTiers(registry);
  if (card.cardTierId) {
    const exact = tiers.find((t) => t.id === card.cardTierId);
    if (exact) {
      return {
        id: exact.id,
        name: exact.name,
        rank: exact.rank,
        rarity: exact.rarity || 'basic',
        colorHint: exact.colorHint || 'slate',
        defaultRewardTierId: exact.defaultRewardTierId,
        maxSupply: exact.maxSupply,
        pointsPerEmr: exact.pointsPerEmr,
      };
    }
  }
  if (card.cardTierName && typeof card.cardTierRank === 'number') {
    const matched = tiers.find((t) => t.rank === card.cardTierRank);
    return {
      id: card.cardTierId || matched?.id || 'tier_custom',
      name: card.cardTierName,
      rank: card.cardTierRank,
      rarity: matched?.rarity || 'basic',
      colorHint: matched?.colorHint || 'slate',
      defaultRewardTierId: matched?.defaultRewardTierId,
      maxSupply: matched?.maxSupply,
      pointsPerEmr: matched?.pointsPerEmr,
    };
  }
  const fallback =
    tiers.find((t) =>
      card.cardNetwork === 'Visa' || card.cardNetwork === 'Mastercard'
        ? t.networks.includes(card.cardNetwork)
        : false
    ) ||
    tiers[0] ||
    DEFAULT_CARD_TIERS[0];
  return {
    id: fallback.id,
    name: fallback.name,
    rank: fallback.rank,
    rarity: fallback.rarity || 'basic',
    colorHint: fallback.colorHint || 'slate',
    defaultRewardTierId: fallback.defaultRewardTierId,
    maxSupply: fallback.maxSupply,
    pointsPerEmr: fallback.pointsPerEmr,
  };
}

export function resolveCardRewardTier(
  card: Pick<
    FinanceRecord,
    'cardNetwork' | 'cardTierId' | 'cardTierName' | 'cardTierRank' | 'rewardTierId' | 'rewardTierName' | 'rewardTierRank'
  >,
  registry?: RegistryMeta | null
): {
  id: string;
  name: string;
  rank: number;
  rarity: TierRarity;
  colorHint: NonNullable<RewardTierDef['colorHint']>;
} {
  const rTiers = getEffectiveRewardTiers(registry);
  // 1. Explicit override stored on the card
  if (card.rewardTierId) {
    const exact = rTiers.find((r) => r.id === card.rewardTierId);
    if (exact) {
      return {
        id: exact.id,
        name: exact.name,
        rank: exact.rank,
        rarity: exact.rarity || 'basic',
        colorHint: exact.colorHint || 'slate',
      };
    }
  }
  if (card.rewardTierName && typeof card.rewardTierRank === 'number') {
    const matched = rTiers.find((r) => r.rank === card.rewardTierRank);
    return {
      id: card.rewardTierId || matched?.id || 'rtier_custom',
      name: card.rewardTierName,
      rank: card.rewardTierRank,
      rarity: matched?.rarity || 'basic',
      colorHint: matched?.colorHint || 'slate',
    };
  }
  // 2. Card Tier's defaultRewardTierId link
  const cTier = resolveCardTier(card, registry);
  if (cTier.defaultRewardTierId) {
    const linked = rTiers.find((r) => r.id === cTier.defaultRewardTierId);
    if (linked) {
      return {
        id: linked.id,
        name: linked.name,
        rank: linked.rank,
        rarity: linked.rarity || 'basic',
        colorHint: linked.colorHint || 'slate',
      };
    }
  }
  // 3. Fallback based on card tier rank mapped across reward tiers
  const bestMatch =
    [...rTiers].reverse().find((r) => r.rank <= Math.min(rTiers[rTiers.length - 1]?.rank || 1, cTier.rank)) ||
    rTiers[0] ||
    DEFAULT_REWARD_TIERS[0];
  return {
    id: bestMatch.id,
    name: bestMatch.name,
    rank: bestMatch.rank,
    rarity: bestMatch.rarity || 'basic',
    colorHint: bestMatch.colorHint || 'slate',
  };
}

export function getTierBadgeClasses(
  colorHint?: CardTierDef['colorHint'],
  onDark = false
): string {
  if (onDark) {
    switch (colorHint) {
      case 'sky':
        return 'bg-sky-500/20 text-sky-200 border border-sky-400/40';
      case 'amber':
        return 'bg-amber-500/20 text-amber-200 border border-amber-400/40';
      case 'emerald':
        return 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40';
      case 'violet':
        return 'bg-violet-500/20 text-violet-200 border border-violet-400/40';
      case 'rose':
        return 'bg-rose-500/20 text-rose-200 border border-rose-400/40';
      default:
        return 'bg-white/10 text-slate-200 border border-white/20';
    }
  }
  switch (colorHint) {
    case 'sky':
      return 'bg-sky-100 text-sky-800 border border-sky-200';
    case 'amber':
      return 'bg-amber-100 text-amber-800 border border-amber-200';
    case 'emerald':
      return 'bg-emerald-100 text-emerald-800 border border-emerald-200';
    case 'violet':
      return 'bg-violet-100 text-violet-800 border border-violet-200';
    case 'rose':
      return 'bg-rose-100 text-rose-800 border border-rose-200';
    default:
      return 'bg-slate-200 text-slate-800 border border-slate-300';
  }
}

export const MERCHANT_REWARD_CATEGORIES = [
  'Food & Tavern',
  'Retail',
  'Services',
  'Logistics',
  'Real Estate',
  'Manufacturing',
  'Other',
] as const;

const FOOD_KEYWORDS = [
  'food',
  'tavern',
  'cafe',
  'coffee',
  'bakery',
  'pizza',
  'burger',
  'diner',
  'restaurant',
  'meal',
  'snack',
  'bistro',
  'kitchen',
  'noodle',
  'sushi',
  'ramen',
  'bar ',
  'steak',
  'taco',
  'deli',
];

export const RECURRENCE_CADENCE_OPTIONS: Array<{
  value: RewardRecurrenceCadence;
  label: string;
  shortLabel: string;
}> = [
  { value: 'daily', label: 'Every Day', shortLabel: 'day' },
  { value: 'weekly', label: 'Every Week', shortLabel: 'week' },
  { value: 'biweekly', label: 'Every 2 Weeks', shortLabel: '2 weeks' },
  { value: 'monthly', label: 'Every Month', shortLabel: 'month' },
  { value: 'quarterly', label: 'Every Quarter', shortLabel: 'quarter' },
  { value: 'yearly', label: 'Every Year', shortLabel: 'year' },
];

export function getRecurrenceDisplayLabel(item: {
  recurrenceCadence?: RewardRecurrenceCadence;
  recurrenceLabel?: string;
}): string {
  const custom = (item.recurrenceLabel || '').trim();
  if (custom) {
    return /^every\s+/i.test(custom) ? custom : `Every ${custom}`;
  }
  const found = RECURRENCE_CADENCE_OPTIONS.find(
    (opt) => opt.value === (item.recurrenceCadence || 'weekly')
  );
  return found ? found.label : 'Every Week';
}

export function getRecurrencePeriodKey(
  cadence: RewardRecurrenceCadence = 'weekly',
  nowMs: number = Date.now()
): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (cadence === 'daily') return `${year}-${month}-${day}`;
  if (cadence === 'monthly') return `${year}-${month}`;
  if (cadence === 'quarterly') {
    const q = Math.floor(d.getMonth() / 3) + 1;
    return `${year}-Q${q}`;
  }
  if (cadence === 'yearly') return `${year}`;
  if (cadence === 'biweekly') {
    const epochDay = Math.floor(nowMs / 86400000);
    const biweek = Math.floor((epochDay + 3) / 14);
    return `BW${biweek}`;
  }
  // ISO week key (YYYY-W##)
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const isoDay = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - isoDay);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function getRecurringMarkerPrefix(ruleId: string, periodKey: string): string {
  return `rec:${ruleId}:${periodKey}`;
}

export function countRecurringRedemptionsInPeriod(
  claimedTierRewardIds: string[] | undefined,
  ruleId: string,
  cadence: RewardRecurrenceCadence = 'weekly',
  nowMs: number = Date.now()
): number {
  if (!claimedTierRewardIds || claimedTierRewardIds.length === 0) return 0;
  const periodKey = getRecurrencePeriodKey(cadence, nowMs);
  const exact = getRecurringMarkerPrefix(ruleId, periodKey);
  const numberedPrefix = `${exact}:`;
  let count = 0;
  for (const m of claimedTierRewardIds) {
    if (m === exact || m.startsWith(numberedPrefix)) {
      count += 1;
    }
  }
  return count;
}

export function appendRecurringClaimMarker(
  existing: string[] | undefined,
  ruleId: string,
  cadence: RewardRecurrenceCadence = 'weekly',
  nowMs: number = Date.now()
): string[] {
  const periodKey = getRecurrencePeriodKey(cadence, nowMs);
  const rulePrefix = `rec:${ruleId}:`;
  const currentPrefix = getRecurringMarkerPrefix(ruleId, periodKey);
  // Prune stale markers from previous periods for the same rule so the 40-slot list stays compact
  const kept = (existing || []).filter(
    (m) => !m.startsWith(rulePrefix) || m === currentPrefix || m.startsWith(`${currentPrefix}:`)
  );
  const currentCount = countRecurringRedemptionsInPeriod(kept, ruleId, cadence, nowMs);
  const nextMarker = currentCount === 0 ? currentPrefix : `${currentPrefix}:${currentCount + 1}`;
  return Array.from(new Set([...kept, nextMarker])).slice(-40);
}

export function isRewardScheduleActive(
  item: {
    isFixed?: boolean;
    isRecurring?: boolean;
    recurrenceCadence?: RewardRecurrenceCadence;
    recurrenceLabel?: string;
    startsAt?: string;
    endsAt?: string;
  },
  nowMs: number = Date.now()
): {
  active: boolean;
  status: 'fixed' | 'recurring' | 'live' | 'upcoming' | 'expired';
  label: string;
} {
  if (item.isRecurring) {
    return {
      active: true,
      status: 'recurring',
      label: getRecurrenceDisplayLabel(item),
    };
  }
  const isFixed = item.isFixed !== false && !item.endsAt;
  if (isFixed) {
    return { active: true, status: 'fixed', label: 'Fixed' };
  }
  const startMs = item.startsAt ? Date.parse(item.startsAt) : NaN;
  const endMs = item.endsAt ? Date.parse(item.endsAt) : NaN;
  if (Number.isFinite(startMs) && nowMs < startMs) {
    return {
      active: false,
      status: 'upcoming',
      label: `Starts ${new Date(startMs).toLocaleDateString()}`,
    };
  }
  if (Number.isFinite(endMs) && nowMs > endMs) {
    return {
      active: false,
      status: 'expired',
      label: `Ended ${new Date(endMs).toLocaleDateString()}`,
    };
  }
  if (Number.isFinite(endMs)) {
    const diffMs = Math.max(0, endMs - nowMs);
    const days = Math.floor(diffMs / 86400000);
    const hours = Math.floor((diffMs % 86400000) / 3600000);
    return {
      active: true,
      status: 'live',
      label: days > 0 ? `${days}d ${hours}h left` : `${Math.max(1, hours)}h left`,
    };
  }
  return { active: true, status: 'live', label: 'Limited-Time' };
}

export function matchesMerchantOrCategory(params: {
  rule: Pick<CardRewardRule, 'merchantDocIds' | 'merchantCategories' | 'chainGroups'>;
  merchantDocId?: string;
  merchantName?: string;
  merchantCategory?: string;
  merchantChainGroup?: string;
}): boolean {
  const { rule, merchantDocId, merchantName, merchantCategory, merchantChainGroup } = params;
  const docIds = (rule.merchantDocIds || []).map((m) => m.trim().toUpperCase()).filter(Boolean);
  const categories = (rule.merchantCategories || []).map((c) => c.trim().toLowerCase()).filter(Boolean);
  const chains = (rule.chainGroups || []).map((cg) => cg.trim().toLowerCase()).filter(Boolean);

  // If neither specific stores, categories, nor chain groups are set, offer matches all spends
  if (docIds.length === 0 && categories.length === 0 && chains.length === 0) return true;

  const normMerchant = (merchantDocId || '').trim().toUpperCase();
  if (normMerchant && docIds.includes(normMerchant)) return true;

  if (chains.length > 0) {
    const normChain = (merchantChainGroup || '').trim().toLowerCase();
    const normName = (merchantName || '').trim().toLowerCase();
    for (const ch of chains) {
      if (normChain && normChain === ch) return true;
      if (normName && (normName === ch || normName.includes(ch))) return true;
    }
  }

  if (categories.length > 0) {
    const normCat = (merchantCategory || '').trim().toLowerCase();
    const normName = (merchantName || '').trim().toLowerCase();
    for (const cat of categories) {
      const catToken = cat.split('&')[0].trim(); // e.g. "food & tavern" -> "food"
      if (normCat && (normCat === cat || normCat.includes(catToken) || cat.includes(normCat))) {
        return true;
      }
      if (catToken === 'food') {
        const hay = `${normCat} ${normName}`;
        if (FOOD_KEYWORDS.some((kw) => hay.includes(kw))) return true;
      }
    }
  }

  return false;
}

export function getFirstPaymentMarkerId(ruleId: string): string {
  return `cbk_first:${ruleId}`;
}

export function calculateRewardTierUpgradeFeeEmr(
  currentRank: number,
  targetRank: number
): number {
  const delta = Math.max(0, targetRank - currentRank);
  return delta * 250;
}

export async function upgradeCardRewardSettings(params: {
  upsertDoc: UpsertDocFn;
  card: FinanceRecord;
  bankAccount: FinanceRecord;
  targetCardTier?: CardTierDef;
  targetRewardTier: RewardTierDef;
  rewardBoostPct?: number;
  feeEmr?: number;
  actorMark: string;
}): Promise<{ feeChargedEmr: number; receiptTxId?: string }> {
  const {
    upsertDoc,
    card,
    bankAccount,
    targetCardTier,
    targetRewardTier,
    rewardBoostPct,
    feeEmr = 0,
    actorMark,
  } = params;
  const cleanFee = Math.max(0, Number(feeEmr.toFixed(2)));
  if (cleanFee > 0 && (bankAccount.emeraldBalance ?? 0) < cleanFee) {
    throw new Error(
      `Insufficient balance on ${bankAccount.docId}. Need ${cleanFee.toLocaleString()} EMR to upgrade rewards.`
    );
  }

  const patch: Record<string, unknown> = {
    rewardTierId: targetRewardTier.id.slice(0, 64),
    rewardTierName: targetRewardTier.name.slice(0, 48),
    rewardTierRank: Math.max(0, Number(targetRewardTier.rank) || 0),
  };
  if (targetCardTier) {
    patch.cardTierId = targetCardTier.id.slice(0, 64);
    patch.cardTierName = targetCardTier.name.slice(0, 48);
    patch.cardTierRank = Math.max(0, Number(targetCardTier.rank) || 0);
  }
  if (typeof rewardBoostPct === 'number' && Number.isFinite(rewardBoostPct)) {
    patch.rewardBoostPct = Math.max(0, Math.min(25, Number(rewardBoostPct.toFixed(2))));
  }

  await upsertDoc('finance', card.id, patch, false);

  const timestamp = new Date().toISOString();
  let receiptTxId: string | undefined;
  if (cleanFee > 0) {
    receiptTxId = generateBankTxId('RW', bankAccount.branchCode || 'CRD');
    const tx: BankTransaction = {
      id: `tx_${Date.now()}_rup`,
      txId: receiptTxId,
      timestamp,
      type: 'TierReward',
      amountEmr: -cleanFee,
      counterparty: `Card Reward Upgrade (${targetRewardTier.name})`,
      branchCode: bankAccount.branchCode,
      cardId: card.id,
      cardLast4: card.cardLast4,
      cardNetwork: card.cardNetwork,
      note: `Upgraded ${card.cardNetwork} •••• ${card.cardLast4} rewards to ${targetRewardTier.name}${
        typeof patch.rewardBoostPct === 'number' && (patch.rewardBoostPct as number) > 0
          ? ` (+${patch.rewardBoostPct}% cashback boost)`
          : ''
      }`,
    };
    await upsertDoc(
      'finance',
      bankAccount.id,
      {
        emeraldBalance: Number(((bankAccount.emeraldBalance ?? 0) - cleanFee).toFixed(2)),
        lastMovementAt: timestamp,
        transactions: [tx, ...(bankAccount.transactions || [])].slice(0, 100),
      },
      false
    );
  }

  const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'RWD');
  await upsertDoc(
    'finance',
    `fin_alr_${Date.now()}_rupg`,
    {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (card.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      alertType: 'CardReward',
      severity: 'info',
      title: `Card Tier & Rewards Updated: ${card.cardNetwork} •••• ${card.cardLast4}`.slice(0, 120),
      message: `${
        targetCardTier ? `Card tier: ${targetCardTier.name} (R${targetCardTier.rank}) · ` : ''
      }Reward tier: ${targetRewardTier.name} (R${targetRewardTier.rank})${
        typeof patch.rewardBoostPct === 'number' && (patch.rewardBoostPct as number) > 0
          ? ` · +${patch.rewardBoostPct}% boost`
          : ''
      }${cleanFee > 0 ? ` · Fee ${cleanFee.toLocaleString()} EMR (${receiptTxId})` : ''}.`.slice(
        0,
        320
      ),
      ...(cleanFee > 0 ? { amountEmr: cleanFee } : {}),
      read: false,
      status: 'Active',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  return { feeChargedEmr: cleanFee, receiptTxId };
}

export interface EvaluatedCashbackMatch {
  rule: CardRewardRule;
  rewardAmountEmr: number;
  payoutDelayDays: number;
}

export function evaluateCardCashbackRules(params: {
  card: FinanceRecord;
  amountEmr: number;
  merchantDocId?: string;
  merchantName?: string;
  merchantCategory?: string;
  merchantChainGroup?: string;
  bankAccount?: FinanceRecord | null;
  currentTxId?: string;
  registry?: RegistryMeta | null;
  nowMs?: number;
}): EvaluatedCashbackMatch[] {
  const {
    card,
    amountEmr,
    merchantDocId,
    merchantName,
    merchantCategory,
    merchantChainGroup,
    bankAccount,
    currentTxId,
    registry,
    nowMs = Date.now(),
  } = params;
  if (!isVisaOrMastercard(card)) return [];
  if (!Number.isFinite(amountEmr) || amountEmr <= 0) return [];

  const rules = getEffectiveRewardRules(registry);
  if (rules.length === 0) return [];

  const net = card.cardNetwork as 'Visa' | 'Mastercard';
  const tier = resolveCardTier(card, registry);
  const rewardTier = resolveCardRewardTier(card, registry);
  const rTiers = getEffectiveRewardTiers(registry);
  const claimedSet = new Set(card.claimedTierRewardIds || []);
  const cardBoostPct = Math.max(0, Math.min(25, Number(card.rewardBoostPct ?? 0)));
  const hasPriorCardSpend = Boolean(
    bankAccount?.transactions?.some(
      (t) =>
        t.cardId === card.id &&
        t.txId !== currentTxId &&
        typeof t.amountEmr === 'number' &&
        t.amountEmr < 0
    )
  );

  const matches: EvaluatedCashbackMatch[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.rewardMode === 'claimable_bonus') continue;
    if (!isRewardScheduleActive(rule, nowMs).active) continue;
    if (!rule.networks.includes(net)) continue;
    if (typeof rule.minTierRank === 'number' && tier.rank < rule.minTierRank) continue;
    if (typeof rule.minRewardTierRank === 'number' && rewardTier.rank < rule.minRewardTierRank) {
      continue;
    }
    if (rule.rewardTierId) {
      const ruleRTier = rTiers.find((rt) => rt.id === rule.rewardTierId);
      if (ruleRTier && rewardTier.rank < ruleRTier.rank) continue;
    }
    if (rule.isRecurring) {
      const limit =
        typeof rule.recurrenceLimitPerPeriod === 'number'
          ? Math.max(0, Math.floor(rule.recurrenceLimitPerPeriod))
          : 1;
      if (limit > 0) {
        const used = countRecurringRedemptionsInPeriod(
          card.claimedTierRewardIds,
          rule.id,
          rule.recurrenceCadence,
          nowMs
        );
        if (used >= limit) continue;
      }
    } else if (rule.firstPaymentOnly) {
      if (claimedSet.has(getFirstPaymentMarkerId(rule.id))) continue;
      if (rule.firstPaymentScope === 'first_ever_tx' && hasPriorCardSpend) continue;
    }
    if (typeof rule.minSpendEmr === 'number' && rule.minSpendEmr > 0 && amountEmr < rule.minSpendEmr) {
      continue;
    }
    if (
      !matchesMerchantOrCategory({
        rule,
        merchantDocId,
        merchantName,
        merchantCategory,
        merchantChainGroup,
      })
    ) {
      continue;
    }

    const basePct = typeof rule.cashbackPct === 'number' && rule.cashbackPct > 0 ? rule.cashbackPct : 0;
    const effectivePct = basePct > 0 ? basePct + cardBoostPct : 0;
    const pctAmt = effectivePct > 0 ? (amountEmr * effectivePct) / 100 : 0;
    const fixedAmt =
      typeof rule.fixedBonusEmr === 'number' && rule.fixedBonusEmr > 0
        ? rule.fixedBonusEmr
        : 0;
    let total = pctAmt + fixedAmt;
    if (typeof rule.maxCashbackEmr === 'number' && rule.maxCashbackEmr > 0) {
      total = Math.min(total, rule.maxCashbackEmr);
    }
    total = Number(total.toFixed(2));
    if (total <= 0) continue;

    const payoutDelayDays =
      typeof rule.payoutDelayDays === 'number' && rule.payoutDelayDays >= 0
        ? Math.min(30, Math.round(rule.payoutDelayDays))
        : DEFAULT_CASHBACK_PAYOUT_DAYS;

    matches.push({ rule, rewardAmountEmr: total, payoutDelayDays });
  }
  return matches;
}

export async function queueCardCashbackIfEligible(params: {
  upsertDoc: UpsertDocFn;
  card: FinanceRecord;
  bankAccount?: FinanceRecord | null;
  txId: string;
  amountEmr: number;
  merchantDocId?: string;
  merchantName?: string;
  merchantCategory?: string;
  merchantChainGroup?: string;
  registry?: RegistryMeta | null;
  earnedAtIso?: string;
}): Promise<{ queuedCount: number; totalRewardEmr: number; pointsEarned: number }> {
  const {
    upsertDoc,
    card,
    bankAccount,
    txId,
    amountEmr,
    merchantDocId,
    merchantName,
    merchantCategory,
    merchantChainGroup,
    registry,
    earnedAtIso,
  } = params;
  if (!bankAccount) return { queuedCount: 0, totalRewardEmr: 0, pointsEarned: 0 };

  // Award Rewards Points using per-card earning rate (falls back to card tier rate or 1 pt/EMR)
  const pointsEarned = await awardRewardPointsForSpend({
    upsertDoc,
    bankAccount,
    amountEmr,
    card,
    registry,
  });

  const matches = evaluateCardCashbackRules({
    card,
    amountEmr,
    merchantDocId,
    merchantName,
    merchantCategory,
    merchantChainGroup,
    bankAccount,
    currentTxId: txId,
    registry,
  });
  if (matches.length === 0) return { queuedCount: 0, totalRewardEmr: 0, pointsEarned };

  const earnedAt = earnedAtIso || new Date().toISOString();
  const earnedMs = Date.parse(earnedAt) || Date.now();
  let totalRewardEmr = 0;
  let updatedMarkers = [...(card.claimedTierRewardIds || [])];
  let markersChanged = false;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const payoutDueAt = new Date(
      earnedMs + m.payoutDelayDays * 24 * 60 * 60 * 1000
    ).toISOString();
    const cbkDocId = generateDocId('CBK', bankAccount.branchCode || card.cardNetwork || 'CRD');
    const recId = `fin_cbk_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await upsertDoc(
        'finance',
        recId,
        {
          kind: 'card_cashback',
          docId: cbkDocId.slice(0, 40),
          citizenDocId: (card.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
          cardId: card.id.slice(0, 128),
          cardLast4: (card.cardLast4 || '').slice(0, 8),
          cardNetwork: (card.cardNetwork || 'Visa').slice(0, 24),
          bankAccountId: bankAccount.id.slice(0, 128),
          bankDocId: bankAccount.docId.slice(0, 40),
          branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
          txId: txId.slice(0, 40),
          txAmountEmr: Number(amountEmr.toFixed(2)),
          ...(merchantDocId ? { merchantDocId: merchantDocId.slice(0, 40) } : {}),
          ...(merchantName ? { merchantName: merchantName.slice(0, 120) } : {}),
          ruleId: m.rule.id.slice(0, 80),
          ruleTitle: m.rule.title.slice(0, 120),
          rewardAmountEmr: m.rewardAmountEmr,
          earnedAt: earnedAt.slice(0, 40),
          payoutDueAt: payoutDueAt.slice(0, 40),
          status: 'Pending',
          madeByMark: 'CARD-REWARDS',
        },
        true
      );
      totalRewardEmr = Number((totalRewardEmr + m.rewardAmountEmr).toFixed(2));
      if (m.rule.isRecurring) {
        const limit =
          typeof m.rule.recurrenceLimitPerPeriod === 'number'
            ? Math.max(0, Math.floor(m.rule.recurrenceLimitPerPeriod))
            : 1;
        if (limit > 0) {
          updatedMarkers = appendRecurringClaimMarker(
            updatedMarkers,
            m.rule.id,
            m.rule.recurrenceCadence,
            earnedMs
          );
          markersChanged = true;
        }
      } else if (m.rule.firstPaymentOnly) {
        updatedMarkers = Array.from(
          new Set([...updatedMarkers, getFirstPaymentMarkerId(m.rule.id)])
        ).slice(-40);
        markersChanged = true;
      }
    } catch {
      // Non-fatal cashback queue error so checkout succeeds
    }
  }

  if (markersChanged) {
    try {
      await upsertDoc(
        'finance',
        card.id,
        { claimedTierRewardIds: updatedMarkers.slice(-40) },
        false
      );
    } catch {
      // Non-fatal marker update
    }
  }

  return { queuedCount: matches.length, totalRewardEmr, pointsEarned };
}

export function getEligibleTierRewardsForCard(
  card: FinanceRecord,
  registry?: RegistryMeta | null,
  nowMs: number = Date.now()
): Array<CardTierFixedReward & { claimed: boolean }> {
  if (!isVisaOrMastercard(card)) return [];
  const net = card.cardNetwork as 'Visa' | 'Mastercard';
  const tier = resolveCardTier(card, registry);
  const rewardTier = resolveCardRewardTier(card, registry);
  const rTiers = getEffectiveRewardTiers(registry);
  const claimedSet = new Set(card.claimedTierRewardIds || []);

  // Merge legacy cardTierRewards + unified claimable_bonus rules from cardRewardRules
  const legacyItems: CardTierFixedReward[] = getEffectiveTierRewards(registry);
  const unifiedItems: CardTierFixedReward[] = getEffectiveRewardRules(registry)
    .filter((rule) => rule.rewardMode === 'claimable_bonus')
    .map((rule) => ({
      id: rule.id,
      title: rule.title,
      minTierRank: rule.minTierRank ?? 1,
      rewardTierId: rule.rewardTierId,
      minRewardTierRank: rule.minRewardTierRank,
      networks: rule.networks,
      bonusEmr: rule.fixedBonusEmr,
      perkLabel: rule.perkLabel,
      enabled: rule.enabled,
      isFixed: rule.isRecurring ? true : rule.isFixed,
      isRecurring: rule.isRecurring,
      recurrenceCadence: rule.recurrenceCadence,
      recurrenceLabel: rule.recurrenceLabel,
      recurrenceLimitPerPeriod: rule.recurrenceLimitPerPeriod,
      startsAt: rule.startsAt,
      endsAt: rule.endsAt,
    }));

  const seen = new Set<string>();
  const combined: CardTierFixedReward[] = [];
  for (const item of [...unifiedItems, ...legacyItems]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    combined.push(item);
  }

  return combined
    .filter((r) => {
      if (!r.enabled || !r.networks.includes(net)) return false;
      if (!isRewardScheduleActive(r, nowMs).active) return false;
      if (tier.rank < r.minTierRank) return false;
      if (typeof r.minRewardTierRank === 'number' && rewardTier.rank < r.minRewardTierRank) {
        return false;
      }
      if (r.rewardTierId) {
        const linked = rTiers.find((rt) => rt.id === r.rewardTierId);
        if (linked && rewardTier.rank < linked.rank) return false;
      }
      return true;
    })
    .map((r) => {
      if (r.isRecurring) {
        const limit =
          typeof r.recurrenceLimitPerPeriod === 'number'
            ? Math.max(0, Math.floor(r.recurrenceLimitPerPeriod))
            : 1;
        const used = countRecurringRedemptionsInPeriod(
          card.claimedTierRewardIds,
          r.id,
          r.recurrenceCadence,
          nowMs
        );
        return { ...r, claimed: limit > 0 && used >= limit };
      }
      return { ...r, claimed: claimedSet.has(r.id) };
    });
}

export async function claimFixedTierRewardForCard(params: {
  upsertDoc: UpsertDocFn;
  card: FinanceRecord;
  bankAccount: FinanceRecord;
  reward: CardTierFixedReward;
  actorMark: string;
}): Promise<{ receiptTxId: string; bonusEmr: number }> {
  const { upsertDoc, card, bankAccount, reward, actorMark } = params;
  const existingClaimed = card.claimedTierRewardIds || [];
  const nowMs = Date.now();
  let nextClaimed: string[];

  if (reward.isRecurring) {
    const limit =
      typeof reward.recurrenceLimitPerPeriod === 'number'
        ? Math.max(0, Math.floor(reward.recurrenceLimitPerPeriod))
        : 1;
    const used = countRecurringRedemptionsInPeriod(
      existingClaimed,
      reward.id,
      reward.recurrenceCadence,
      nowMs
    );
    if (limit > 0 && used >= limit) {
      throw new Error(
        `Already claimed for this period (${getRecurrenceDisplayLabel(reward)}). Resets next period.`
      );
    }
    nextClaimed = appendRecurringClaimMarker(
      existingClaimed,
      reward.id,
      reward.recurrenceCadence,
      nowMs
    );
  } else {
    if (existingClaimed.includes(reward.id)) {
      throw new Error('This tier reward has already been claimed on this card.');
    }
    nextClaimed = [...existingClaimed, reward.id].slice(-40);
  }

  const bonusEmr = Math.max(0, Number((reward.bonusEmr ?? 0).toFixed(2)));
  const timestamp = new Date(nowMs).toISOString();
  const receiptTxId = generateBankTxId('RW', bankAccount.branchCode || 'CRD');

  await upsertDoc('finance', card.id, { claimedTierRewardIds: nextClaimed }, false);

  if (bonusEmr > 0) {
    const tx: BankTransaction = {
      id: `tx_${Date.now()}_rw`,
      txId: receiptTxId,
      timestamp,
      type: 'TierReward',
      amountEmr: bonusEmr,
      counterparty: `Card Tier Reward (${reward.title})`,
      branchCode: bankAccount.branchCode,
      cardId: card.id,
      cardLast4: card.cardLast4,
      cardNetwork: card.cardNetwork,
      note: `Fixed tier reward "${reward.title}" for ${card.cardNetwork} •••• ${card.cardLast4}${
        reward.perkLabel ? ` · ${reward.perkLabel}` : ''
      }`,
    };
    await upsertDoc(
      'finance',
      bankAccount.id,
      {
        emeraldBalance: Number(((bankAccount.emeraldBalance ?? 0) + bonusEmr).toFixed(2)),
        lastMovementAt: timestamp,
        transactions: [tx, ...(bankAccount.transactions || [])].slice(0, 100),
      },
      false
    );
  }

  const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'RWD');
  await upsertDoc(
    'finance',
    `fin_alr_${Date.now()}_trw`,
    {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (card.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      alertType: 'CardReward',
      severity: 'info',
      title: `Tier Reward Claimed: ${reward.title}`.slice(0, 120),
      message: `${
        bonusEmr > 0 ? `+${bonusEmr.toLocaleString()} EMR credited to ${bankAccount.docId}. ` : ''
      }${reward.perkLabel ? `Perk: ${reward.perkLabel}. ` : ''}Card ${card.cardNetwork} •••• ${card.cardLast4}.`.slice(
        0,
        320
      ),
      ...(bonusEmr > 0 ? { amountEmr: bonusEmr } : {}),
      read: false,
      status: 'Active',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  return { receiptTxId, bonusEmr };
}

export async function payoutSingleCashbackRecord(params: {
  upsertDoc: UpsertDocFn;
  cashback: FinanceRecord;
  bankAccount: FinanceRecord;
  actorMark: string;
}): Promise<{ receiptTxId: string; amountEmr: number }> {
  const { upsertDoc, cashback, bankAccount, actorMark } = params;
  const amountEmr = Math.max(0, Number((cashback.rewardAmountEmr ?? 0).toFixed(2)));
  const timestamp = new Date().toISOString();
  const receiptTxId = generateBankTxId('CB', bankAccount.branchCode || 'CBK');

  await upsertDoc(
    'finance',
    cashback.id,
    {
      status: 'Paid',
      paidAt: timestamp.slice(0, 40),
      refundTxId: receiptTxId.slice(0, 40),
    },
    false
  );

  if (amountEmr > 0) {
    const tx: BankTransaction = {
      id: `tx_${Date.now()}_cb_${Math.random().toString(36).slice(2, 5)}`,
      txId: receiptTxId,
      timestamp,
      type: 'CashbackPayout',
      amountEmr,
      counterparty: `Card Cashback (${cashback.ruleTitle || 'Reward'})`,
      branchCode: bankAccount.branchCode,
      cardId: cashback.cardId,
      cardLast4: cashback.cardLast4,
      cardNetwork: cashback.cardNetwork,
      merchantDocId: cashback.merchantDocId,
      merchantName: cashback.merchantName,
      note: `Auto 7-day cashback for tx ${cashback.txId || ''} on ${cashback.cardNetwork} •••• ${
        cashback.cardLast4
      }${cashback.merchantName ? ` at ${cashback.merchantName}` : ''}`,
    };
    await upsertDoc(
      'finance',
      bankAccount.id,
      {
        emeraldBalance: Number(((bankAccount.emeraldBalance ?? 0) + amountEmr).toFixed(2)),
        lastMovementAt: timestamp,
        transactions: [tx, ...(bankAccount.transactions || [])].slice(0, 100),
      },
      false
    );
  }

  const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'CBK');
  await upsertDoc(
    'finance',
    `fin_alr_${Date.now()}_cbk_${Math.random().toString(36).slice(2, 5)}`,
    {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (cashback.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      alertType: 'CardReward',
      severity: 'info',
      title: `Cashback Paid: +${amountEmr.toLocaleString()} EMR`.slice(0, 120),
      message: `${cashback.ruleTitle || 'Card cashback'} paid to ${bankAccount.docId} for ${
        cashback.cardNetwork
      } •••• ${cashback.cardLast4} (Ref ${receiptTxId}).`.slice(0, 320),
      amountEmr,
      read: false,
      status: 'Active',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  return { receiptTxId, amountEmr };
}

export async function processDueCardCashbacks(params: {
  upsertDoc: UpsertDocFn;
  cashbacks: FinanceRecord[];
  bankAccounts: FinanceRecord[];
  actorMark?: string;
}): Promise<{ paidCount: number; totalPaidEmr: number }> {
  const { upsertDoc, cashbacks, bankAccounts, actorMark = 'AUTO-CASHBACK' } = params;
  const nowMs = Date.now();
  const due = cashbacks.filter((c) => {
    if (c.kind !== 'card_cashback' || c.status !== 'Pending') return false;
    const dueMs = c.payoutDueAt ? Date.parse(c.payoutDueAt) : NaN;
    return Number.isFinite(dueMs) && dueMs <= nowMs;
  });

  if (due.length === 0) return { paidCount: 0, totalPaidEmr: 0 };

  let paidCount = 0;
  let totalPaidEmr = 0;

  // Process sequentially with local balance tracking so multiple due payouts on one bank account don't overwrite each other
  const bankSnapshots = new Map<string, FinanceRecord>();
  for (const b of bankAccounts) {
    bankSnapshots.set(b.id, { ...b, transactions: [...(b.transactions || [])] });
  }

  for (const cb of due) {
    const bank =
      (cb.bankAccountId && bankSnapshots.get(cb.bankAccountId)) ||
      Array.from(bankSnapshots.values()).find((b) => b.docId === cb.bankDocId);
    if (!bank) continue;
    try {
      const amt = Math.max(0, Number((cb.rewardAmountEmr ?? 0).toFixed(2)));
      const res = await payoutSingleCashbackRecord({
        upsertDoc,
        cashback: cb,
        bankAccount: bank,
        actorMark,
      });
      bank.emeraldBalance = Number(((bank.emeraldBalance ?? 0) + amt).toFixed(2));
      bank.transactions = [
        {
          id: `tx_local_${Date.now()}_${paidCount}`,
          txId: res.receiptTxId,
          timestamp: new Date().toISOString(),
          type: 'CashbackPayout' as const,
          amountEmr: amt,
          counterparty: `Card Cashback (${cb.ruleTitle || 'Reward'})`,
          cardId: cb.cardId,
          cardLast4: cb.cardLast4,
          cardNetwork: cb.cardNetwork,
          note: `Auto 7-day cashback for tx ${cb.txId || ''}`,
        },
        ...(bank.transactions || []),
      ].slice(0, 100);
      paidCount += 1;
      totalPaidEmr = Number((totalPaidEmr + res.amountEmr).toFixed(2));
    } catch {
      // Skip failing record; will retry next time
    }
  }

  return { paidCount, totalPaidEmr };
}

export function formatCashbackCountdown(payoutDueAt?: string): string {
  if (!payoutDueAt) return 'Scheduled (7d)';
  const dueMs = Date.parse(payoutDueAt);
  if (!Number.isFinite(dueMs)) return 'Scheduled (7d)';
  const diffMs = dueMs - Date.now();
  if (diffMs <= 0) return 'Due now (ready to pay)';
  const totalHours = Math.ceil(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days > 0) return `Auto-pays in ${days}d ${hours}h`;
  return `Auto-pays in ${hours}h`;
}

// ============================================================================
// Mastercard Transaction Gamble Wheel & Amount-Scaled Odds Engine
// ============================================================================

export interface GambleOddsBreakdown {
  amountEmr: number;
  winChancePct: number; // Calibrated to official lottery tier odds (Powerball, Mega Millions & Scratch-Offs)
  missChancePct: number;
  oneIn: number; // Exact 1-in-N odds
  oddsLabel: string; // e.g. "1 in 35"
  winChanceLabel: string; // Precision-formatted %, e.g. "2.86%" or "0.0069%"
  realWorldRef: string; // Nearest official lottery benchmark
  payoutEmr: number; // Full 100% transaction coverage on win
  bracketLabel: string;
  curveSamples: Array<{ amountEmr: number; winChancePct: number; winChanceLabel: string; oneIn: number }>;
}

// Official real-world lottery prize-tier benchmarks (Powerball, Mega Millions & State Scratch-Offs)
const LOTTERY_ANCHORS: Array<{ amountEmr: number; oneIn: number; refLabel: string }> = [
  { amountEmr: 1, oneIn: 2, refLabel: 'Coin Flip Cap (1 in 2)' },
  { amountEmr: 5, oneIn: 3, refLabel: 'Scratch-Off Entry (1 in 3)' },
  { amountEmr: 10, oneIn: 4, refLabel: 'Scratch-Off Overall (1 in 4)' },
  { amountEmr: 50, oneIn: 35, refLabel: 'Mega Millions Tier 9 (1 in 35)' },
  { amountEmr: 100, oneIn: 86, refLabel: 'Mega Millions Tier 8 (1 in 86)' },
  { amountEmr: 250, oneIn: 317, refLabel: 'Powerball Tiers 6+7 (1 in 317)' },
  { amountEmr: 500, oneIn: 701, refLabel: 'Powerball Tier 7 (1 in 701)' },
  { amountEmr: 1000, oneIn: 2000, refLabel: 'Scratch-Off Mid Tier (1 in 2,000)' },
  { amountEmr: 2500, oneIn: 14494, refLabel: 'Powerball Tier 5 (1 in 14,494)' },
  { amountEmr: 5000, oneIn: 38859, refLabel: 'Mega Millions Tier 4 (1 in 38,859)' },
  { amountEmr: 25000, oneIn: 913129, refLabel: 'Powerball Tier 3 (1 in 913,129)' },
  { amountEmr: 100000, oneIn: 11688053, refLabel: 'Powerball Tier 2 (1 in 11.7M)' },
];

const MIN_LOTTERY_ONE_IN = 2; // 50.0% ceiling
const MAX_LOTTERY_ONE_IN = 292201338; // Official Powerball Jackpot odds ceiling

const SAMPLE_AMOUNTS = [10, 50, 100, 250, 500, 1000, 2500, 5000];

export function formatOddsPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0%';
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  if (pct >= 0.01) return `${pct.toFixed(3)}%`;
  if (pct >= 0.001) return `${pct.toFixed(4)}%`;
  return `${pct.toFixed(5)}%`;
}

function interpolateLotteryOneIn(amountEmr: number): number {
  const amt = Math.max(1, amountEmr);
  if (amt <= LOTTERY_ANCHORS[0].amountEmr) return LOTTERY_ANCHORS[0].oneIn;
  const last = LOTTERY_ANCHORS[LOTTERY_ANCHORS.length - 1];
  if (amt >= last.amountEmr) {
    // Log-log extrapolation past $100k toward Powerball Jackpot floor
    const prev = LOTTERY_ANCHORS[LOTTERY_ANCHORS.length - 2];
    const slope =
      (Math.log(last.oneIn) - Math.log(prev.oneIn)) /
      (Math.log(last.amountEmr) - Math.log(prev.amountEmr));
    const extrapolated = Math.exp(Math.log(last.oneIn) + slope * (Math.log(amt) - Math.log(last.amountEmr)));
    return Math.min(MAX_LOTTERY_ONE_IN, Math.max(MIN_LOTTERY_ONE_IN, extrapolated));
  }
  for (let i = 0; i < LOTTERY_ANCHORS.length - 1; i++) {
    const a0 = LOTTERY_ANCHORS[i];
    const a1 = LOTTERY_ANCHORS[i + 1];
    if (amt >= a0.amountEmr && amt <= a1.amountEmr) {
      const t = (Math.log(amt) - Math.log(a0.amountEmr)) / (Math.log(a1.amountEmr) - Math.log(a0.amountEmr));
      const interpolated = Math.exp(Math.log(a0.oneIn) + t * (Math.log(a1.oneIn) - Math.log(a0.oneIn)));
      return Math.min(MAX_LOTTERY_ONE_IN, Math.max(MIN_LOTTERY_ONE_IN, interpolated));
    }
  }
  return LOTTERY_ANCHORS[0].oneIn;
}

function findNearestLotteryRef(oneIn: number): string {
  let best = LOTTERY_ANCHORS[0];
  let bestDiff = Math.abs(Math.log(oneIn) - Math.log(best.oneIn));
  for (const anchor of LOTTERY_ANCHORS) {
    const diff = Math.abs(Math.log(oneIn) - Math.log(anchor.oneIn));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = anchor;
    }
  }
  return best.refLabel;
}

export function calculateMastercardGambleOdds(rawAmountEmr: number): GambleOddsBreakdown {
  const amount = Math.max(0, Number(Math.abs(rawAmountEmr)) || 0);
  const compute = (amt: number) => {
    const rawOneIn = interpolateLotteryOneIn(amt);
    const pct = 100 / rawOneIn;
    const roundedPct =
      pct >= 10
        ? Number(pct.toFixed(1))
        : pct >= 1
        ? Number(pct.toFixed(2))
        : pct >= 0.01
        ? Number(pct.toFixed(3))
        : Number(pct.toFixed(5));
    return { oneIn: rawOneIn, winChancePct: roundedPct };
  };

  const main = compute(amount);
  const winChancePct = main.winChancePct;
  const missChancePct = Number((100 - winChancePct).toFixed(winChancePct < 1 ? 4 : 2));
  const oneInRounded =
    main.oneIn >= 10 ? Math.round(main.oneIn) : Number(main.oneIn.toFixed(1));
  const oddsLabel =
    main.oneIn >= 1_000_000
      ? `1 in ${(main.oneIn / 1_000_000).toFixed(2)}M`
      : `1 in ${oneInRounded.toLocaleString()}`;
  const bracketLabel =
    winChancePct >= 15
      ? 'Scratch-Off Tier'
      : winChancePct >= 1
      ? 'Low Draw Tier'
      : winChancePct >= 0.05
      ? 'Mid Draw Tier'
      : 'Major Jackpot Tier';

  return {
    amountEmr: Number(amount.toFixed(2)),
    winChancePct,
    missChancePct,
    oneIn: oneInRounded,
    oddsLabel,
    winChanceLabel: formatOddsPct(winChancePct),
    realWorldRef: findNearestLotteryRef(main.oneIn),
    payoutEmr: Number(amount.toFixed(2)),
    bracketLabel,
    curveSamples: SAMPLE_AMOUNTS.map((a) => {
      const s = compute(a);
      return {
        amountEmr: a,
        winChancePct: s.winChancePct,
        winChanceLabel: formatOddsPct(s.winChancePct),
        oneIn: s.oneIn >= 10 ? Math.round(s.oneIn) : Number(s.oneIn.toFixed(1)),
      };
    }),
  };
}

export interface GambleRollResult {
  outcome: 'Won' | 'Lost';
  rollValue: number; // 0.00 - 99.99999 (< winChancePct means WIN)
  targetRotationDeg: number; // Total degrees to spin wheel clockwise so pointer at 12 o'clock lands inside WIN or MISS arc
}

/**
 * Generates an unbiased 32-bit random roll (granularity ~1 in 4.29B, finer than Powerball jackpot)
 * and computes the exact wheel rotation angle so the top pointer lands strictly inside WIN or MISS.
 */
export function rollMastercardGamble(winChancePct: number): GambleRollResult {
  const minFloorPct = 100 / MAX_LOTTERY_ONE_IN;
  const clampedWin = Math.min(99, Math.max(minFloorPct, winChancePct));
  let rand = Math.random();
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      rand = arr[0] / 4294967296;
    }
  } catch {
    // Fallback to Math.random
  }

  const rawPctRoll = rand * 100;
  const won = rawPctRoll < clampedWin;
  const precision = clampedWin < 0.01 ? 5 : clampedWin < 0.1 ? 4 : clampedWin < 1 ? 3 : 2;
  const rollValue = Number(rawPctRoll.toFixed(precision));

  // Wheel SVG draws WIN wedge starting at 0° (12 o'clock) clockwise to winSweepDeg
  const winSweepDeg = (clampedWin / 100) * 360;
  const edgePad = Math.min(4, winSweepDeg * 0.15, (360 - winSweepDeg) * 0.15);
  let targetAngleOnWheel: number;
  if (won) {
    targetAngleOnWheel = edgePad + Math.random() * Math.max(0.01, winSweepDeg - edgePad * 2);
  } else {
    targetAngleOnWheel =
      winSweepDeg + edgePad + Math.random() * Math.max(0.5, 360 - winSweepDeg - edgePad * 2);
  }

  // Rotating wheel clockwise by `R` moves wheel point `theta` to `(theta + R) mod 360`.
  // To place `targetAngleOnWheel` at top pointer (0°): R mod 360 = (360 - targetAngleOnWheel) % 360.
  const fullSpins = 6 + Math.floor(Math.random() * 2); // 6–7 full spins
  const landingOffset = (360 - targetAngleOnWheel) % 360;
  const targetRotationDeg = Number((fullSpins * 360 + landingOffset).toFixed(2));

  return {
    outcome: won ? 'Won' : 'Lost',
    rollValue,
    targetRotationDeg,
  };
}

export interface GambleCooldownStatus {
  canGambleNow: boolean;
  cooldownHours: 12 | 24;
  cooldownMs: number;
  lastGambleAt?: string;
  lastGambleTxId?: string;
  lastGambleOutcome?: 'Won' | 'Lost';
  nextAvailableAt?: string;
  remainingMs: number;
}

/**
 * Enforces:
 * - Mastercard Debit: 1 gamble per 24 hours (once per day)
 * - Mastercard Credit: 1 gamble per 12 hours
 * - 1 transaction per period
 */
export function getMastercardGambleCooldownStatus(
  card: FinanceRecord,
  existingGambles: FinanceRecord[],
  nowMs: number = Date.now()
): GambleCooldownStatus {
  const isCredit = card.cardType === 'Credit';
  const cooldownMs = isCredit ? GAMBLE_COOLDOWN_CREDIT_MS : GAMBLE_COOLDOWN_DEBIT_MS;
  const cooldownHours: 12 | 24 = isCredit ? 12 : 24;

  const matching = existingGambles
    .filter((g) => {
      if (g.kind !== 'card_gamble') return false;
      if (g.cardId && g.cardId === card.id) return true;
      return Boolean(
        !g.cardId &&
          card.cardLast4 &&
          g.cardLast4 === card.cardLast4 &&
          g.bankAccountId === card.bankAccountId
      );
    })
    .filter((g) => Boolean(g.earnedAt))
    .sort((a, b) => (b.earnedAt || '').localeCompare(a.earnedAt || ''));

  const latest = matching[0];
  if (!latest || !latest.earnedAt) {
    return {
      canGambleNow: true,
      cooldownHours,
      cooldownMs,
      remainingMs: 0,
    };
  }

  const lastMs = Date.parse(latest.earnedAt);
  if (!Number.isFinite(lastMs)) {
    return {
      canGambleNow: true,
      cooldownHours,
      cooldownMs,
      remainingMs: 0,
    };
  }

  const nextMs = lastMs + cooldownMs;
  const remainingMs = Math.max(0, nextMs - nowMs);

  return {
    canGambleNow: remainingMs <= 0,
    cooldownHours,
    cooldownMs,
    lastGambleAt: latest.earnedAt,
    lastGambleTxId: latest.txId,
    lastGambleOutcome: latest.outcome,
    nextAvailableAt: new Date(nextMs).toISOString(),
    remainingMs,
  };
}

export function formatGambleCooldown(remainingMs: number): string {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 'Ready now';
  const totalSec = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

export function getGambleBlockedTxMap(
  existingCashbacks: FinanceRecord[] = [],
  rewardRules: CardRewardRule[] = []
): Map<string, string> {
  const blocked = new Map<string, string>();
  const disabledRuleIds = new Set<string>();
  const ruleTitles = new Map<string, string>();
  for (const r of rewardRules) {
    if (r.disableGamble) {
      disabledRuleIds.add(r.id);
      ruleTitles.set(r.id, r.title);
    }
  }
  if (disabledRuleIds.size === 0) return blocked;
  for (const cb of existingCashbacks) {
    if (cb.kind !== 'card_cashback' || !cb.txId || !cb.ruleId) continue;
    if (disabledRuleIds.has(cb.ruleId)) {
      blocked.set(cb.txId, cb.ruleTitle || ruleTitles.get(cb.ruleId) || 'Discount/Offer');
    }
  }
  return blocked;
}

export function getEligibleGambleTransactionsForCard(
  card: FinanceRecord,
  bankAccount: FinanceRecord | undefined,
  existingGambles: FinanceRecord[],
  existingCashbacks: FinanceRecord[] = [],
  rewardRules: CardRewardRule[] = []
): Array<
  BankTransaction & {
    absAmountEmr: number;
    alreadyGambled: boolean;
    gambleOutcome?: 'Won' | 'Lost';
    gambleBlockedByOffer?: boolean;
    gambleBlockedOfferTitle?: string;
  }
> {
  if (!isMastercard(card) || !bankAccount) return [];
  const gambledByTxId = new Map<string, FinanceRecord>();
  for (const g of existingGambles) {
    if (g.kind === 'card_gamble' && g.txId) {
      gambledByTxId.set(g.txId, g);
    }
  }
  const blockedByOffer = getGambleBlockedTxMap(existingCashbacks, rewardRules);

  const eligibleTypes = new Set<BankTransaction['type']>([
    'CreditCardSpend',
    'QuickPay',
    'Withdrawal',
    'CardPaymentTax',
  ]);

  return (bankAccount.transactions || [])
    .filter((tx) => {
      if (!eligibleTypes.has(tx.type)) return false;
      const amt = tx.amountEmr ?? 0;
      if (amt >= 0) return false;
      if (tx.refunded || tx.disputeStatus === 'Refunded') return false;
      if (tx.cardId) return tx.cardId === card.id;
      return Boolean(
        tx.cardNetwork === 'Mastercard' &&
          card.cardLast4 &&
          tx.cardLast4 === card.cardLast4
      );
    })
    .map((tx) => {
      const key = tx.txId || tx.id;
      const existing = gambledByTxId.get(key) || (tx.txId ? gambledByTxId.get(tx.id) : undefined);
      const outcome =
        existing?.outcome ||
        (tx.gambledStatus === 'Won' || tx.gambledStatus === 'Lost' ? tx.gambledStatus : undefined);
      const blockedTitle =
        blockedByOffer.get(key) || (tx.txId ? blockedByOffer.get(tx.id) : undefined);
      return {
        ...tx,
        absAmountEmr: Number(Math.abs(tx.amountEmr ?? 0).toFixed(2)),
        alreadyGambled: Boolean(outcome),
        gambleOutcome: outcome,
        gambleBlockedByOffer: Boolean(blockedTitle),
        gambleBlockedOfferTitle: blockedTitle,
      };
    });
}

export async function recordMastercardGambleOutcome(params: {
  upsertDoc: UpsertDocFn;
  card: FinanceRecord;
  bankAccount: FinanceRecord;
  tx: BankTransaction;
  odds: GambleOddsBreakdown;
  roll: GambleRollResult;
  actorMark: string;
  existingGambles?: FinanceRecord[];
  existingCashbacks?: FinanceRecord[];
  rewardRules?: CardRewardRule[];
}): Promise<{ gambleDocId: string; refundTxId?: string }> {
  const {
    upsertDoc,
    card,
    bankAccount,
    tx,
    odds,
    roll,
    actorMark,
    existingGambles = [],
    existingCashbacks = [],
    rewardRules = [],
  } = params;
  const txKey = tx.txId || tx.id;

  // Hard guard 1: Once a transaction is gambled (Won or Lost), it can NEVER be retried
  const alreadyInHistory = existingGambles.some(
    (g) => g.kind === 'card_gamble' && (g.txId === txKey || g.txId === tx.id)
  );
  if (alreadyInHistory || tx.gambledStatus === 'Won' || tx.gambledStatus === 'Lost') {
    throw new Error('This transaction has already been gambled and cannot be retried.');
  }

  // Hard guard 2: Offer/discount with disableGamble blocks spinning for this transaction
  const blockedMap = getGambleBlockedTxMap(existingCashbacks, rewardRules);
  const blockedTitle = blockedMap.get(txKey) || (tx.txId ? blockedMap.get(tx.id) : undefined);
  if (blockedTitle) {
    throw new Error(
      `Gambling is disabled for this transaction because offer "${blockedTitle}" was applied.`
    );
  }

  // Hard guard 3: Debit = 1 gamble per 24h, Credit = 1 gamble per 12h
  const cooldown = getMastercardGambleCooldownStatus(card, existingGambles);
  if (!cooldown.canGambleNow) {
    throw new Error(
      `Gamble cooldown active for Mastercard ${card.cardType} (${cooldown.cooldownHours}h limit). Next spin in ${formatGambleCooldown(cooldown.remainingMs)}.`
    );
  }

  const timestamp = new Date().toISOString();
  const gambleDocId = generateDocId('GMB', bankAccount.branchCode || 'MC');
  const won = roll.outcome === 'Won';
  const refundTxId = won ? generateBankTxId('GM', bankAccount.branchCode || 'MC') : undefined;

  // 1. Update original transaction entry so it cannot be gambled again
  const updatedTxs = (bankAccount.transactions || []).map((item) => {
    const matches = item.id === tx.id || (tx.txId && item.txId === tx.txId);
    if (!matches) return item;
    return {
      ...item,
      gambledStatus: roll.outcome,
      gambleOddsPct: odds.winChancePct,
      gambleId: gambleDocId,
    };
  });

  // 2. On WIN, refund 100% of transaction amount
  if (won && refundTxId) {
    const refundTx: BankTransaction = {
      id: `tx_${Date.now()}_gmr`,
      txId: refundTxId,
      timestamp,
      type: 'GambleRefund',
      amountEmr: odds.payoutEmr,
      counterparty: `Mastercard Gamble Win (${odds.winChancePct}% odds)`,
      branchCode: bankAccount.branchCode,
      cardId: card.id,
      cardLast4: card.cardLast4,
      cardNetwork: card.cardNetwork,
      gambleId: gambleDocId,
      gambleOddsPct: odds.winChancePct,
      note: `100% payment covered! Won gamble on ${txKey} (${odds.payoutEmr.toLocaleString()} EMR) via Mastercard •••• ${card.cardLast4}`,
    };

    if (card.cardType === 'Credit') {
      const nextUsed = Math.max(0, Number(((card.creditUsedEmr ?? 0) - odds.payoutEmr).toFixed(2)));
      const excessToBank = Math.max(
        0,
        Number((odds.payoutEmr - (card.creditUsedEmr ?? 0)).toFixed(2))
      );
      await upsertDoc('finance', card.id, { creditUsedEmr: nextUsed }, false);
      await upsertDoc(
        'finance',
        bankAccount.id,
        {
          ...(excessToBank > 0
            ? {
                emeraldBalance: Number(
                  ((bankAccount.emeraldBalance ?? 0) + excessToBank).toFixed(2)
                ),
              }
            : {}),
          lastMovementAt: timestamp,
          transactions: [refundTx, ...updatedTxs].slice(0, 100),
        },
        false
      );
    } else {
      await upsertDoc(
        'finance',
        bankAccount.id,
        {
          emeraldBalance: Number(
            ((bankAccount.emeraldBalance ?? 0) + odds.payoutEmr).toFixed(2)
          ),
          lastMovementAt: timestamp,
          transactions: [refundTx, ...updatedTxs].slice(0, 100),
        },
        false
      );
    }
  } else {
    await upsertDoc('finance', bankAccount.id, { transactions: updatedTxs.slice(0, 100) }, false);
  }

  // 3. Persist immutable card_gamble audit record
  await upsertDoc(
    'finance',
    `fin_gmb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    {
      kind: 'card_gamble',
      docId: gambleDocId.slice(0, 40),
      citizenDocId: (card.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
      cardId: card.id.slice(0, 128),
      cardLast4: (card.cardLast4 || '').slice(0, 8),
      cardNetwork: 'Mastercard',
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      txId: txKey.slice(0, 40),
      txAmountEmr: odds.amountEmr,
      oddsPct: odds.winChancePct,
      outcome: roll.outcome,
      rollValue: roll.rollValue,
      wheelAngleDeg: roll.targetRotationDeg,
      ...(won ? { rewardAmountEmr: odds.payoutEmr } : { rewardAmountEmr: 0 }),
      ...(refundTxId ? { refundTxId: refundTxId.slice(0, 40) } : {}),
      earnedAt: timestamp.slice(0, 40),
      status: won ? 'Refunded' : 'Used',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  // 4. Emit Bank Alert
  const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'GMB');
  await upsertDoc(
    'finance',
    `fin_alr_${Date.now()}_gmb`,
    {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (card.citizenDocId || bankAccount.citizenDocId || '').slice(0, 40),
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      alertType: 'CardReward',
      severity: won ? 'info' : 'warning',
      title: won
        ? `Mastercard Gamble WON: ${odds.payoutEmr.toLocaleString()} EMR Covered!`
        : `Mastercard Gamble Miss (${txKey})`,
      message: won
        ? `Spin landed on WIN (${odds.winChancePct}% odds, roll ${roll.rollValue}). 100% of ${txKey} (${odds.payoutEmr.toLocaleString()} EMR) refunded on Mastercard •••• ${card.cardLast4}.`
        : `Spin missed (${odds.winChancePct}% odds, roll ${roll.rollValue}) on ${txKey} (${odds.amountEmr.toLocaleString()} EMR). Payment stands.`,
      ...(won ? { amountEmr: odds.payoutEmr } : {}),
      read: false,
      status: 'Active',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  return { gambleDocId, refundTxId };
}

// ============================================================================
// Rewards Points Program (Per-Card Rate · Catalog & MAT Vault Redemption)
// ============================================================================

export function resolveCardPointsRate(
  card?: FinanceRecord | null,
  registry?: RegistryMeta | null
): number {
  if (!card) return 1;
  if (typeof card.pointsPerEmr === 'number' && Number.isFinite(card.pointsPerEmr) && card.pointsPerEmr >= 0) {
    return Math.min(25, Number(card.pointsPerEmr));
  }
  const tier = resolveCardTier(card, registry);
  if (typeof tier.pointsPerEmr === 'number' && Number.isFinite(tier.pointsPerEmr) && tier.pointsPerEmr >= 0) {
    return Math.min(25, Number(tier.pointsPerEmr));
  }
  return 1;
}

export const DEFAULT_REWARD_CATALOG: RewardRedemptionItem[] = [
  {
    id: 'cat_emr_250',
    title: '250 EMR Statement Cash',
    description: 'Instant 250 EMR credited straight to your bank balance.',
    kind: 'emr_credit',
    pointsCost: 300,
    valueEmr: 250,
    enabled: true,
  },
  {
    id: 'cat_emr_1000',
    title: '1,000 EMR Bank Credit',
    description: 'Best-value EMR cash credit deposited into your account.',
    kind: 'emr_credit',
    pointsCost: 1100,
    valueEmr: 1000,
    enabled: true,
  },
  {
    id: 'cat_bill_500',
    title: '500 EMR Credit Card Bill Credit',
    description: 'Reduces the outstanding balance on a selected credit card.',
    kind: 'credit_bill',
    pointsCost: 500,
    valueEmr: 500,
    enabled: true,
  },
  {
    id: 'cat_mat_1',
    title: '1.0 ION MAT Vault Deposit',
    description: 'Converts 1,000 points directly into 1.0 ION in your MAT Vault.',
    kind: 'mat_ion',
    pointsCost: 1000,
    valueIon: 1,
    enabled: true,
  },
  {
    id: 'cat_voucher_fee',
    title: 'Priority Fee Waiver Voucher',
    description: 'Generates a redemption code valid for 1 priority fee waiver or store perk.',
    kind: 'perk_voucher',
    pointsCost: 400,
    perkLabel: 'Fee Waiver / Store Perk Voucher',
    enabled: true,
  },
  {
    id: 'cat_voucher_transit',
    title: 'Partner Chain Free Drink / Perk',
    description: 'Unique voucher redeemable at participating chain locations (e.g. Starbara).',
    kind: 'perk_voucher',
    pointsCost: 150,
    perkLabel: 'Free Drink / Partner Perk',
    enabled: true,
  },
];

export function getEffectiveRewardCatalog(registry?: RegistryMeta | null): RewardRedemptionItem[] {
  if (registry?.rewardCatalog && Array.isArray(registry.rewardCatalog) && registry.rewardCatalog.length > 0) {
    return registry.rewardCatalog;
  }
  return DEFAULT_REWARD_CATALOG;
}

export async function awardRewardPointsForSpend(params: {
  upsertDoc: UpsertDocFn;
  bankAccount?: FinanceRecord | null;
  amountEmr: number;
  card?: FinanceRecord | null;
  registry?: RegistryMeta | null;
}): Promise<number> {
  const { upsertDoc, bankAccount, amountEmr, card, registry } = params;
  if (!bankAccount || !Number.isFinite(amountEmr) || amountEmr <= 0) return 0;
  const rate = resolveCardPointsRate(card, registry);
  const earned = rate === 1 ? emrToRewardPoints(amountEmr) : roundRewardPoints(amountEmr * rate);
  if (earned <= 0) return 0;
  try {
    const nextBalance = roundRewardPoints((bankAccount.rewardPoints ?? 0) + earned);
    const nextTotalEarned = roundRewardPoints(
      (bankAccount.totalRewardPointsEarned ?? 0) + earned
    );
    await upsertDoc(
      'finance',
      bankAccount.id,
      {
        rewardPoints: nextBalance,
        totalRewardPointsEarned: nextTotalEarned,
      },
      false
    );
    return earned;
  } catch {
    // Non-fatal so payments always complete
    return 0;
  }
}

export async function redeemRewardPointsForItem(params: {
  upsertDoc: UpsertDocFn;
  bankAccount: FinanceRecord;
  item: RewardRedemptionItem;
  targetCard?: FinanceRecord | null;
  actorMark: string;
}): Promise<{
  receiptTxId: string;
  pointsRedeemed: number;
  summary: string;
  voucherCode?: string;
}> {
  const { upsertDoc, bankAccount, item, targetCard, actorMark } = params;
  const available = roundRewardPoints(bankAccount.rewardPoints ?? 0);
  const cost = roundRewardPoints(item.pointsCost);
  if (!item.enabled) {
    throw new Error('This reward item is currently unavailable.');
  }
  if (cost <= 0) {
    throw new Error('Invalid reward cost.');
  }
  if (available < cost) {
    throw new Error(
      `Insufficient reward points. Need ${cost.toLocaleString()} pts, available ${available.toLocaleString()} pts.`
    );
  }

  const timestamp = new Date().toISOString();
  const receiptTxId = generateBankTxId('RW', bankAccount.branchCode || 'PTS');
  const nextPoints = roundRewardPoints(available - cost);
  const nextTotalRedeemed = roundRewardPoints((bankAccount.totalRewardPointsRedeemed ?? 0) + cost);

  let bankPatch: Record<string, unknown> = {
    rewardPoints: nextPoints,
    totalRewardPointsRedeemed: nextTotalRedeemed,
    lastMovementAt: timestamp,
  };
  let summary = '';
  let voucherCode: string | undefined;
  let txAmountEmr: number | undefined;
  let txAmountIon: number | undefined;

  if (item.kind === 'mat_ion') {
    const ion = roundIonTenths(item.valueIon ?? 0);
    if (ion <= 0) throw new Error('Invalid ION reward value.');
    txAmountIon = ion;
    bankPatch.matVaultIon = roundIonTenths((bankAccount.matVaultIon ?? 0) + ion);
    summary = `+${formatDecimalIonBreakdown(ion)} to MAT Vault`;
  } else if (item.kind === 'emr_credit') {
    const emr = Math.round(item.valueEmr ?? 0);
    if (emr <= 0) throw new Error('Invalid EMR reward value.');
    txAmountEmr = emr;
    bankPatch.emeraldBalance = Math.round((bankAccount.emeraldBalance ?? 0) + emr);
    summary = `+${emr.toLocaleString()} EMR bank credit`;
  } else if (item.kind === 'credit_bill') {
    const emr = Math.round(item.valueEmr ?? 0);
    if (emr <= 0) throw new Error('Invalid bill credit amount.');
    if (!targetCard || targetCard.cardType !== 'Credit') {
      throw new Error('Select a credit card to apply this bill credit.');
    }
    const used = Math.max(0, Math.round(targetCard.creditUsedEmr ?? 0));
    const applied = Math.min(used, emr);
    if (applied <= 0) {
      throw new Error(`Selected card •••• ${targetCard.cardLast4} has 0 EMR balance due.`);
    }
    txAmountEmr = applied;
    await upsertDoc(
      'finance',
      targetCard.id,
      {
        creditUsedEmr: Math.max(0, used - applied),
      },
      false
    );
    summary = `-${applied.toLocaleString()} EMR bill credit on •••• ${targetCard.cardLast4}`;
  } else {
    voucherCode = generateDocId('RWD', 'VCH');
    summary = `Voucher ${voucherCode} (${item.perkLabel || item.title})`;
  }

  const tx: BankTransaction = {
    id: `tx_${Date.now()}_rwc`,
    txId: receiptTxId,
    timestamp,
    type: 'PointsRedeem',
    ...(txAmountEmr !== undefined ? { amountEmr: txAmountEmr } : {}),
    ...(txAmountIon !== undefined ? { amountIon: txAmountIon } : {}),
    counterparty: `Rewards Catalog · ${item.title}`.slice(0, 80),
    branchCode: bankAccount.branchCode,
    note: `Redeemed ${cost.toLocaleString()} pts for ${item.title}: ${summary}`,
  };

  bankPatch.transactions = [tx, ...(bankAccount.transactions || [])].slice(0, 100);
  await upsertDoc('finance', bankAccount.id, bankPatch, false);

  try {
    const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'PTS');
    await upsertDoc(
      'finance',
      `fin_alr_${Date.now()}_rwc`,
      {
        kind: 'bank_alert',
        docId: alrDocId.slice(0, 40),
        citizenDocId: (bankAccount.citizenDocId || '').slice(0, 40),
        bankAccountId: bankAccount.id.slice(0, 128),
        bankDocId: bankAccount.docId.slice(0, 40),
        branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
        alertType: 'CardReward',
        severity: 'info',
        title: `Reward Redeemed: ${item.title}`.slice(0, 120),
        message: `${cost.toLocaleString()} pts redeemed on ${bankAccount.docId} → ${summary} (Ref ${receiptTxId}).`.slice(
          0,
          320
        ),
        ...(txAmountEmr !== undefined ? { amountEmr: txAmountEmr } : {}),
        read: false,
        status: 'Active',
        madeByMark: actorMark.slice(0, 80),
      },
      true
    );
  } catch {
    // Non-fatal alert error
  }

  return { receiptTxId, pointsRedeemed: cost, summary, voucherCode };
}

export async function redeemRewardPointsToMatVault(params: {
  upsertDoc: UpsertDocFn;
  bankAccount: FinanceRecord;
  pointsRequested: number;
  actorMark: string;
}): Promise<{
  receiptTxId: string;
  pointsRedeemed: number;
  ionCredited: number;
  breakdownLabel: string;
}> {
  const { upsertDoc, bankAccount, pointsRequested, actorMark } = params;
  const available = roundRewardPoints(bankAccount.rewardPoints ?? 0);
  const preview = getRewardPointsPreview(pointsRequested);

  if (preview.redeemablePoints < POINTS_PER_IUG) {
    throw new Error(`Minimum redemption is ${POINTS_PER_IUG} points (0.1 ION / 1 IUG).`);
  }
  if (preview.redeemablePoints > available) {
    throw new Error(
      `Insufficient reward points. Available: ${available.toLocaleString()} pts (need ${preview.redeemablePoints.toLocaleString()} pts).`
    );
  }

  const timestamp = new Date().toISOString();
  const receiptTxId = generateBankTxId('RW', bankAccount.branchCode || 'PTS');
  const nextPoints = roundRewardPoints(available - preview.redeemablePoints);
  const nextTotalRedeemed = roundRewardPoints(
    (bankAccount.totalRewardPointsRedeemed ?? 0) + preview.redeemablePoints
  );
  const nextVaultIon = roundIonTenths((bankAccount.matVaultIon ?? 0) + preview.ionTotal);
  const breakdownLabel = formatDecimalIonBreakdown(preview.ionTotal);

  const tx: BankTransaction = {
    id: `tx_${Date.now()}_ptr`,
    txId: receiptTxId,
    timestamp,
    type: 'PointsRedeem',
    amountIon: preview.ionTotal,
    counterparty: 'Rewards Points Redemption',
    branchCode: bankAccount.branchCode,
    note: `Redeemed ${preview.redeemablePoints.toLocaleString()} pts → +${breakdownLabel} [${formatMat(preview.ionTotal, { includeSubUnits: true, includeAltIug: true })}]`,
  };

  await upsertDoc(
    'finance',
    bankAccount.id,
    {
      rewardPoints: nextPoints,
      totalRewardPointsRedeemed: nextTotalRedeemed,
      matVaultIon: nextVaultIon,
      lastMovementAt: timestamp,
      transactions: [tx, ...(bankAccount.transactions || [])].slice(0, 100),
    },
    false
  );

  const alrDocId = generateDocId('ALR', bankAccount.branchCode || 'PTS');
  await upsertDoc(
    'finance',
    `fin_alr_${Date.now()}_ptr`,
    {
      kind: 'bank_alert',
      docId: alrDocId.slice(0, 40),
      citizenDocId: (bankAccount.citizenDocId || '').slice(0, 40),
      bankAccountId: bankAccount.id.slice(0, 128),
      bankDocId: bankAccount.docId.slice(0, 40),
      branchCode: (bankAccount.branchCode || 'BR-MC01-MAIN').slice(0, 32),
      alertType: 'CardReward',
      severity: 'info',
      title: `Points Redeemed: +${preview.ionTotal.toFixed(1)} ION`.slice(0, 120),
      message: `${preview.redeemablePoints.toLocaleString()} pts converted to ${breakdownLabel} in ${bankAccount.docId} MAT Vault (Ref ${receiptTxId}).`.slice(
        0,
        320
      ),
      read: false,
      status: 'Active',
      madeByMark: actorMark.slice(0, 80),
    },
    true
  );

  return {
    receiptTxId,
    pointsRedeemed: preview.redeemablePoints,
    ionCredited: preview.ionTotal,
    breakdownLabel,
  };
}

export async function grantRewardPointsByGov(params: {
  upsertDoc: UpsertDocFn;
  bankAccount: FinanceRecord;
  pointsToAdd: number;
  note?: string;
  actorMark: string;
}): Promise<{ receiptTxId: string; pointsAdded: number; nextPoints: number }> {
  const { upsertDoc, bankAccount, pointsToAdd, note, actorMark } = params;
  const cleanAdd = roundRewardPoints(pointsToAdd);
  if (cleanAdd <= 0) {
    throw new Error('Enter a positive number of points to grant.');
  }

  const timestamp = new Date().toISOString();
  const receiptTxId = generateBankTxId('RW', bankAccount.branchCode || 'PTS');
  const nextPoints = roundRewardPoints((bankAccount.rewardPoints ?? 0) + cleanAdd);
  const nextTotalEarned = roundRewardPoints(
    (bankAccount.totalRewardPointsEarned ?? 0) + cleanAdd
  );
  const preview = getRewardPointsPreview(cleanAdd);

  const tx: BankTransaction = {
    id: `tx_${Date.now()}_ptg`,
    txId: receiptTxId,
    timestamp,
    type: 'PointsEarned',
    counterparty: 'Gov / Bank Points Grant',
    branchCode: bankAccount.branchCode,
    note: `${note?.trim() || 'Manual reward points adjustment'}: +${cleanAdd.toLocaleString()} pts (≈ ${preview.decimalLabel})`,
  };

  await upsertDoc(
    'finance',
    bankAccount.id,
    {
      rewardPoints: nextPoints,
      totalRewardPointsEarned: nextTotalEarned,
      lastMovementAt: timestamp,
      transactions: [tx, ...(bankAccount.transactions || [])].slice(0, 100),
    },
    false
  );

  return { receiptTxId, pointsAdded: cleanAdd, nextPoints };
}

