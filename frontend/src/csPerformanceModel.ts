import type { Order, OrderPerformanceAdjustment } from "./api";
import { cents } from "./commerceUi";
import { formatCents, signedCents } from "./dashboardDisplay";
import { centsToYuan, effectiveOrderCents, type CrmOrder } from "./demo/customerCrm";

export type CsPerformanceSummary = {
  validCount: number;
  liveCount: number;
  privateCount: number;
  excludedCount: number;
  effectiveAmount: string;
  liveAmount: string;
  privateAmount: string;
  excludedAmount: string;
};

function sumFormalCents(orders: readonly Pick<Order, "bookingAmount" | "amount">[]): bigint {
  return orders.reduce((total, order) => total + (cents(order.bookingAmount ?? order.amount) ?? 0n), 0n);
}

export function summarizeFormalOrders(
  orders: readonly Pick<Order, "cancelled" | "performanceCancelled" | "status" | "dealChannel" | "bookingAmount" | "amount">[],
  adjustments: readonly OrderPerformanceAdjustment[] = [],
): CsPerformanceSummary {
  const excludedOrders = orders.filter(order => (order.performanceCancelled ?? order.cancelled) || order.status === "refunded");
  const excluded = new Set(excludedOrders);
  const validOrders = orders.filter(order => !excluded.has(order));
  const liveOrders = validOrders.filter(order => order.dealChannel !== "private");
  const privateOrders = validOrders.filter(order => order.dealChannel === "private");
  const sumAdjustments = (isPrivate: boolean) => adjustments
    .filter(adjustment => (adjustment.dealChannel === "private") === isPrivate)
    .reduce((sum, adjustment) => sum + (signedCents(adjustment.amountCny) ?? 0n), 0n);
  const liveCents = sumFormalCents(liveOrders) + sumAdjustments(false);
  const privateCents = sumFormalCents(privateOrders) + sumAdjustments(true);
  const excludedCents = sumFormalCents(excludedOrders);

  return {
    validCount: validOrders.length,
    liveCount: liveOrders.length,
    privateCount: privateOrders.length,
    excludedCount: excludedOrders.length,
    effectiveAmount: formatCents(liveCents + privateCents),
    liveAmount: formatCents(liveCents),
    privateAmount: formatCents(privateCents),
    excludedAmount: formatCents(excludedCents),
  };
}

export function summarizeDemoOrders(orders: readonly CrmOrder[]): CsPerformanceSummary {
  const valid = orders.filter(order => !order.cancelled);
  const live = valid.filter(order => order.channel !== "private");
  const priv = valid.filter(order => order.channel === "private");
  const excluded = orders.filter(order => order.cancelled);

  const liveCents = live.reduce((total, order) => total + effectiveOrderCents(order), 0);
  const privateCents = priv.reduce((total, order) => total + effectiveOrderCents(order), 0);
  const excludedCents = excluded.reduce((total, order) => total + order.materialCents + order.feeCents, 0);

  return {
    validCount: valid.length,
    liveCount: live.length,
    privateCount: priv.length,
    excludedCount: excluded.length,
    effectiveAmount: centsToYuan(liveCents + privateCents),
    liveAmount: centsToYuan(liveCents),
    privateAmount: centsToYuan(privateCents),
    excludedAmount: centsToYuan(excludedCents),
  };
}

export function formatPerfDate(date: string, today: string): { yearPrefix: string; rest: string } {
  if (date.length === 10 && today.length >= 5 && date.startsWith(today.slice(0, 5))) {
    return { yearPrefix: date.slice(0, 5), rest: date.slice(5) };
  }
  return { yearPrefix: "", rest: date };
}
