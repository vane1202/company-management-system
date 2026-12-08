import { cents, money } from "./commerceUi";
import { yuan } from "./dashboardDisplay";
import type { Order, OrderRecord } from "./api";

export type OrderStatusFacts = {
  cancelled?: boolean;
  depositTransferred?: boolean;
  depositCredit?: string | null;
  status?: string;
  customerDue?: string | null;
  basePaid?: string | null;
  basePaymentCount?: number;
  hasSplitPayment?: boolean;
  hasFullPayment?: boolean;
  shippedOn?: string | null;
  chargeDue?: string | null;
  chargePaid?: string | null;
  hasSourcingNoSettle?: boolean;
  currency?: string;
};

export type OrderTagTone = "wait" | "balance" | "settled" | "ship" | "shipped" | "after" | "ph" | "void";
export type OrderTag = { key: string; label: string; tone: OrderTagTone };
export type PaymentKind = "unpaid" | "balance" | "settled-split" | "settled-full" | "void";
export type OrderStatusView = {
  tags: OrderTag[];
  voided: boolean;
  payment: PaymentKind;
  unshipped: boolean;
  aftersalesDue: boolean;
  followup: string | null;
  balanceText: string | null;
};

function asCents(value: string | null | undefined): bigint {
  if (value == null || String(value).trim() === "") return 0n;
  return cents(String(value).trim()) ?? 0n;
}

function minorToYuan(value: number) {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  const abs = Math.abs(safe);
  return (safe < 0 ? "-" : "") + Math.trunc(abs / 100) + "." + String(abs % 100).padStart(2, "0");
}

function formatAmount(value: bigint, currency?: string) {
  const text = yuan(money(value));
  if (!currency || currency === "CNY") return text;
  return text.replace(/^\u00a5/, "") + " " + currency;
}

export function classifyOrderStatus(facts: OrderStatusFacts): OrderStatusView {
  const ran = Boolean(facts.cancelled);
  const refunded = facts.status === "refunded";
  const voided = ran || refunded;
  const dueText = facts.customerDue;
  const dueKnown = dueText != null && String(dueText).trim() !== "";
  const due = dueKnown ? asCents(dueText) : 0n;
  const paid = asCents(facts.basePaid);
  const aftersalesDue = asCents(facts.chargeDue) > asCents(facts.chargePaid);
  const settled = dueKnown && due > 0n && paid >= due;
  const count = facts.basePaymentCount ?? 0;
  const full = settled && count === 1 && Boolean(facts.hasFullPayment) && !facts.hasSplitPayment;
  let payment: PaymentKind = "unpaid";
  if (voided) payment = "void";
  else if (full) payment = "settled-full";
  else if (settled) payment = "settled-split";
  else if (paid > 0n) payment = "balance";

  const tags: OrderTag[] = [];
  if (voided) tags.push({ key: "void", label: facts.depositTransferred ? "已取消 · 定金转出" : ran ? "已跑单" : "已退款", tone: "void" });
  else {
    const payLabel = payment === "balance" ? "补尾款" : payment === "settled-split" ? "已补尾款" : payment === "settled-full" ? "已全款" : "待付款";
    const payTone: OrderTagTone = payment === "balance" ? "balance" : payment === "unpaid" ? "wait" : "settled";
    tags.push({ key: "pay", label: payLabel, tone: payTone });
    tags.push(facts.shippedOn ? { key: "ship", label: "已发货", tone: "shipped" } : { key: "ship", label: "未发货", tone: "ship" });
    if (aftersalesDue) tags.push({ key: "after", label: "售后待收", tone: "after" });
  }
  if (facts.hasSourcingNoSettle) tags.push({ key: "ph", label: "接待（PH）", tone: "ph" });

  const balance = due > paid ? due - paid : 0n;
  const balanceText = payment === "balance" && dueKnown ? formatAmount(balance, facts.currency) : null;
  const followup = payment === "balance" && dueKnown
    ? (asCents(facts.depositCredit) > 0n ? "已付及抵扣 " : "已付定金 ") + formatAmount(paid, facts.currency) + " · 待补尾款 " + formatAmount(balance, facts.currency)
    : null;
  return { tags, voided, payment, unshipped: !voided && !facts.shippedOn, aftersalesDue: aftersalesDue && !voided, followup, balanceText };
}

export type StatusFilter = "all" | "balance" | "unshipped" | "aftersales" | "settled-split" | "settled-full";
export const statusFilters: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "balance", label: "补尾款" },
  { id: "unshipped", label: "未发货" },
  { id: "aftersales", label: "售后待收" },
  { id: "settled-split", label: "已补尾款" },
  { id: "settled-full", label: "已全款" }
];

