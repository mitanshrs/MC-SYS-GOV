import {
  BankTransaction,
  CardRewardRule,
  CardTierDef,
  CardTierFixedReward,
  FinanceRecord,
  RegistryMeta,
} from '../types/civic';
import { generateBankTxId, generateDocId } from './currency';

export const DEFAULT_CASHBACK_PAYOUT_DAYS = 7;

export const DEFAULT_CARD_TIERS: CardTierDef[] = [
  {
    id: 'tier_classic',
    name: 'Classic',
    rank: 1,
    colorHint: 'slate',
    description: 'Standard Visa & Mastercard tier.',
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_silver',
    name: 'Silver',
    rank: 2,
    colorHint: 'sky',
    description: 'Everyday perks and store cashback access.',
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_gold',
    name: 'Gold',
    rank: 3,
    colorHint: 'amber',
    description: 'Boosted cashback limits and tier bonus EMR.',
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_platinum',
    name: 'Platinum',
    rank: 4,
    colorHint: 'emerald',
    description: 'Premium rewards across featured merchants.',
    networks: ['Visa', 'Mastercard'],
  },
  {
    id: 'tier_black',
    name: 'Black',
    rank: 5,
    colorHint: 'violet',
    description: 'Top-tier fixed perks and VIP privileges.',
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

export function getEffectiveCardTiers(registry?: RegistryMeta | null): CardTierDef[] {
  const raw =
    registry?.cardTiers && registry.cardTiers.length > 0
      ? registry.cardTiers
      : DEFAULT_CARD_TIERS;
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

export function isVisaOrMastercard(card?: Pick<FinanceRecord, 'cardNetwork'> | null): boolean {
  return card?.cardNetwork === 'Visa' || card?.cardNetwork === 'Mastercard';
}

export function isMastercard(card?: Pick<FinanceRecord, 'cardNetwork'> | null): boolean {
  return card?.cardNetwork === 'Mastercard';
}

export function resolveCardTier(
  card: Pick<FinanceRecord, 'cardNetwork' | 'cardTierId' | 'cardTierName' | 'cardTierRank'>,
  registry?: RegistryMeta | null
): { id: string; name: string; rank: number; colorHint: NonNullable<CardTierDef['colorHint']> } {
  const tiers = getEffectiveCardTiers(registry);
  if (card.cardTierId) {
    const exact = tiers.find((t) => t.id === card.cardTierId);
    if (exact) {
      return {
        id: exact.id,
        name: exact.name,
        rank: exact.rank,
        colorHint: exact.colorHint || 'slate',
      };
    }
  }
  if (card.cardTierName && typeof card.cardTierRank === 'number') {
    const matched = tiers.find((t) => t.rank === card.cardTierRank);
    return {
      id: card.cardTierId || matched?.id || 'tier_custom',
      name: card.cardTierName,
      rank: card.cardTierRank,
      colorHint: matched?.colorHint || 'slate',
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
    colorHint: fallback.colorHint || 'slate',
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

export interface EvaluatedCashbackMatch {
  rule: CardRewardRule;
  rewardAmountEmr: number;
  payoutDelayDays: number;
}

export function evaluateCardCashbackRules(params: {
  card: FinanceRecord;
  amountEmr: number;
  merchantDocId?: string;
  registry?: RegistryMeta | null;
}): EvaluatedCashbackMatch[] {
  const { card, amountEmr, merchantDocId, registry } = params;
  if (!isVisaOrMastercard(card)) return [];
  if (!Number.isFinite(amountEmr) || amountEmr <= 0) return [];

  const rules = getEffectiveRewardRules(registry);
  if (rules.length === 0) return [];

  const net = card.cardNetwork as 'Visa' | 'Mastercard';
  const tier = resolveCardTier(card, registry);
  const normMerchant = (merchantDocId || '').trim().toUpperCase();

  const matches: EvaluatedCashbackMatch[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!rule.networks.includes(net)) continue;
    if (typeof rule.minTierRank === 'number' && tier.rank < rule.minTierRank) continue;
    if (typeof rule.minSpendEmr === 'number' && rule.minSpendEmr > 0 && amountEmr < rule.minSpendEmr) {
      continue;
    }
    if (rule.merchantDocIds && rule.merchantDocIds.length > 0) {
      if (!normMerchant) continue;
      const allowed = rule.merchantDocIds.map((m) => m.trim().toUpperCase());
      if (!allowed.includes(normMerchant)) continue;
    }

    const pctAmt =
      typeof rule.cashbackPct === 'number' && rule.cashbackPct > 0
        ? (amountEmr * rule.cashbackPct) / 100
        : 0;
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
  registry?: RegistryMeta | null;
  earnedAtIso?: string;
}): Promise<{ queuedCount: number; totalRewardEmr: number }> {
  const {
    upsertDoc,
    card,
    bankAccount,
    txId,
    amountEmr,
    merchantDocId,
    merchantName,
    registry,
    earnedAtIso,
  } = params;
  if (!bankAccount) return { queuedCount: 0, totalRewardEmr: 0 };

  const matches = evaluateCardCashbackRules({
    card,
    amountEmr,
    merchantDocId,
    registry,
  });
  if (matches.length === 0) return { queuedCount: 0, totalRewardEmr: 0 };

  const earnedAt = earnedAtIso || new Date().toISOString();
  const earnedMs = Date.parse(earnedAt) || Date.now();
  let totalRewardEmr = 0;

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
    } catch {
      // Non-fatal cashback queue error so checkout succeeds
    }
  }

  return { queuedCount: matches.length, totalRewardEmr };
}

export function getEligibleTierRewardsForCard(
  card: FinanceRecord,
  registry?: RegistryMeta | null
): Array<CardTierFixedReward & { claimed: boolean }> {
  if (!isVisaOrMastercard(card)) return [];
  const net = card.cardNetwork as 'Visa' | 'Mastercard';
  const tier = resolveCardTier(card, registry);
  const claimedSet = new Set(card.claimedTierRewardIds || []);
  return getEffectiveTierRewards(registry)
    .filter((r) => r.enabled && r.networks.includes(net) && tier.rank >= r.minTierRank)
    .map((r) => ({ ...r, claimed: claimedSet.has(r.id) }));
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
  if (existingClaimed.includes(reward.id)) {
    throw new Error('This tier reward has already been claimed on this card.');
  }

  const nextClaimed = [...existingClaimed, reward.id].slice(-40);
  const bonusEmr = Math.max(0, Number((reward.bonusEmr ?? 0).toFixed(2)));
  const timestamp = new Date().toISOString();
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
  winChancePct: number; // 5.0% floor to 65.0% ceiling
  missChancePct: number;
  oddsLabel: string; // e.g. "1 in 2.5"
  payoutEmr: number; // Full 100% transaction coverage on win
  bracketLabel: string;
  curveSamples: Array<{ amountEmr: number; winChancePct: number }>;
}

const SAMPLE_AMOUNTS = [10, 50, 100, 250, 500, 1000, 2500, 5000];

export function calculateMastercardGambleOdds(rawAmountEmr: number): GambleOddsBreakdown {
  const amount = Math.max(0, Number(Math.abs(rawAmountEmr)) || 0);
  const computePct = (amt: number): number => {
    const safe = Math.max(1, amt);
    // Smooth inverse power curve: small transactions have generous odds, big transactions drop sharply
    const raw = 70 / (1 + Math.pow(safe / 140, 0.8));
    return Number(Math.min(65, Math.max(5, raw)).toFixed(1));
  };

  const winChancePct = computePct(amount);
  const missChancePct = Number((100 - winChancePct).toFixed(1));
  const oneIn = winChancePct > 0 ? (100 / winChancePct).toFixed(winChancePct >= 20 ? 1 : 1) : '—';
  const bracketLabel =
    winChancePct >= 45
      ? 'High Odds'
      : winChancePct >= 25
      ? 'Balanced Odds'
      : winChancePct >= 12
      ? 'High Risk'
      : 'Jackpot Longshot';

  return {
    amountEmr: Number(amount.toFixed(2)),
    winChancePct,
    missChancePct,
    oddsLabel: `~1 in ${oneIn}`,
    payoutEmr: Number(amount.toFixed(2)),
    bracketLabel,
    curveSamples: SAMPLE_AMOUNTS.map((a) => ({ amountEmr: a, winChancePct: computePct(a) })),
  };
}

export interface GambleRollResult {
  outcome: 'Won' | 'Lost';
  rollValue: number; // 0.00 - 99.99 (< winChancePct means WIN)
  targetRotationDeg: number; // Total degrees to spin wheel clockwise so pointer at 12 o'clock lands inside WIN or MISS arc
}

/**
 * Generates an unbiased random roll using crypto.getRandomValues when available,
 * and computes the exact wheel rotation angle so the top pointer lands strictly
 * inside the emerald WIN sector (0° .. winSweepDeg) or the slate MISS sector.
 */
export function rollMastercardGamble(winChancePct: number): GambleRollResult {
  const clampedWin = Math.min(99, Math.max(1, winChancePct));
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

  const rollValue = Number((rand * 100).toFixed(2));
  const won = rollValue < clampedWin;

  // Wheel SVG draws WIN wedge starting at 0° (12 o'clock) clockwise to winSweepDeg
  const winSweepDeg = (clampedWin / 100) * 360;
  const edgePad = Math.min(4, winSweepDeg * 0.15, (360 - winSweepDeg) * 0.15);
  let targetAngleOnWheel: number;
  if (won) {
    targetAngleOnWheel = edgePad + Math.random() * Math.max(1, winSweepDeg - edgePad * 2);
  } else {
    targetAngleOnWheel =
      winSweepDeg + edgePad + Math.random() * Math.max(1, 360 - winSweepDeg - edgePad * 2);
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

export function getEligibleGambleTransactionsForCard(
  card: FinanceRecord,
  bankAccount: FinanceRecord | undefined,
  existingGambles: FinanceRecord[]
): Array<BankTransaction & { absAmountEmr: number; alreadyGambled: boolean; gambleOutcome?: 'Won' | 'Lost' }> {
  if (!isMastercard(card) || !bankAccount) return [];
  const gambledByTxId = new Map<string, FinanceRecord>();
  for (const g of existingGambles) {
    if (g.kind === 'card_gamble' && g.txId) {
      gambledByTxId.set(g.txId, g);
    }
  }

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
      return {
        ...tx,
        absAmountEmr: Number(Math.abs(tx.amountEmr ?? 0).toFixed(2)),
        alreadyGambled: Boolean(outcome),
        gambleOutcome: outcome,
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
}): Promise<{ gambleDocId: string; refundTxId?: string }> {
  const { upsertDoc, card, bankAccount, tx, odds, roll, actorMark } = params;
  const txKey = tx.txId || tx.id;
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
