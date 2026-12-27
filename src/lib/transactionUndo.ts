import {
  BankTransaction,
  FinanceRecord,
  StaffRecord,
} from '../types/civic';
import {
  emrToRewardPoints,
  ionToEmr,
  roundIonTenths,
  roundRewardPoints,
} from './currency';

export type UndoUpsertDocFn = (
  subcollection: string,
  rawId: string,
  data: Record<string, unknown>,
  isCreate?: boolean
) => Promise<void>;

export type UndoRemoveDocFn = (
  subcollection: string,
  rawId: string
) => Promise<void>;

export interface UndoBankTransactionParams {
  txId?: string;
  targetBankId?: string;
  targetTxEntryId?: string;
  targetDepositCheckId?: string;
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  merchants: FinanceRecord[];
  quickPayCodes: FinanceRecord[];
  paymentRequests: FinanceRecord[];
  depositChecks: FinanceRecord[];
  taxBills: FinanceRecord[];
  cardCashbacks: FinanceRecord[];
  cardGambles: FinanceRecord[];
  shops: StaffRecord[];
  emrPerIon: number;
}

export interface UndoBankMutation {
  bankId: string;
  bankDocId: string;
  emeraldDelta: number;
  matIonDelta: number;
  pointsDelta: number;
  pointsEarnedDelta: number;
  pointsRedeemedDelta: number;
  interestEarnedDelta: number;
  removeTxEntryIds: Set<string>;
}

export interface UndoCardMutation {
  cardId: string;
  cardDocId: string;
  creditUsedDelta: number;
}

export interface UndoMerchantMutation {
  merchantId: string;
  merchantDocId: string;
  totalSalesDelta: number;
  totalTaxAccruedDelta: number;
  totalTaxPaidDelta: number;
  cardTaxCollectedDelta: number;
  cardTaxPaidDelta: number;
}

export interface UndoShopMutation {
  shopId: string;
  shopName: string;
  onlineSalesIonDelta: number;
  commissionEarnedIonDelta: number;
  commissionPaidIonDelta: number;
  cashRemittedIonDelta: number;
  removeSettlementTxIds: Set<string>;
}