export function matchesStatusFilter(view: OrderStatusView, filter: StatusFilter) {
  if (filter === "all") return true;
  if (filter === "balance") return view.payment === "balance";
  if (filter === "unshipped") return view.unshipped;
  if (filter === "aftersales") return view.aftersalesDue;
  if (filter === "settled-split") return view.payment === "settled-split";
  return view.payment === "settled-full";
}

export function apiOrderFacts(order: Order): OrderStatusFacts {
  return {
    cancelled: order.cancelled,
    depositTransferred: order.depositTransferCancelled,
    depositCredit: order.depositCredit,
    status: order.status,
    customerDue: order.customerDue,
    basePaid: order.basePaid,
    basePaymentCount: order.basePaymentCount,
    hasSplitPayment: order.hasSplitPayment,
    hasFullPayment: order.hasFullPayment,
    shippedOn: order.shippedOn,
    chargeDue: order.chargeDue,
    chargePaid: order.chargePaid,
    hasSourcingNoSettle: order.hasSourcingNoSettle,
    currency: order.customerCurrency
  };
}

export function orderRecordFacts(record: OrderRecord): OrderStatusFacts {
  const d = record.details;
  const activePayments = (record.payments ?? []).filter(p => !p.voided_at && p.verify_status !== "rejected");
  const basePayments = activePayments.filter(p => !p.after_sale_charge_id);
  const credit = asCents(record.depositCredit);
  const basePaidCents = basePayments.reduce((sum, p) => sum + asCents(p.credit_amount || p.amount), credit);
  const hasSplitPayment = credit > 0n || basePayments.some(p => p.purpose === "deposit" || p.purpose === "balance") || basePayments.length > 1;
  const hasFullPayment = basePayments.length === 1 && basePayments[0]?.purpose === "full" && !hasSplitPayment;
  const chargeDueCents = (record.charges ?? []).filter(c => !c.voided_at).reduce((sum, c) => sum + asCents(c.customer_amount), 0n);
  const chargePaidCents = activePayments.filter(p => Boolean(p.after_sale_charge_id)).reduce((sum, p) => sum + asCents(p.credit_amount || p.amount), 0n);
  const hasSourcingNoSettle = Boolean(record.items?.some(i => i.sourcing_no_settle));
  return {
    cancelled: record.order.cancelled,
    depositTransferred: record.depositTransfers?.some(transfer => transfer.sourceId === record.order.id && !transfer.revokedAt),
    depositCredit: record.depositCredit,
    status: record.order.status,
    customerDue: d?.baseCustomerDue ?? d?.customerDue ?? null,
    basePaid: money(basePaidCents),
    basePaymentCount: basePayments.length,
    hasSplitPayment,
    hasFullPayment,
    shippedOn: d?.shippedOn ?? null,
    chargeDue: money(chargeDueCents),
    chargePaid: money(chargePaidCents),
    hasSourcingNoSettle,
    currency: d?.customerCurrency
  };
}

export function factsFromCrm(order: {
  cancelled: boolean;
  refunded?: boolean;
  sourcingNoSettle?: boolean;
  channel: "live" | "private";
  materialCents: number;
  feeCents: number;
  customerCurrency?: string;
  customerDueMinor?: number;
  shippedOn?: string | null;
  receipts?: { purpose: string; amountMinor: number; creditMinor?: number; voidedAt?: string; verifyStatus?: string; afterSaleChargeId?: string }[];
  replacesId?: string;
  replacedById?: string;
  transferMinor?: number;
  depositTransferInMinor?: number;
  depositTransferOutId?: string;
}): OrderStatusFacts {
  const due = order.customerDueMinor ?? order.materialCents + (order.channel === "private" ? 0 : order.feeCents);
  const activeReceipts = (order.receipts ?? []).filter(row => !row.voidedAt && row.verifyStatus !== "rejected" && !row.afterSaleChargeId);
  const received = activeReceipts.reduce((sum, row) => sum + (row.creditMinor ?? row.amountMinor), 0);
  const carried = (order.replacesId ? order.transferMinor ?? 0 : 0) + (order.depositTransferInMinor ?? 0);
  const paid = order.cancelled ? 0 : received + carried;
  const split = activeReceipts.some(row => row.purpose === "deposit" || row.purpose === "balance") || carried > 0 || activeReceipts.length > 1;
  return {
    cancelled: order.cancelled,
    status: order.refunded ? "refunded" : undefined,
    depositTransferred: Boolean(order.depositTransferOutId || order.replacedById),
    depositCredit: minorToYuan(carried),
    customerDue: minorToYuan(due),
    basePaid: minorToYuan(Math.max(0, paid)),
    basePaymentCount: activeReceipts.length,
    hasSplitPayment: split,
    hasFullPayment: activeReceipts.length === 1 && activeReceipts[0]?.purpose === "full" && !split,
    shippedOn: order.shippedOn ?? null,
    hasSourcingNoSettle: Boolean(order.sourcingNoSettle),
    currency: order.customerCurrency || "CNY"
  };
}
