import { HttpError } from "../types.js";
import { centsToMoney, moneyToCents } from "./money.js";

export const PREPAY_CONSUMED_BLOCK_MESSAGE = "该收款溢缴预存已被后续订单抵扣，请先处理抵扣单";

const DEFAULT_FX_TO_CNY: Record<string, number> = {
  CNY: 1,
  USD: 7.24,
  TWD: 0.2235,
  SGD: 5.38,
  HKD: 0.93
};

export type MergeOrderCandidate = {
  id: string;
  orderRef: string;
  businessDate: string;
  createdAt?: string;
};

/**
 * 合并发货主单选择规则：勾选订单中「开单日期最新」者为主单；
 * 若开单日期相同，则按创建时间降序、订单号降序稳定选出唯一主单。
 */
export function selectMergePrimaryOrder<T extends MergeOrderCandidate>(orders: readonly T[]): T {
  if (!orders.length) throw new HttpError(400, "请至少选择两笔订单合并发货");
  return [...orders].sort((a, b) => {
    const dateCmp = b.businessDate.localeCompare(a.businessDate);
    if (dateCmp !== 0) return dateCmp;
    const createdCmp = String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""));
    if (createdCmp !== 0) return createdCmp;
    const refCmp = b.orderRef.localeCompare(a.orderRef);
    if (refCmp !== 0) return refCmp;
    return b.id.localeCompare(a.id);
  })[0];
}

export function buildMergeFreightPlan<T extends MergeOrderCandidate>(
  orders: readonly T[],
  shipDate: string,
  freightAmountCny: string
): {
  primaryOrder: T;
  secondaryOrderIds: string[];
  expenseBusinessDate: string;
  expenseLabel: string;
  freightCny: string;
} {
  if (orders.length < 2) {
    throw new HttpError(400, "合并发货至少需要勾选 2 笔未发货订单");
  }
  const latestOrderDate = orders.reduce(
    (max, item) => (item.businessDate > max ? item.businessDate : max),
    orders[0].businessDate
  );
  if (shipDate < latestOrderDate) {
    throw new HttpError(400, `实际发货日期不能早于所选订单最晚开单日期（${latestOrderDate}）`);
  }
  const freightCents = moneyToCents(freightAmountCny);
  if (freightCents < 0n) {
    throw new HttpError(400, "公用运费不能为负数");
  }
  const primaryOrder = selectMergePrimaryOrder(orders);
  const secondaryOrderIds = orders.filter((item) => item.id !== primaryOrder.id).map((item) => item.id);
  return {
    primaryOrder,
    secondaryOrderIds,
    expenseBusinessDate: shipDate,
    expenseLabel: `合并发货运费（共 ${orders.length} 单）`,
    freightCny: centsToMoney(freightCents)
  };
}

/**
 * 客户多付转预存拆分：
 * - credit_amount 严格按剩余应收核销，避免单据出现超额负数尾款；
 * - amount 保留客户实际转账原币总额供财务核流水；
 * - 溢出差额实时折算为人民币（CNY）记入客户预存流水。
 */
export function computeOverpaySplit(params: {
  amountCents: bigint;
  creditCents: bigint;
  remainingDueCents: bigint;
  receivedCnyCents: bigint | null;
  currency: string;
  customerCurrency: string;
}): {
  appliedCreditCents: bigint;
  overpayCreditCents: bigint;
  overpayCnyCents: bigint;
} {
  const { amountCents, creditCents, remainingDueCents, receivedCnyCents, currency, customerCurrency } = params;
  if (creditCents <= 0n) {
    throw new HttpError(400, "本次抵扣金额须大于 0");
  }
  if (remainingDueCents <= 0n) {
    return {
      appliedCreditCents: 0n,
      overpayCreditCents: creditCents,
      overpayCnyCents: toCnyCents(amountCents, currency, receivedCnyCents)
    };
  }
  if (creditCents <= remainingDueCents) {
    return {
      appliedCreditCents: creditCents,
      overpayCreditCents: 0n,
      overpayCnyCents: 0n
    };
  }
  const appliedCreditCents = remainingDueCents;
  const overpayCreditCents = creditCents - remainingDueCents;
  if (customerCurrency === "CNY" && currency === "CNY") {
    return { appliedCreditCents, overpayCreditCents, overpayCnyCents: overpayCreditCents };
  }
  const totalCny = toCnyCents(amountCents, currency, receivedCnyCents);
  const overpayCnyCents = creditCents > 0n ? (totalCny * overpayCreditCents + creditCents / 2n) / creditCents : 0n;
  return {
    appliedCreditCents,
    overpayCreditCents,
    overpayCnyCents: overpayCnyCents > 0n ? overpayCnyCents : 1n
  };
}

function toCnyCents(amountCents: bigint, currency: string, receivedCnyCents: bigint | null): bigint {
  if (receivedCnyCents != null && receivedCnyCents > 0n) return receivedCnyCents;
  if (currency === "CNY") return amountCents;
  const rate = DEFAULT_FX_TO_CNY[currency] ?? 1;
  return BigInt(Math.round(Number(amountCents) * rate));
}

export function convertCnyToOrderCurrencyCents(cnyCents: bigint, customerCurrency: string): bigint {
  if (customerCurrency === "CNY") return cnyCents;
  const rate = DEFAULT_FX_TO_CNY[customerCurrency] ?? 1;
  if (!Number.isFinite(rate) || rate <= 0) return cnyCents;
  return BigInt(Math.round(Number(cnyCents) / rate));
}

export function computePrepayDeduction(remainingDueCents: bigint, availableBalanceCents: bigint): bigint {
  if (remainingDueCents <= 0n || availableBalanceCents <= 0n) return 0n;
  return remainingDueCents < availableBalanceCents ? remainingDueCents : availableBalanceCents;
}

export function checkPrepayReversalAllowed(
  activeBalanceCents: bigint,
  creditToReverseCents: bigint
): { allowed: true } | { allowed: false; error: string } {
  if (creditToReverseCents > 0n && activeBalanceCents < creditToReverseCents) {
    return { allowed: false, error: PREPAY_CONSUMED_BLOCK_MESSAGE };
  }
  return { allowed: true };
}

export function computeWeightedGiftCost(
  oldStockQty: number,
  oldUnitCostCents: bigint,
  addQty: number,
  batchTotalCents: bigint
): {
  batchUnitCostCents: bigint;
  newStockQty: number;
  newUnitCostCents: bigint;
} {
  if (!Number.isInteger(addQty) || addQty <= 0) {
    throw new HttpError(400, "采购数量须为大于 0 的整数");
  }
  if (batchTotalCents <= 0n) {
    throw new HttpError(400, "采购总金额须大于 0");
  }
  const qtyBig = BigInt(addQty);
  const batchUnitCostCents = (batchTotalCents + qtyBig / 2n) / qtyBig;
  const oldQtyBig = BigInt(Math.max(0, oldStockQty));
  const newStockQty = Math.max(0, oldStockQty) + addQty;
  const totalValueCents = oldQtyBig * oldUnitCostCents + batchTotalCents;
  const newQtyBig = BigInt(newStockQty);
  const newUnitCostCents = (totalValueCents + newQtyBig / 2n) / newQtyBig;
  return { batchUnitCostCents, newStockQty, newUnitCostCents };
}

export function shouldIncludeReimbursementInOperatingCost(claim: {
  status: string;
  postedExpenseId?: string | null;
  claimType?: string | null;
}): boolean {
  if (claim.status !== "approved") return false;
  if (claim.postedExpenseId) return false;
  if (claim.claimType === "gift_purchase") return false;
  return true;
}
