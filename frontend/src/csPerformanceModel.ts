import type { Order } from "./api";
import { cents, money } from "./commerceUi";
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
  orders: readonly Pick<Order, "cancelled" | "status" | "dealChannel" | "bookingAmount" | "amount">[],
): CsPerformanceSummary {
  const validOrders = orders.filter(order => !order.cancelled && order.status !== "refunded");
  const liveOrders = validOrders.filter(order => order.dealChannel !== "private");
  const privateOrders = validOrders.filter(order => order.dealChannel === "private");
  const excludedOrders = orders.filter(order => order.cancelled || order.status === "refunded");

  const liveCents = sumFormalCents(liveOrders);
  const privateCents = sumFormalCents(privateOrders);
  const excludedCents = sumFormalCents(excludedOrders);

  return {
    validCount: validOrders.length,
    liveCount: liveOrders.length,
    privateCount: privateOrders.length,
    excludedCount: excludedOrders.length,
    effectiveAmount: money(liveCents + privateCents),
    liveAmount: money(liveCents),
    privateAmount: money(privateCents),
    excludedAmount: money(excludedCents),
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