export interface TransactionUndoPlan {
  txId: string;
  matchedLegsCount: number;
  bankMutations: UndoBankMutation[];
  cardMutations: UndoCardMutation[];
  merchantMutations: UndoMerchantMutation[];
  shopMutations: UndoShopMutation[];
  paymentRequestsToReset: FinanceRecord[];
  quickPayCodesToReset: FinanceRecord[];
  taxBillsToReopen: FinanceRecord[];
  taxBillsToDelete: FinanceRecord[];
  depositChecksToDelete: FinanceRecord[];
  cashbacksToDelete: FinanceRecord[];
  cashbacksToReset: FinanceRecord[];
  gamblesToDelete: FinanceRecord[];
  originalTxMarkersToClear: {
    bankId: string;
    matchTxId?: string;
    gambleDocId?: string;
  }[];
  summaryLines: string[];
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function parsePointsFromNote(note?: string): number {
  if (!note) return 0;
  // Matches "Redeemed 1,200 pts" or "+500 pts"
  const m = note.match(/(?:Redeemed\s+|\+)([\d,]+(?:\.\d+)?)\s*pts/i);
  if (!m) return 0;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? roundRewardPoints(val) : 0;
}

function parseSalesTaxFromNote(note?: string): number {
  if (!note) return 0;
  const m = note.match(/Sales tax\s+([\d,]+(?:\.\d+)?)\s*EMR/i);
  if (!m) return 0;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val >= 0 ? round2(val) : 0;
}

function parseTaxDocIdFromText(text?: string): string | null {
  if (!text) return null;
  const m = text.match(/\b(TX-[A-Z0-9-]+)\b/i);
  return m ? m[1].toUpperCase() : null;
}

function isSpendAwardedPointsTx(tx: BankTransaction, card?: FinanceRecord): boolean {
  if ((tx.amountEmr ?? 0) >= 0) return false;
  if (
    tx.type === 'UPIPayment' ||
    tx.type === 'CreditCardUPI' ||
    tx.type === 'PaymentRequest'
  ) {
    return true;
  }
  if (tx.paymentMethod === 'CreditSpend') {
    return true;
  }
  if (tx.type === 'QuickPay' || tx.type === 'CreditCardSpend') {
    const network = card?.cardNetwork || tx.cardNetwork;
    return network === 'Visa' || network === 'Mastercard';
  }
  return false;
}

/**
 * Builds a complete, deterministic reversal plan for a bank transaction (or deposit_check)
 * across all affected bank accounts, credit cards, merchants, agent shops, reward points,
 * cashback/gamble records, payment requests, quick pay codes, tax bills, and chest checks.
 */
export function buildTransactionUndoPlan(
  params: UndoBankTransactionParams
): TransactionUndoPlan {
  const {
    targetBankId,
    targetTxEntryId,
    targetDepositCheckId,
    bankAccounts,
    bankCards,
    merchants,
    quickPayCodes,
    paymentRequests,
    depositChecks,
    taxBills,
    cardCashbacks,
    cardGambles,
    shops,
    emrPerIon,
  } = params;

  const explicitDepositCheck = targetDepositCheckId
    ? depositChecks.find((d) => d.id === targetDepositCheckId)
    : undefined;

  const resolvedTxId = (
    params.txId ||
    explicitDepositCheck?.depositTxId ||
    ''
  ).trim();

  // Match all linked deposit_check records
  const linkedDepositChecks = depositChecks.filter((d) => {
    if (explicitDepositCheck && d.id === explicitDepositCheck.id) return true;
    if (!resolvedTxId) return false;
    return d.depositTxId === resolvedTxId || d.reversalTxId === resolvedTxId;
  });

  // Collect all txIds that should be removed together (e.g. a deposit_check's deposit + its auto-reversal)
  const allTxIdsToUndo = new Set<string>();
  if (resolvedTxId) allTxIdsToUndo.add(resolvedTxId);
  for (const dc of linkedDepositChecks) {
    if (dc.depositTxId) allTxIdsToUndo.add(dc.depositTxId);
    if (dc.reversalTxId) allTxIdsToUndo.add(dc.reversalTxId);
  }

  // Gather every matching bank ledger leg across ALL accounts
  const matchedLegs: { bank: FinanceRecord; tx: BankTransaction }[] = [];
  const seenLegKeys = new Set<string>();
  for (const bank of bankAccounts) {
    for (const tx of bank.transactions || []) {
      const matchById = tx.txId && allTxIdsToUndo.has(tx.txId);
      const matchByEntry =
        targetBankId &&
        targetTxEntryId &&
        bank.id === targetBankId &&
        tx.id === targetTxEntryId;
      if (!matchById && !matchByEntry) continue;
      const legKey = `${bank.id}:${tx.id}`;
      if (seenLegKeys.has(legKey)) continue;
      seenLegKeys.add(legKey);
      matchedLegs.push({ bank, tx });
    }
  }

  const bankMutMap = new Map<string, UndoBankMutation>();
  const cardMutMap = new Map<string, UndoCardMutation>();
  const merchMutMap = new Map<string, UndoMerchantMutation>();
  const shopMutMap = new Map<string, UndoShopMutation>();

  const getBankMut = (bank: FinanceRecord): UndoBankMutation => {
    let m = bankMutMap.get(bank.id);
    if (!m) {
      m = {
        bankId: bank.id,
        bankDocId: bank.docId,
        emeraldDelta: 0,
        matIonDelta: 0,
        pointsDelta: 0,
        pointsEarnedDelta: 0,
        pointsRedeemedDelta: 0,
        interestEarnedDelta: 0,
        removeTxEntryIds: new Set<string>(),
      };
      bankMutMap.set(bank.id, m);
    }
    return m;
  };

  const getCardMut = (card: FinanceRecord): UndoCardMutation => {
    let m = cardMutMap.get(card.id);
    if (!m) {
      m = {
        cardId: card.id,
        cardDocId: card.docId,
        creditUsedDelta: 0,
      };
      cardMutMap.set(card.id, m);
    }
    return m;
  };

  const getMerchMut = (merch: FinanceRecord): UndoMerchantMutation => {
    let m = merchMutMap.get(merch.id);
    if (!m) {
      m = {
        merchantId: merch.id,
        merchantDocId: merch.docId,
        totalSalesDelta: 0,
        totalTaxAccruedDelta: 0,
        totalTaxPaidDelta: 0,
        cardTaxCollectedDelta: 0,
        cardTaxPaidDelta: 0,
      };
      merchMutMap.set(merch.id, m);
    }
    return m;
  };

  const getShopMut = (shop: StaffRecord): UndoShopMutation => {
    let m = shopMutMap.get(shop.id);
    if (!m) {
      m = {
        shopId: shop.id,
        shopName: shop.name || shop.officialMark || shop.code,
        onlineSalesIonDelta: 0,
        commissionEarnedIonDelta: 0,
        commissionPaidIonDelta: 0,
        cashRemittedIonDelta: 0,
        removeSettlementTxIds: new Set<string>(),
      };
      shopMutMap.set(shop.id, m);
    }
    return m;
  };

  const findCardForTx = (bank: FinanceRecord, tx: BankTransaction): FinanceRecord | undefined => {
    if (tx.cardId) {
      const exact = bankCards.find((c) => c.id === tx.cardId);
      if (exact) return exact;
    }
    if (tx.cardLast4) {
      const byLast4 = bankCards.find(
        (c) => c.bankAccountId === bank.id && c.cardLast4 === tx.cardLast4
      );
      if (byLast4) return byLast4;
    }
    return undefined;
  };

  const findMerchantForTx = (bank: FinanceRecord, tx: BankTransaction): FinanceRecord | undefined => {
    if (tx.merchantId) {
      const byId = merchants.find((m) => m.id === tx.merchantId);
      if (byId) return byId;
    }
    if (tx.merchantDocId) {
      const byDoc = merchants.find((m) => m.docId === tx.merchantDocId);
      if (byDoc) return byDoc;
    }
    return merchants.find((m) => m.bankAccountId === bank.id || m.bankDocId === bank.docId);
  };

  // Detect merchant link across customer legs so MerchantSale leg can always resolve its merchant
  const customerLegMerchant = matchedLegs
    .map(({ tx }) =>
      tx.merchantId
        ? merchants.find((m) => m.id === tx.merchantId)
        : tx.merchantDocId
        ? merchants.find((m) => m.docId === tx.merchantDocId)
        : undefined
    )
    .find(Boolean);

  // Detect already-reversed deposit checks whose DepositReversal leg may have fallen off the 100-entry history
  const handledReversedDepositTxIds = new Set<string>();
  for (const dc of linkedDepositChecks) {
    if (dc.verificationStatus === 'ReversedMismatch' && dc.depositTxId) {
      const hasDepositLeg = matchedLegs.some(
        ({ tx }) => tx.type === 'Deposit' && tx.txId === dc.depositTxId
      );
      const hasReversalLeg = matchedLegs.some(
        ({ tx }) => tx.type === 'DepositReversal' && tx.txId === dc.reversalTxId
      );
      if (hasDepositLeg && !hasReversalLeg) {
        // Reversal already happened earlier even though its ledger entry wasn't found — do NOT subtract again.
        handledReversedDepositTxIds.add(dc.depositTxId);
      }
      if (!hasDepositLeg && !hasReversalLeg) {
        handledReversedDepositTxIds.add(dc.depositTxId);
      }
    }
  }

  const taxBillsToReopenMap = new Map<string, FinanceRecord>();
  const taxBillsToDeleteMap = new Map<string, FinanceRecord>();
  const quickPayToResetMap = new Map<string, FinanceRecord>();
  const paymentRequestsToResetMap = new Map<string, FinanceRecord>();
  const cashbacksToDeleteMap = new Map<string, FinanceRecord>();
  const cashbacksToResetMap = new Map<string, FinanceRecord>();
  const gamblesToDeleteMap = new Map<string, FinanceRecord>();
  const originalTxMarkersToClear: {
    bankId: string;
    matchTxId?: string;
    gambleDocId?: string;
  }[] = [];

  for (const { bank, tx } of matchedLegs) {
    const bm = getBankMut(bank);
    bm.removeTxEntryIds.add(tx.id);

    const card = findCardForTx(bank, tx);
    const emr = Number.isFinite(tx.amountEmr) ? (tx.amountEmr as number) : 0;
    const ion = Number.isFinite(tx.amountIon) ? (tx.amountIon as number) : 0;

    // Avoid double-reversing a Deposit that was already reversed by DepositMismatch
    if (
      tx.type === 'Deposit' &&
      tx.txId &&
      handledReversedDepositTxIds.has(tx.txId)
    ) {
      continue;
    }

    // Handle credit-card-billed outgoing legs (did NOT deduct bank.emeraldBalance)
    const isCreditSpendLeg =
      emr < 0 &&
      card?.cardType === 'Credit' &&
      (tx.type === 'CreditCardSpend' ||
        tx.type === 'CreditCardUPI' ||
        tx.type === 'QuickPay' ||
        tx.type === 'PaymentRequest');

    const isCreditCashWithdrawal =
      emr < 0 &&
      tx.type === 'Withdrawal' &&
      tx.note.toLowerCase().includes('credit cash withdrawal');

    if (isCreditSpendLeg && card) {
      getCardMut(card).creditUsedDelta -= Math.abs(emr);
    } else if (isCreditCashWithdrawal) {
      const targetCreditCard =
        (card?.cardType === 'Credit' ? card : undefined) ||
        bankCards.find((c) => c.bankAccountId === bank.id && c.cardType === 'Credit');
      if (targetCreditCard) {
        getCardMut(targetCreditCard).creditUsedDelta -= Math.abs(emr);
      } else {
        bm.emeraldDelta -= emr;
      }
    } else if (tx.type === 'GambleRefund') {
      const gambleRec = cardGambles.find(
        (g) => (tx.gambleId && g.docId === tx.gambleId) || (tx.txId && g.refundTxId === tx.txId)
      );
      if (gambleRec) {
        gamblesToDeleteMap.set(gambleRec.id, gambleRec);
        if (gambleRec.txId) {
          originalTxMarkersToClear.push({
            bankId: bank.id,
            matchTxId: gambleRec.txId,
            gambleDocId: gambleRec.docId,
          });
        }
      }
      if (card?.cardType === 'Credit') {
        // Winning gamble on Credit card lowered creditUsedEmr; restore it cleanly
        getCardMut(card).creditUsedDelta += Math.abs(emr);
      } else {
        bm.emeraldDelta -= emr;
      }
    } else {
      // Standard balance reversal: added money is removed, deducted money is added back
      if (emr !== 0) bm.emeraldDelta -= emr;
      if (ion !== 0) bm.matIonDelta -= ion;
    }

    // Claw back auto-earned reward points on spend legs
    if (isSpendAwardedPointsTx(tx, card)) {
      const pts = emrToRewardPoints(Math.abs(emr));
      if (pts > 0) {
        bm.pointsDelta -= pts;
        bm.pointsEarnedDelta -= pts;
      }
    }

    // Specific transaction type side-effect reversals
    if (tx.type === 'CreditCardBill' && emr < 0 && card) {
      getCardMut(card).creditUsedDelta += Math.abs(emr);
    }

    if (tx.type === 'InterestPayout' && emr > 0) {
      bm.interestEarnedDelta -= emr;
    }

    if (tx.type === 'PointsRedeem') {
      const pts = parsePointsFromNote(tx.note);
      if (pts > 0) {
        bm.pointsDelta += pts;
        bm.pointsRedeemedDelta -= pts;
      }
    }

    if (tx.type === 'PointsEarned') {
      const pts = parsePointsFromNote(tx.note);
      if (pts > 0) {
        bm.pointsDelta -= pts;
        bm.pointsEarnedDelta -= pts;
      }
    }

    if (tx.type === 'MerchantSale' && emr > 0) {
      const merch = customerLegMerchant || findMerchantForTx(bank, tx);
      if (merch) {
        const mm = getMerchMut(merch);
        const cardTax = Number.isFinite(tx.cardTaxEmr) ? (tx.cardTaxEmr as number) : 0;
        const grossSale =
          tx.cardTaxPaidBy === 'Merchant' ? round2(emr + cardTax) : round2(emr);
        const salesTax = parseSalesTaxFromNote(tx.note);
        mm.totalSalesDelta -= grossSale;
        mm.totalTaxAccruedDelta -= salesTax;
        if (tx.cardTaxPaidBy === 'Customer') {
          mm.cardTaxCollectedDelta -= cardTax;
        } else if (tx.cardTaxPaidBy === 'Merchant') {
          mm.cardTaxPaidDelta -= cardTax;
        }
      }
    }

    if (tx.type === 'QuickPay' && emr < 0) {
      const qp = quickPayCodes.find(
        (q) =>
          q.status === 'Used' &&
          q.lastUsedAt &&
          (q.lastUsedAt === tx.timestamp ||
            (tx.merchantName && q.lastMerchantName === tx.merchantName && q.lastUsedAt.slice(0, 16) === tx.timestamp.slice(0, 16)))
      );
      if (qp) {
        quickPayToResetMap.set(qp.id, qp);
      }
    }

    if (tx.type === 'PaymentRequest' && emr > 0) {
      const merch = customerLegMerchant || merchants.find((m) => m.bankAccountId === bank.id);
      if (merch) {
        const mm = getMerchMut(merch);
        const taxRate = merch.taxRatePct ?? 5;
        const salesTax = round2((emr * taxRate) / 100);
        mm.totalSalesDelta -= emr;
        mm.totalTaxAccruedDelta -= salesTax;
      }
    }

    if (tx.type === 'TaxPayment' && emr !== 0) {
      const taxDocId = parseTaxDocIdFromText(`${tx.note} ${tx.counterparty || ''}`);
      const isBizRemittance = tx.note.toLowerCase().includes('business sales tax remittance');
      if (isBizRemittance) {
        const merch = findMerchantForTx(bank, tx);
        if (merch) {
          getMerchMut(merch).totalTaxPaidDelta -= Math.abs(emr);
        }
      }
      if (taxDocId) {
        const bill = taxBills.find((t) => t.docId.toUpperCase() === taxDocId);
        if (bill) {
          if (isBizRemittance) {
            taxBillsToDeleteMap.set(bill.id, bill);
          } else {
            taxBillsToReopenMap.set(bill.id, bill);
          }
        }
      }
    }

    if (tx.type === 'CashbackPayout' && tx.txId) {
      const linkedCbs = cardCashbacks.filter((cb) => cb.refundTxId === tx.txId);
      for (const cb of linkedCbs) {
        cashbacksToResetMap.set(cb.id, cb);
      }
    }
  }

  // Handle deposit_check records whose Deposit leg was already trimmed out of bank.transactions
  for (const dc of linkedDepositChecks) {
    if (
      dc.verificationStatus !== 'ReversedMismatch' &&
      !handledReversedDepositTxIds.has(dc.depositTxId || '')
    ) {
      const hasDepositLeg = matchedLegs.some(
        ({ tx }) => tx.type === 'Deposit' && tx.txId === dc.depositTxId
      );
      if (!hasDepositLeg) {
        const targetBank = bankAccounts.find(
          (b) => b.id === dc.bankAccountId || b.docId === dc.bankDocId
        );
        if (targetBank) {
          const bm = getBankMut(targetBank);
          if ((dc.creditedEmr ?? 0) > 0) bm.emeraldDelta -= dc.creditedEmr ?? 0;
          if ((dc.creditedMatIon ?? 0) > 0) bm.matIonDelta -= dc.creditedMatIon ?? 0;
        }
      }
    }
  }

  // Linked payment_request records (reopen back to Pending)
  for (const pr of paymentRequests) {
    if (pr.paidTxId && allTxIdsToUndo.has(pr.paidTxId)) {
      paymentRequestsToResetMap.set(pr.id, pr);
      // Reverse standalone Agent Shop onlineSalesIon & commissionEarnedIon if applicable
      const outLeg = matchedLegs.find(
        ({ tx }) => tx.txId === pr.paidTxId && (tx.amountEmr ?? 0) < 0
      );
      if (outLeg?.tx.merchantId) {
        const shop = shops.find((s) => s.id === outLeg.tx.merchantId);
        if (shop) {
          const amtEmr = Math.abs(outLeg.tx.amountEmr ?? pr.amountEmr ?? 0);
          const saleIon = Math.max(1, Math.round(amtEmr / Math.max(0.001, emrPerIon)));
          const commIon = Math.max(1, Math.round(saleIon * (shop.commissionRate ?? 0.05)));
          const sm = getShopMut(shop);
          sm.onlineSalesIonDelta -= saleIon;
          sm.commissionEarnedIonDelta -= commIon;
        }
      }
    }
  }

  // Linked card_cashback records tied to the deleted spend txId
  for (const cb of cardCashbacks) {
    if (cb.txId && allTxIdsToUndo.has(cb.txId)) {
      cashbacksToDeleteMap.set(cb.id, cb);
      // If cashback was already paid out, also reverse the payout from the bank account
      if (cb.status === 'Paid' && (cb.rewardAmountEmr ?? 0) > 0) {
        const cbBank = bankAccounts.find(
          (b) => b.id === cb.bankAccountId || b.docId === cb.bankDocId
        );
        if (cbBank) {
          const bm = getBankMut(cbBank);
          const payoutLegAlreadyMatched = matchedLegs.some(
            ({ tx }) => cb.refundTxId && tx.txId === cb.refundTxId
          );
          if (!payoutLegAlreadyMatched) {
            bm.emeraldDelta -= cb.rewardAmountEmr ?? 0;
            if (cb.refundTxId) {
              for (const existingTx of cbBank.transactions || []) {
                if (existingTx.txId === cb.refundTxId) {
                  bm.removeTxEntryIds.add(existingTx.id);
                }
              }
            }
          }
        }
      }
    }
  }

  // Linked card_gamble records tied to the deleted spend txId
  for (const gm of cardGambles) {
    if (gm.txId && allTxIdsToUndo.has(gm.txId)) {
      gamblesToDeleteMap.set(gm.id, gm);
      if (gm.outcome === 'Won' && (gm.rewardAmountEmr ?? 0) > 0) {
        const alreadyMatched = matchedLegs.some(
          ({ tx }) => gm.refundTxId && tx.txId === gm.refundTxId
        );
        if (!alreadyMatched) {
          const gmCard = bankCards.find((c) => c.id === gm.cardId);
          const gmBank = bankAccounts.find(
            (b) => b.id === gm.bankAccountId || b.docId === gm.bankDocId
          );
          if (gmCard?.cardType === 'Credit') {
            getCardMut(gmCard).creditUsedDelta += gm.rewardAmountEmr ?? 0;
          } else if (gmBank) {
            getBankMut(gmBank).emeraldDelta -= gm.rewardAmountEmr ?? 0;
          }
          if (gmBank && gm.refundTxId) {
            const bm = getBankMut(gmBank);
            for (const existingTx of gmBank.transactions || []) {
              if (existingTx.txId === gm.refundTxId) {
                bm.removeTxEntryIds.add(existingTx.id);
              }
            }
          }
        }
      }
    }
  }

  // Linked Agent Shop settlement logs (matching txId or stripped -C / -R suffix)
  const baseSettlementIds = new Set<string>();
  for (const id of allTxIdsToUndo) {
    baseSettlementIds.add(id);
    if (id.endsWith('-C') || id.endsWith('-R')) {
      baseSettlementIds.add(id.slice(0, -2));
    }
  }
  for (const shop of shops) {
    for (const log of shop.settlementHistory || []) {
      if (log.txId && baseSettlementIds.has(log.txId)) {
        const sm = getShopMut(shop);
        sm.removeSettlementTxIds.add(log.txId);
        if (log.cashSettledIon) sm.cashRemittedIonDelta -= log.cashSettledIon;
        if (log.commissionSettledIon) sm.commissionPaidIonDelta -= log.commissionSettledIon;
      }
    }
  }

  const bankMutations = Array.from(bankMutMap.values());
  const cardMutations = Array.from(cardMutMap.values()).filter(
    (c) => Math.abs(c.creditUsedDelta) > 0.001
  );
  const merchantMutations = Array.from(merchMutMap.values()).filter(
    (m) =>
      Math.abs(m.totalSalesDelta) > 0.001 ||
      Math.abs(m.totalTaxAccruedDelta) > 0.001 ||
      Math.abs(m.totalTaxPaidDelta) > 0.001 ||
      Math.abs(m.cardTaxCollectedDelta) > 0.001 ||
      Math.abs(m.cardTaxPaidDelta) > 0.001
  );
  const shopMutations = Array.from(shopMutMap.values()).filter(
    (s) =>
      s.onlineSalesIonDelta !== 0 ||
      s.commissionEarnedIonDelta !== 0 ||
      s.commissionPaidIonDelta !== 0 ||
      s.cashRemittedIonDelta !== 0 ||
      s.removeSettlementTxIds.size > 0
  );

  // Build plain-English preview lines for the confirmation UI
  const summaryLines: string[] = [];
  for (const bm of bankMutations) {
    const parts: string[] = [];
    if (Math.abs(bm.emeraldDelta) > 0.001) {
      parts.push(
        `${bm.emeraldDelta >= 0 ? '+' : ''}${round2(bm.emeraldDelta).toLocaleString()} EMR`
      );
    }
    if (Math.abs(bm.matIonDelta) > 0.001) {
      parts.push(
        `${bm.matIonDelta >= 0 ? '+' : ''}${bm.matIonDelta.toFixed(1)} ION`
      );
    }
    if (Math.abs(bm.pointsDelta) > 0.001) {
      parts.push(
        `${bm.pointsDelta >= 0 ? '+' : ''}${roundRewardPoints(bm.pointsDelta).toLocaleString()} pts`
      );
    }
    if (parts.length > 0) {
      summaryLines.push(`${bm.bankDocId}: ${parts.join(' · ')}`);
    } else if (bm.removeTxEntryIds.size > 0) {
      summaryLines.push(`${bm.bankDocId}: removes ${bm.removeTxEntryIds.size} ledger entry`);
    }
  }
  for (const cm of cardMutations) {
    summaryLines.push(
      `Card ${cm.cardDocId}: credit used ${cm.creditUsedDelta >= 0 ? '+' : ''}${round2(cm.creditUsedDelta).toLocaleString()} EMR`
    );
  }
  for (const mm of merchantMutations) {
    if (Math.abs(mm.totalSalesDelta) > 0.001) {
      summaryLines.push(
        `Merchant ${mm.merchantDocId}: sales ${mm.totalSalesDelta >= 0 ? '+' : ''}${round2(mm.totalSalesDelta).toLocaleString()} EMR`
      );
    }
    if (Math.abs(mm.totalTaxPaidDelta) > 0.001) {
      summaryLines.push(
        `Merchant ${mm.merchantDocId}: tax paid ${mm.totalTaxPaidDelta >= 0 ? '+' : ''}${round2(mm.totalTaxPaidDelta).toLocaleString()} EMR`
      );
    }
  }
  for (const pr of paymentRequestsToResetMap.values()) {
    summaryLines.push(`Payment # ${pr.paymentNumber || pr.docId}: reset to Pending`);
  }
  for (const dc of linkedDepositChecks) {
    summaryLines.push(`Delete Deposit Check ${dc.docId}`);
  }
  for (const tb of taxBillsToReopenMap.values()) {
    summaryLines.push(`Tax Bill ${tb.docId}: reset to Unpaid`);
  }
  for (const tb of taxBillsToDeleteMap.values()) {
    summaryLines.push(`Delete Tax Bill ${tb.docId}`);
  }
  for (const cb of cashbacksToDeleteMap.values()) {
    summaryLines.push(`Delete linked cashback ${cb.docId}`);
  }
  for (const cb of cashbacksToResetMap.values()) {
    summaryLines.push(`Cashback ${cb.docId}: reset to Pending`);
  }
  for (const gm of gamblesToDeleteMap.values()) {
    summaryLines.push(`Delete linked gamble ${gm.docId}`);
  }
  for (const qp of quickPayToResetMap.values()) {
    summaryLines.push(`Quick Pay ${qp.docId}: restored to Active`);
  }
  for (const sm of shopMutations) {
    const parts: string[] = [];
    if (sm.onlineSalesIonDelta !== 0) {
      parts.push(`sales ${sm.onlineSalesIonDelta} ION`);
    }
    if (sm.commissionPaidIonDelta !== 0) {
      parts.push(`comm paid ${sm.commissionPaidIonDelta} ION`);
    }
    if (sm.cashRemittedIonDelta !== 0) {
      parts.push(`cash remitted ${sm.cashRemittedIonDelta} ION`);
    }
    if (parts.length > 0) {
      summaryLines.push(`Shop ${sm.shopName}: ${parts.join(' · ')}`);
    }
  }
  if (summaryLines.length === 0) {
    summaryLines.push('Removes transaction ledger entry (no balance delta detected).');
  }

  return {
    txId: resolvedTxId || targetTxEntryId || explicitDepositCheck?.docId || 'TXN',
    matchedLegsCount: matchedLegs.length,
    bankMutations,
    cardMutations,
    merchantMutations,
    shopMutations,
    paymentRequestsToReset: Array.from(paymentRequestsToResetMap.values()),
    quickPayCodesToReset: Array.from(quickPayToResetMap.values()),
    taxBillsToReopen: Array.from(taxBillsToReopenMap.values()),
    taxBillsToDelete: Array.from(taxBillsToDeleteMap.values()),
    depositChecksToDelete: linkedDepositChecks,
    cashbacksToDelete: Array.from(cashbacksToDeleteMap.values()),
    cashbacksToReset: Array.from(cashbacksToResetMap.values()),
    gamblesToDelete: Array.from(gamblesToDeleteMap.values()),
    originalTxMarkersToClear,
    summaryLines,
  };
}

/**
 * Executes a TransactionUndoPlan against Firestore via upsertDoc / removeDoc.
 */
export async function executeTransactionUndoPlan(
  plan: TransactionUndoPlan,
  ctx: {
    bankAccounts: FinanceRecord[];
    bankCards: FinanceRecord[];
    merchants: FinanceRecord[];
    shops: StaffRecord[];
    upsertDoc: UndoUpsertDocFn;
    removeDoc: UndoRemoveDocFn;
  }
): Promise<void> {
  const { bankAccounts, bankCards, merchants, shops, upsertDoc, removeDoc } = ctx;

  // 1. Update all affected bank accounts (balances, points, interest, and ledger removal)
  for (const bm of plan.bankMutations) {
    const bank = bankAccounts.find((b) => b.id === bm.bankId);
    if (!bank) continue;

    const markersForBank = plan.originalTxMarkersToClear.filter(
      (mk) => mk.bankId === bank.id
    );

    const nextTransactions = (bank.transactions || [])
      .filter((tx) => !bm.removeTxEntryIds.has(tx.id))
      .map((tx) => {
        const marker = markersForBank.find(
          (mk) =>
            (mk.matchTxId && tx.txId === mk.matchTxId) ||
            (mk.gambleDocId && tx.gambleId === mk.gambleDocId)
        );
        if (!marker) return tx;
        const copy: BankTransaction = { ...tx };
        delete copy.gambledStatus;
        delete copy.gambleOddsPct;
        delete copy.gambleId;
        return copy;
      });

    const patch: Record<string, unknown> = {
      transactions: nextTransactions.slice(0, 100),
    };
    if (Math.abs(bm.emeraldDelta) > 0.001) {
      patch.emeraldBalance = round2(
        Math.max(0, (bank.emeraldBalance ?? 0) + bm.emeraldDelta)
      );
    }
    if (Math.abs(bm.matIonDelta) > 0.001) {
      patch.matVaultIon = roundIonTenths(
        Math.max(0, (bank.matVaultIon ?? 0) + bm.matIonDelta)
      );
    }
    if (Math.abs(bm.pointsDelta) > 0.001) {
      patch.rewardPoints = roundRewardPoints(
        Math.max(0, (bank.rewardPoints ?? 0) + bm.pointsDelta)
      );
    }
    if (Math.abs(bm.pointsEarnedDelta) > 0.001) {
      patch.totalRewardPointsEarned = roundRewardPoints(
        Math.max(0, (bank.totalRewardPointsEarned ?? 0) + bm.pointsEarnedDelta)
      );
    }
    if (Math.abs(bm.pointsRedeemedDelta) > 0.001) {
      patch.totalRewardPointsRedeemed = roundRewardPoints(
        Math.max(0, (bank.totalRewardPointsRedeemed ?? 0) + bm.pointsRedeemedDelta)
      );
    }
    if (Math.abs(bm.interestEarnedDelta) > 0.001) {
      patch.totalInterestEarnedEmr = round2(
        Math.max(0, (bank.totalInterestEarnedEmr ?? 0) + bm.interestEarnedDelta)
      );
    }

    await upsertDoc('finance', bank.id, patch, false);
  }

  // 2. Update affected credit cards
  for (const cm of plan.cardMutations) {
    const card = bankCards.find((c) => c.id === cm.cardId);
    if (!card) continue;
    await upsertDoc(
      'finance',
      card.id,
      {
        creditUsedEmr: round2(
          Math.max(0, (card.creditUsedEmr ?? 0) + cm.creditUsedDelta)
        ),
      },
      false
    );
  }

  // 3. Update affected merchants
  for (const mm of plan.merchantMutations) {
    const merch = merchants.find((m) => m.id === mm.merchantId);
    if (!merch) continue;
    const patch: Record<string, unknown> = {};
    if (Math.abs(mm.totalSalesDelta) > 0.001) {
      patch.totalSalesEmr = round2(
        Math.max(0, (merch.totalSalesEmr ?? 0) + mm.totalSalesDelta)
      );
    }
    if (Math.abs(mm.totalTaxAccruedDelta) > 0.001) {
      patch.totalTaxAccruedEmr = round2(
        Math.max(0, (merch.totalTaxAccruedEmr ?? 0) + mm.totalTaxAccruedDelta)
      );
    }
    if (Math.abs(mm.totalTaxPaidDelta) > 0.001) {
      patch.totalTaxPaidEmr = round2(
        Math.max(0, (merch.totalTaxPaidEmr ?? 0) + mm.totalTaxPaidDelta)
      );
    }
    if (Math.abs(mm.cardTaxCollectedDelta) > 0.001) {
      patch.cardTaxCollectedEmr = round2(
        Math.max(0, (merch.cardTaxCollectedEmr ?? 0) + mm.cardTaxCollectedDelta)
      );
    }
    if (Math.abs(mm.cardTaxPaidDelta) > 0.001) {
      patch.cardTaxPaidEmr = round2(
        Math.max(0, (merch.cardTaxPaidEmr ?? 0) + mm.cardTaxPaidDelta)
      );
    }
    if (Object.keys(patch).length > 0) {
      await upsertDoc('finance', merch.id, patch, false);
    }
  }

  // 4. Update affected agent shops (if standalone Agent POS payment request or settlement)
  for (const sm of plan.shopMutations) {
    const shop = shops.find((s) => s.id === sm.shopId);
    if (!shop) continue;
    const patch: Record<string, unknown> = {};
    if (sm.onlineSalesIonDelta !== 0) {
      patch.onlineSalesIon = Math.max(0, (shop.onlineSalesIon ?? 0) + sm.onlineSalesIonDelta);
    }
    if (sm.commissionEarnedIonDelta !== 0) {
      patch.commissionEarnedIon = Math.max(
        0,
        (shop.commissionEarnedIon ?? 0) + sm.commissionEarnedIonDelta
      );
    }
    if (sm.commissionPaidIonDelta !== 0) {
      patch.commissionPaidIon = Math.max(
        0,
        (shop.commissionPaidIon ?? 0) + sm.commissionPaidIonDelta
      );
    }
    if (sm.cashRemittedIonDelta !== 0) {
      patch.cashRemittedIon = Math.max(
        0,
        (shop.cashRemittedIon ?? 0) + sm.cashRemittedIonDelta
      );
    }
    if (sm.removeSettlementTxIds.size > 0) {
      patch.settlementHistory = (shop.settlementHistory || []).filter(
        (l) => !l.txId || !sm.removeSettlementTxIds.has(l.txId)
      );
    }
    if (Object.keys(patch).length > 0) {
      await upsertDoc('staff', shop.id, patch, false);
    }
  }

  // 5. Reset linked payment requests back to Pending
  for (const pr of plan.paymentRequestsToReset) {
    await upsertDoc(
      'finance',
      pr.id,
      {
        status: 'Pending',
        paidByCitizenDocId: '',
        paidByName: '',
        paidByBankDocId: '',
        paidByCardLast4: '',
        paidMethod: '',
        paidTxId: '',
      },
      false
    );
  }

  // 6. Restore OneTime Quick Pay codes back to Active
  for (const qp of plan.quickPayCodesToReset) {
    await upsertDoc(
      'finance',
      qp.id,
      {
        status: 'Active',
        usesCount: Math.max(0, (qp.usesCount ?? 1) - 1),
      },
      false
    );
  }

  // 7. Reopen paid tax bills or remove auto-generated business remittance tax bills
  for (const tb of plan.taxBillsToReopen) {
    await upsertDoc(
      'finance',
      tb.id,
      { status: 'Unpaid', paidCurrency: '' },
      false
    );
  }
  for (const tb of plan.taxBillsToDelete) {
    await removeDoc('finance', tb.id);
  }

  // 8. Reset/delete linked cashback & gamble records
  for (const cb of plan.cashbacksToReset) {
    await upsertDoc(
      'finance',
      cb.id,
      { status: 'Pending', paidAt: '', refundTxId: '' },
      false
    );
  }
  for (const cb of plan.cashbacksToDelete) {
    await removeDoc('finance', cb.id);
  }
  for (const gm of plan.gamblesToDelete) {
    await removeDoc('finance', gm.id);
  }

  // 9. Remove linked deposit_check records
  for (const dc of plan.depositChecksToDelete) {
    await removeDoc('finance', dc.id);
  }
}

export function formatUndoSummaryIonFallback(ion: number, emrPerIon: number): number {
  return ionToEmr(ion, emrPerIon);
}
