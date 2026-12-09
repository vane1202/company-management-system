import { useCallback, useRef, useSyncExternalStore } from "react";
import { shiftDate, type InvalidReason } from "./assessmentFoundation";
import { removeDemoBatchFreight, upsertDemoBatchFreight } from "../OrderCostForms";
import { consumeDemoGift, restoreDemoGift } from "./giftInventoryStore";
import { clearShippingProofs, readShippingEntry, rememberShippingProofs } from "./shippingProofStore";
import type { OrderPerformanceAdjustment } from "../api";

export const PREPAY_CONSUMED_BLOCK_MESSAGE = "该收款溢缴预存已被后续订单抵扣，请先处理抵扣单";

export const invalidReasons = {
  no_chinese: "语言不通（未能取得正常沟通）",
  misclick: "误点咨询/不感兴趣",
  obscene: "色粉",
  custom: "其他（需主管复核）"
} as const satisfies Record<InvalidReason, string>;

export type SpendTier = "" | "A" | "B" | "C";
export type CustomerStatus = "valid" | "dealt" | "invalid";
export type ReviewStatus = "pending" | "approved" | "rejected" | "restored";
export type CrmActor = { role: "cs" | "cs_supervisor"; employeeId: string; employeeName: string; teamIds: string[] };

export type CrmCustomer = {
  id: string;
  customerRef: string;
  name: string;
  teamId: string;
  teamName: string;
  employeeId: string;
  employeeName: string;
  accountId: string;
  source: string;
  adAccountId: string;
  createdOn: string;
  need: string;
  spendTier: SpendTier;
  channel?: "ms" | "ws";
  contact?: NewLead["contact"];
  repliedOn?: string | null;
  qualifiedOn?: string | null;
  lossReason?: string;
  nextFollowup?: string | null;
  note?: string;
  sample: boolean;
};

export const SAMPLE_PROOF_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220" viewBox="0 0 320 220">' +
      '<rect width="320" height="220" rx="16" fill="#F0FDFA" stroke="#99F6E4" stroke-width="2"/>' +
      '<text x="24" y="42" font-family="sans-serif" font-size="16" font-weight="700" fill="#0F766E">翠管家 · 演示凭证</text>' +
      '<line x1="24" y1="58" x2="296" y2="58" stroke="#CCFBF1" stroke-width="1.5"/>' +
      '<text x="24" y="90" font-family="sans-serif" font-size="13" fill="#334155">料号 R-042 · 演练样本开单 / 收款留底</text>' +
      '<text x="24" y="122" font-family="sans-serif" font-size="20" font-weight="700" fill="#0F172A">¥1,650.00</text>' +
      '<rect x="24" y="148" width="124" height="30" rx="15" fill="#CCFBF1"/>' +
      '<text x="42" y="168" font-family="sans-serif" font-size="12" font-weight="600" fill="#0F766E">演示留底图片</text>' +
    "</svg>"
  );

export type CrmOrderItem = {
  id?: string;
  kind: string;
  label?: string;
  materialRef: string;
  priceCny: string;
  buyingFeeCny: string;
};

export type CrmOrder = {
  id: string;
  customerId: string;
  employeeId: string;
  employeeName: string;
  businessDate: string;
  performanceTeamId?: string;
  performanceTeamName?: string;
  performanceTeamIsActive?: boolean;
  channel: "live" | "private";
  personaName?: string;
  note?: string;
  materialCents: number;
  feeCents: number;
  cancelled: boolean;
  refunded?: boolean;
  cancelReason?: string;
  cancelledOn?: string;
  cancelledBy?: string;
  sourcingNoSettle?: boolean;
  customerCurrency?: 'CNY'|'TWD'|'USD'|'SGD'|'HKD';
  customerDueMinor?: number;
  materialRef?: string;
  materialCostCny?: string;
  cardPhotos?: string[];
  legacy?: boolean;
  shippedOn?: string | null;
  shipmentBatchId?: string | null;
  shippingProofs?: { id: string; name: string; url: string }[];
  items?: CrmOrderItem[];
  receipts?: CrmReceipt[];
  replacesId?: string;
  replacedById?: string;
  transferMinor?: number;
  transferReason?: string;
  transferredOn?: string;
  transferredBy?: string;
  depositTransferInMinor?: number;
  depositTransferOutId?: string;
  addOnToOrderId?: string;
};

export type CrmDepositTransfer = {
  id: string;
  requestKey: string;
  sourceId: string;
  targetId: string;
  receiptIds: string[];
  targetReceiptSnapshot: string[];
  amountMinor: number;
  currency: NonNullable<CrmOrder["customerCurrency"]>;
  sourceBookingMinor: number;
  sourceEmployeeId: string;
  sourceChannel: CrmOrder["channel"];
  reason: string;
  createdOn: string;
  createdAt: string;
  createdBy: string;
  revokedOn?: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
};

export type CrmReceipt = {
  id: string;
  date: string;
  amountMinor: number;
  creditMinor?: number;
  purpose: 'deposit' | 'balance' | 'full';
  channel: string;
  reference: string;
  reportedBy: string;
  proofUrl?: string;
  afterSaleChargeId?: string;
  isPrepayDeduction?: boolean;
  prepayOverpayMinor?: number;
  verifyStatus?: 'pending' | 'confirmed' | 'rejected';
  verifyReason?: string;
  verifiedCny?: number;
  feeCny?: number;
  verifiedOn?: string;
  voidedAt?: string;
  voidReason?: string;
};

export type CrmOrderDraft = {
  personaName?: string;
  note?: string;
  businessDate: string;
  performanceTeamId?: string;
  performanceTeamName?: string;
  performanceTeamIsActive?: boolean;
  channel: 'live' | 'private';
  materialCny: string;
  feeCny: string;
  customerCurrency?: 'CNY' | 'TWD' | 'USD' | 'SGD' | 'HKD';
  customerDue?: string;
  materialRef?: string;
  materialCostCny?: string;
  cardPhoto?: string;
  items?: CrmOrder['items'];
};

export type CrmShipmentBatch = {
  id: string;
  customerId: string;
  shipDate: string;
  primaryOrderId: string;
  freightMinor: number;
  freightExpenseId?: string;
  orderIds: string[];
  proofs: { id: string; name: string; url: string }[];
  createdBy: string;
  createdAt: string;
};

export type CrmPrepayEntry = {
  id: string;
  customerId: string;
  orderId?: string;
  paymentId?: string;
  direction: "credit" | "debit";
  amountMinor: number;
  note: string;
  status: "active" | "reversed";
  createdBy: string;
  createdAt: string;
};

export type CrmOrderCharge = {
  id: string;
  orderId: string;
  businessDate: string;
  label: string;
  amountMinor: number;
  customerAmountMinor: number;
  itemId?: string;
  itemLabel?: string;
  note: string;
  createdBy: string;
  voidedAt?: string;
  voidReason?: string;
};

export type CrmOrderGift = {
  id: string;
  orderId: string;
  giftId: string;
  giftName: string;
  qty: number;
  unitCostMinor: number;
  totalCostMinor: number;
  businessDate: string;
  createdBy: string;
  createdAt: string;
  voidedAt?: string;
  voidReason?: string;
};

const DEFAULT_FX_TO_CNY: Record<string, number> = {
  CNY: 1,
  USD: 7.24,
  TWD: 0.2235,
  SGD: 5.38,
  HKD: 0.93
};

export function orderFunds(order: CrmOrder, charges?: CrmOrderCharge[]) {
  const baseDue = order.customerDueMinor ?? order.materialCents + (order.channel === 'private' ? 0 : order.feeCents);
  const chargeDue = (charges ?? [])
    .filter(c => c.orderId === order.id && !c.voidedAt)
    .reduce((sum, c) => sum + c.customerAmountMinor, 0);
  const due = baseDue + chargeDue;
  const received = (order.receipts ?? []).reduce(
    (sum, row) => sum + (row.voidedAt || row.verifyStatus === 'rejected' ? 0 : (row.creditMinor ?? row.amountMinor)),
    0
  );
  const carried = (order.replacesId ? order.transferMinor ?? 0 : 0) + (order.depositTransferInMinor ?? 0);
  const allocated = order.cancelled ? 0 : received + carried;
  return {
    currency: order.customerCurrency ?? 'CNY',
    baseDue,
    chargeDue,
    due,
    received,
    carried,
    allocated,
    balance: order.cancelled ? 0 : due - allocated
  };
}

export function effectiveOrderCents(order: CrmOrder) {
  return order.cancelled ? 0 : order.materialCents + (order.channel === 'private' ? 0 : order.feeCents);
}

export function customerPrepayBalanceMinor(state: CrmState, customerId: string): number {
  const net = (state.prepayLedger ?? [])
    .filter(row => row.customerId === customerId && row.status === "active")
    .reduce((sum, row) => sum + (row.direction === "credit" ? row.amountMinor : -row.amountMinor), 0);
  return net > 0 ? net : 0;
}

export function resolveOrderShippedOn(order: CrmOrder): string | null {
  if (order.shippedOn !== undefined) return order.shippedOn || null;
  if (typeof window !== "undefined") {
    return readShippingEntry(order.id)?.shippedOn ?? null;
  }
  return null;
}

export type CrmReview = {
  id: string;
  customerId: string;
  teamId: string;
  reason: InvalidReason;
  note: string;
  status: ReviewStatus;
  requestedAt: string;
  requestedBy: string;
  reviewer?: string;
  reviewedAt?: string;
  reviewNote?: string;
};

export type CrmState = {
  customers: CrmCustomer[];
  orders: CrmOrder[];
  reviews: CrmReview[];
  shipmentBatches?: CrmShipmentBatch[];
  prepayLedger?: CrmPrepayEntry[];
  orderCharges?: CrmOrderCharge[];
  orderGifts?: CrmOrderGift[];
  depositTransfers?: CrmDepositTransfer[];
};

export type NewLead = {
  channel?: "ms" | "ws";
  name: string;
  accountId: string;
  employeeId: string;
  employeeName: string;
  teamId: string;
  teamName: string;
  source: string;
  adAccountId: string;
  createdOn: string;
  need: string;
  contact: "" | "replied" | "read_no_reply" | "unread" | "invalid";
  invalidReason: "" | InvalidReason;
  invalidNote: string;
  repliedOn?: string | null;
  qualifiedOn?: string | null;
  nextFollowup?: string | null;
  lossReason?: string;
  note?: string;
};
export type DirectorySample = { teamId: string; teamName: string; personId: string; personName: string; accountId: string };

const storageKey = "cms-demo-customer-crm-v1";
const money = /^(\d{1,9})(?:\.(\d{1,2}))?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function yuanToCents(value: string): number | null {
  const match = money.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}
export function centsToYuan(value: number): string {
  return (value < 0 ? "-" : "") + Math.trunc(Math.abs(value) / 100) + "." + String(Math.abs(value) % 100).padStart(2, "0");
}

function reviewsOf(state: CrmState, customerId: string): CrmReview[] {
  return state.reviews.filter(review => review.customerId === customerId).sort((a, b) => a.requestedAt.localeCompare(b.requestedAt) || a.id.localeCompare(b.id));
}
export function latestCustomerReview(state: CrmState, customerId: string): CrmReview | undefined {
  return reviewsOf(state, customerId).at(-1);
}
export function customerStatus(state: CrmState, customer: CrmCustomer): CustomerStatus {
  const latest = reviewsOf(state, customer.id).at(-1);
  if (latest?.status === "approved") return "invalid";
  if (state.orders.some(order => order.customerId === customer.id && !order.cancelled)) return "dealt";
  return "valid";
}
export function validOrderCount(state: CrmState, customerId: string): number {
  return state.orders.filter(order => order.customerId === customerId && !order.cancelled).length;
}
export function customerTags(state: CrmState, customer: CrmCustomer): string[] {
  const status = customerStatus(state, customer);
  const tags = [status === "dealt" ? "已成交" : status === "invalid" ? "无效" : "有效"];
  if (customer.spendTier) tags.push(customer.spendTier + "档");
  if (validOrderCount(state, customer.id) > 2) tags.push("复购");
  const latest = reviewsOf(state, customer.id).at(-1);
  if (latest?.status === "pending") tags.push("待复核");
  if (latest && (latest.status === "rejected" || latest.status === "restored") && status === "valid") tags.push("尝试沟通");
  return tags;
}
export function officialInvalidCustomers(state: CrmState): CrmCustomer[] {
  return state.customers.filter(customer => customerStatus(state, customer) === "invalid");
}

export type PersonalPerformance = { liveCents: number; privateCents: number; totalCents: number; liveCount: number; privateCount: number };
export function personalPerformance(state: CrmState, employeeId: string): PersonalPerformance {
  const rows = state.orders.filter(order => order.employeeId === employeeId && !order.cancelled);
  const live = rows.filter(order => order.channel === "live");
  const privateRows = rows.filter(order => order.channel === "private");
  const liveCents = live.reduce((sum, order) => sum + order.materialCents + order.feeCents, 0);
  const privateCents = privateRows.reduce((sum, order) => sum + order.materialCents, 0);
  return { liveCents, privateCents, totalCents: liveCents + privateCents, liveCount: live.length, privateCount: privateRows.length };
}

function assertTeam(actor: CrmActor, teamId: string) {
  if (!actor.teamIds.includes(teamId)) throw Error("只能处理本组客资");
}
function assertOwnCustomer(actor: CrmActor, customer: CrmCustomer) {
  assertTeam(actor, customer.teamId);
  if (actor.role === "cs" && actor.employeeId !== customer.employeeId) throw Error("只能登记本人负责的客户");
}
function nextId(state: CrmState, prefix: string): string {
  const used = new Set([
    ...state.customers,
    ...state.orders,
    ...state.reviews,
    ...(state.shipmentBatches ?? []),
    ...(state.prepayLedger ?? []),
    ...(state.orderCharges ?? []),
    ...(state.orderGifts ?? [])
  ].map(item => item.id));
  let number = used.size + 1;
  while (used.has(prefix + number)) number += 1;
  return prefix + number;
}

export type DemoOrderRefPrefix = "ZBJ" | "ST" | "ORD";

export function resolveDemoOrderRefPrefix(channel: unknown): DemoOrderRefPrefix {
  const normalized = typeof channel === "string" ? channel.trim().toLowerCase() : "";
  if (normalized === "live") return "ZBJ";
  if (normalized === "private") return "ST";
  return "ORD";
}

export function nextDemoOrderRef(
  state: Pick<CrmState, "orders">,
  channel: unknown,
  businessDate: string | undefined,
  today: string
): string {
  const prefix = resolveDemoOrderRefPrefix(channel);
  const dateIso = businessDate && datePattern.test(businessDate) ? businessDate : today;
  const yyyymmdd = dateIso.replaceAll("-", "");
  const head = `${prefix}-${yyyymmdd}-`;
  let maxSeq = 0;
  const used = new Set<string>();
  for (const existing of state.orders) {
    used.add(existing.id);
    if (!existing.id.startsWith(head)) continue;
    const suffix = existing.id.slice(head.length);
    if (!/^\d{1,9}$/.test(suffix)) continue;
    const num = Number.parseInt(suffix, 10);
    if (Number.isSafeInteger(num) && num > maxSeq) maxSeq = num;
  }
  let nextSeq = maxSeq + 1;
  let candidate = `${head}${String(nextSeq).padStart(3, "0")}`;
  while (used.has(candidate)) {
    nextSeq += 1;
    candidate = `${head}${String(nextSeq).padStart(3, "0")}`;
  }
  return candidate;
}

function buildSamples(today: string, owner: DirectorySample, prefix: string): CrmState {
  const base = { channel: "ms" as const, teamId: owner.teamId, teamName: owner.teamName, employeeId: owner.personId, employeeName: owner.personName, accountId: owner.accountId, adAccountId: "", sample: true, spendTier: "" as SpendTier, source: "演练样本" };
  const customers: CrmCustomer[] = [
    { ...base, id: prefix + "valid", customerRef: prefix.toUpperCase() + "001", name: "演练客户·未成交", contact: "replied", createdOn: today, need: "想看手镯，尚未报价" },
    { ...base, id: prefix + "dealt", customerRef: prefix.toUpperCase() + "002", name: "演练客户·已成交", createdOn: shiftDate(today, -2), need: "白冰手镯", spendTier: "B" },
    { ...base, id: prefix + "repeat", customerRef: prefix.toUpperCase() + "003", name: "演练客户·复购", createdOn: shiftDate(today, -6), need: "多次购买原石与成品", spendTier: "A" },
    { ...base, id: prefix + "pending", customerRef: prefix.toUpperCase() + "004", name: "演练客户·待复核", createdOn: today, need: "对方表示按错咨询" },
    { ...base, id: prefix + "invalid", customerRef: prefix.toUpperCase() + "005", name: "演练客户·已无效", createdOn: shiftDate(today, -1), need: "不会中文" },
    { ...base, id: prefix + "private", customerRef: prefix.toUpperCase() + "006", name: "演练客户·私推", createdOn: shiftDate(today, -1), need: "私聊成交一件挂件", spendTier: "C" }
  ];
  const order = (id: string, customerId: string, day: number, channel: "live" | "private", material: number, fee: number): CrmOrder => ({ id, customerId, employeeId: owner.personId, employeeName: owner.personName, businessDate: shiftDate(today, day), channel, materialCents: material, feeCents: fee, cancelled: false });
  const orders: CrmOrder[] = [
    order(prefix + "o1", prefix + "dealt", -2, "live", 98000, 9800),
    {
      ...order(prefix + "o2", prefix + "repeat", -6, "live", 120000, 12000),
      materialRef: "F-1126",
      materialCostCny: "680.00",
      cardPhotos: [SAMPLE_PROOF_SVG],
      items: [
        { id: prefix + "o2-i1", kind: "finished", label: "冰晴挂件成品", materialRef: "F-1126", priceCny: "1200.00", buyingFeeCny: "120.00" }
      ],
      receipts: [{
        id: prefix + "o2-r1",
        date: shiftDate(today, -6),
        amountMinor: 100000,
        purpose: "deposit",
        channel: "人民币直收",
        reference: prefix + "TRANSFER-SAMPLE",
        reportedBy: owner.personName,
        proofUrl: SAMPLE_PROOF_SVG.replace(encodeURIComponent("¥1,650.00"), encodeURIComponent("¥1,000.00")),
        verifyStatus: "confirmed",
        verifiedCny: 100000,
        verifiedOn: shiftDate(today, -6),
      }],
    },
    order(prefix + "o3", prefix + "repeat", -4, "live", 80000, 8000),
    {
      ...order(prefix + "o4", prefix + "repeat", -1, "live", 150000, 15000),
      materialRef: "R-042",
      materialCostCny: "500.00",
      cardPhotos: [SAMPLE_PROOF_SVG],
      items: [
        { id: prefix + "o4-i1", kind: "material", label: "翡翠原石", materialRef: "R-042", priceCny: "900.00", buyingFeeCny: "90.00" },
        { id: prefix + "o4-i2", kind: "finished", label: "18K冰种戒面成品", materialRef: "F-042B", priceCny: "600.00", buyingFeeCny: "60.00" }
      ],
      receipts: [
        {
          id: prefix + "o4-r1",
          date: shiftDate(today, -1),
          amountMinor: 97000,
          purpose: "deposit",
          channel: "人民币直收",
          reference: "PAY-1201-01",
          reportedBy: owner.personName,
          proofUrl: SAMPLE_PROOF_SVG,
          verifyStatus: "confirmed",
          verifiedOn: shiftDate(today, -1),
        },
        {
          id: prefix + "o4-r2",
          date: today,
          amountMinor: 68000,
          purpose: "balance",
          channel: "人民币直收",
          reference: "PAY-1202-02",
          reportedBy: owner.personName,
          proofUrl: SAMPLE_PROOF_SVG,
          verifyStatus: "rejected",
          verifyReason: "流水未查到",
        },
      ],
    },
    order(prefix + "o5", prefix + "invalid", -1, "live", 50000, 5000),
    order(prefix + "o6", prefix + "private", -1, "private", 60000, 0),
    { ...order(prefix + "o7", prefix + "repeat", -3, "live", 99900, 9990), cancelled: true, cancelReason: "客户临时改购其他货品", cancelledOn: shiftDate(today, -2), cancelledBy: owner.personName },
    {
      ...order(prefix + "o-hist-t3", prefix + "repeat", -8, "live", 160000, 16000),
      performanceTeamId: "demo-team-c",
      performanceTeamName: "客服三组",
      performanceTeamIsActive: false,
      materialRef: "R-T3-08",
      materialCostCny: "900.00",
      note: "客服三组历史成交单（小组停用后历史记录与更正仍保留原归属）",
      cardPhotos: [SAMPLE_PROOF_SVG],
      items: [
        { id: prefix + "o-hist-t3-i1", kind: "material", label: "莫西沙原石（三组历史单）", materialRef: "R-T3-08", priceCny: "1600.00", buyingFeeCny: "160.00" }
      ],
    }
  ];
  const reviews: CrmReview[] = [
    { id: prefix + "r1", customerId: prefix + "pending", teamId: owner.teamId, reason: "custom", note: "对方反复发送无关广告链接", status: "pending", requestedAt: today + "T02:00:00.000Z", requestedBy: owner.personName },
    { id: prefix + "r2", customerId: prefix + "invalid", teamId: owner.teamId, reason: "no_chinese", note: "沟通语言不匹配，尝试通过翻译工具确认需求后，双方仍未能取得有效沟通，已由主管复核归入无效粉库。", status: "approved", requestedAt: shiftDate(today, -1) + "T02:00:00.000Z", requestedBy: owner.personName, reviewer: "演示客服主管", reviewedAt: shiftDate(today, -1) + "T06:00:00.000Z", reviewNote: "确认后供运营参考" }
  ];
  return { customers, orders, reviews, shipmentBatches: [], prepayLedger: [], orderCharges: [], orderGifts: [] };
}

export function createSeed(today: string): CrmState {
  return buildSamples(today, { teamId: "demo-team-a", teamName: "演示一组", personId: "demo-cs-a", personName: "演示客服甲", accountId: "demo-account-a" }, "sample-");
}
export function ensureTeamSamples(state: CrmState, today: string, directory: DirectorySample): CrmState {
  if (state.customers.some(customer => customer.teamId === directory.teamId)) return state;
  const extra = buildSamples(today, directory, "roster-");
  return {
    ...state,
    customers: [...state.customers, ...extra.customers],
    orders: [...state.orders, ...extra.orders],
    reviews: [...state.reviews, ...extra.reviews]
  };
}

export function reduceCrm(state: CrmState, action: CrmAction, today: string): CrmState {
  if (action.type === "registerLeads") return registerLeads(state, action.leads, today);
  if (action.type === "requestInvalid") return requestInvalid(state, action, today);
  if (action.type === "reviewInvalid") return reviewInvalid(state, action, today);
  if (action.type === "setTier") return setTier(state, action);
  if (action.type === "updateFollowup") return updateFollowup(state, action);
  if (action.type === "recordReceipt") return recordReceipt(state, action, today);
  if (action.type === "deductPrepay") return deductPrepay(state, action, today);
  if (action.type === "verifyReceipt") return verifyReceipt(state, action);
  if (action.type === "resubmitReceipt") return resubmitReceipt(state, action, today);
  if (action.type === "voidReceipt") return voidReceipt(state, action, today);
  if (action.type === "transferOrder") return transferOrder(state, action, today);
  if (action.type === "revokeDepositTransfer") return revokeDepositTransfer(state, action, today);
  if (action.type === "toggleSourcingNoSettle") {
    return { ...state, orders: state.orders.map(order => order.id === action.orderId ? { ...order, sourcingNoSettle: !order.sourcingNoSettle } : order) };
  }
  if (action.type === "cancelOrder") return cancelDemoOrder(state, action, today);
  if (action.type === "undoCancelOrder") return undoCancelDemoOrder(state, action);
  if (action.type === "addCardPhoto") return addDemoCardPhoto(state, action);
  if (action.type === "mergeShip") return mergeShipOrders(state, action, today);
  if (action.type === "unshipOrder") return unshipDemoOrder(state, action);
  if (action.type === "addOrderCharge") return addDemoOrderCharge(state, action, today);
  if (action.type === "voidOrderCharge") return voidDemoOrderCharge(state, action, today);
  if (action.type === "addOrderGift") return addDemoOrderGift(state, action, today);
  if (action.type === "voidOrderGift") return voidDemoOrderGift(state, action, today);
  if (action.type === "editOrder") return editDemoOrder(state, action);
  return addOrder(state, action, today);
}

function editDemoOrder(state: CrmState, action: Extract<CrmAction, { type: "editOrder" }>): CrmState {
  const existing = state.orders.find(row => row.id === action.orderId);
  if (!existing) throw Error("找不到该订单");
  if (existing.cancelled || existing.shippedOn) throw Error("已跑单或已发货订单不可更正");
  const material = Math.round(Number(action.priceCny) * 100);
  const fee = Math.round(Number(action.buyingFeeCny) * 100);
  if (!Number.isFinite(material) || material <= 0 || !Number.isFinite(fee) || fee < 0) {
    throw Error("请填写有效的开单价和代购费");
  }
  const items = existing.items?.length
    ? existing.items.map((item, idx) => idx === 0 ? { ...item, priceCny: (material / 100).toFixed(2), buyingFeeCny: (fee / 100).toFixed(2) } : item)
    : [{ id: existing.id + "-item-0", kind: "material", label: "翡翠原石", materialRef: existing.materialRef || "", priceCny: (material / 100).toFixed(2), buyingFeeCny: (fee / 100).toFixed(2) }];
  const totalMat = items.reduce((sum, item) => sum + Math.round(Number(item.priceCny) * 100), 0);
  const totalFee = items.reduce((sum, item) => sum + Math.round(Number(item.buyingFeeCny) * 100), 0);
  return {
    ...state,
    orders: state.orders.map(row => row.id === action.orderId ? {
      ...row,
      performanceTeamId: action.performanceTeamId,
      performanceTeamName: action.performanceTeamName,
      performanceTeamIsActive: action.performanceTeamIsActive,
      note: action.note.trim(),
      materialCents: totalMat,
      feeCents: row.channel === "private" ? 0 : totalFee,
      items,
    } : row),
  };
}

export type CrmAction =
  | { type: "registerLeads"; leads: NewLead[] }
  | { type: "requestInvalid"; actor: CrmActor; customerId: string; reason: InvalidReason; note: string }
  | { type: "reviewInvalid"; actor: CrmActor; reviewId: string; decision: "approve" | "reject" | "restore"; note: string }
  | { type: "setTier"; actor: CrmActor; customerId: string; tier: SpendTier }
  | { type: "updateFollowup"; actor: CrmActor; customerId: string; contact: NewLead["contact"]; repliedOn: string | null; qualifiedOn: string | null; need: string; lossReason: string; nextFollowup: string | null; note: string }
  | ({ type: "addOrder"; actor: CrmActor; customerId: string } & CrmOrderDraft)
  | { type: 'recordReceipt'; actor: CrmActor; orderId: string; date: string; amount: string; purpose: 'deposit' | 'balance' | 'full'; channel: string; reference: string; proofUrl: string; afterSaleChargeId?: string; overpayToPrepay?: boolean }
  | { type: 'deductPrepay'; actor: CrmActor; orderId: string; date?: string; afterSaleChargeId?: string }
  | { type: 'verifyReceipt'; orderId: string; receiptId: string; status: 'confirmed' | 'rejected'; verifiedCny?: number; feeCny?: number; verifiedOn?: string; reason?: string }
  | { type: 'resubmitReceipt'; actor: CrmActor; orderId: string; receiptId: string; date: string; amount: string; channel: string; reference: string; proofUrl?: string }
  | { type: 'voidReceipt'; actor: CrmActor; orderId: string; receiptId: string; reason: string }
  | { type: "transferOrder"; actor: CrmActor; orderId: string; reason: string; requestKey: string; businessOrderId?: string; target: { orderId: string } | { draft: CrmOrderDraft } }
  | { type: "revokeDepositTransfer"; actor: CrmActor; transferId: string; reason: string }
  | { type: 'toggleSourcingNoSettle'; actor: CrmActor; orderId: string }
  | { type: 'cancelOrder'; actor: CrmActor; orderId: string; reason: string }
  | { type: 'undoCancelOrder'; actor: CrmActor; orderId: string; reason: string }
  | { type: 'addCardPhoto'; actor: CrmActor; orderId: string; photoUrl: string }
  | { type: 'mergeShip'; actor: CrmActor; customerId: string; orderIds: string[]; shipDate: string; freightAmount: string; proofs: { id: string; name: string; url: string }[] }
  | { type: 'unshipOrder'; actor: CrmActor; orderId: string; reason?: string }
  | { type: 'addOrderCharge'; actor: CrmActor; orderId: string; label: string; businessDate: string; amount: string; itemId?: string; note?: string; syncPay?: boolean; usePrepay?: boolean; paidAmount?: string; channel?: string; proofUrl?: string; overpayToPrepay?: boolean }
  | { type: 'voidOrderCharge'; actor: CrmActor; orderId: string; chargeId: string; reason: string }
  | { type: 'addOrderGift'; actor: CrmActor; orderId: string; giftId: string; qty: number; businessDate?: string }
  | { type: 'voidOrderGift'; actor: CrmActor; orderId: string; giftRecordId: string; reason: string }
  | { type: 'editOrder'; actor: CrmActor; orderId: string; performanceTeamId?: string; performanceTeamName?: string; performanceTeamIsActive?: boolean; priceCny: string; buyingFeeCny: string; note: string; reason: string };

function registerLeads(state: CrmState, leads: NewLead[], today: string): CrmState {
  if (!leads.length || leads.length > 100) throw Error("一次最多登记 100 位客户");
  let next = state;
  leads.forEach(lead => {
    const name = lead.name.trim();
    if (!name || name.length > 128) throw Error("客户名不能为空");
    if (!datePattern.test(lead.createdOn) || lead.createdOn > today) throw Error("登记日期无效");
    if (!lead.employeeId || !lead.teamId || !lead.accountId) throw Error("请先选择客服和接待账号");
    const customer: CrmCustomer = {
      channel: lead.channel, contact: lead.contact,
      id: nextId(next, "cust-"), customerRef: "C" + lead.createdOn.replaceAll("-", "") + "-" + String(next.customers.length + 1).padStart(3, "0"),
      name, teamId: lead.teamId, teamName: lead.teamName, employeeId: lead.employeeId, employeeName: lead.employeeName,
      accountId: lead.accountId, source: lead.source.trim().slice(0, 128), adAccountId: normalizeAdAccountId(lead.adAccountId), createdOn: lead.createdOn, need: lead.need.trim().slice(0, 1000),
      repliedOn: lead.repliedOn, qualifiedOn: lead.qualifiedOn, nextFollowup: lead.nextFollowup,
      lossReason: lead.lossReason?.trim(), note: lead.note?.trim(),
      spendTier: "", sample: false
    };
    next = { ...next, customers: [...next.customers, customer] };
    if (lead.contact === "invalid") {
      if (!lead.invalidReason) throw Error("无效客资必须选择原因");
      if (lead.invalidReason === "custom" && !lead.invalidNote.trim()) throw Error("自定义无效原因需要填写");
      next = requestInvalid(next, { type: "requestInvalid", actor: { role: "cs", employeeId: lead.employeeId, employeeName: lead.employeeName, teamIds: [lead.teamId] }, customerId: customer.id, reason: lead.invalidReason, note: lead.invalidNote }, today);
    }
  });
  return next;
}

function requestInvalid(state: CrmState, action: Extract<CrmAction, { type: "requestInvalid" }>, today: string): CrmState {
  const customer = state.customers.find(item => item.id === action.customerId);
  if (!customer) throw Error("找不到该客户");
  assertOwnCustomer(action.actor, customer);
  if (!invalidReasons[action.reason]) throw Error("请选择无效原因");
  if (action.note.trim().length > 1000) throw Error("备注不能超过 1000 字");
  if (state.reviews.some(review => review.customerId === customer.id && review.status === "pending")) throw Error("该客户已有待复核申请");
  if (customerStatus(state, customer) === "invalid") throw Error("该客户已确认无效");
  if (action.reason === "custom" && !action.note.trim()) throw Error("选择“其他（需主管复核）”时须填写判定原因");
  const isPreset = action.reason === "no_chinese" || action.reason === "misclick" || action.reason === "obscene";
  const review: CrmReview = {
    id: nextId(state, "review-"),
    customerId: customer.id,
    teamId: customer.teamId,
    reason: action.reason,
    note: action.note.trim(),
    status: isPreset ? "approved" : "pending",
    requestedAt: today + "T08:00:00.000Z",
    requestedBy: action.actor.employeeName,
    ...(isPreset ? { reviewer: "预设规则自动确认", reviewedAt: today + "T08:00:00.000Z" } : {})
  };
  return { ...state, reviews: [...state.reviews, review] };
}

function reviewInvalid(state: CrmState, action: Extract<CrmAction, { type: "reviewInvalid" }>, today: string): CrmState {
  if (action.actor.role !== "cs_supervisor") throw Error("只有客服主管可以复核");
  const review = state.reviews.find(item => item.id === action.reviewId);
  if (!review) throw Error("找不到复核申请");
  assertTeam(action.actor, review.teamId);
  const note = action.note.trim();
  if (note.length > 1000) throw Error("处理原因不能超过 1000 字");
  if (action.decision !== "approve" && !note) throw Error("退回或恢复必须填写原因");
  if (action.decision === "restore" ? review.status !== "approved" : review.status !== "pending") throw Error("这条申请当前不能这样处理");
  const status: ReviewStatus = action.decision === "approve" ? "approved" : action.decision === "reject" ? "rejected" : "restored";
  return { ...state, reviews: state.reviews.map(item => item.id === review.id ? { ...item, status, reviewer: action.actor.employeeName, reviewedAt: today + "T09:00:00.000Z", reviewNote: note } : item) };
}

function setTier(state: CrmState, action: Extract<CrmAction, { type: "setTier" }>): CrmState {
  const customer = state.customers.find(item => item.id === action.customerId);
  if (!customer) throw Error("找不到该客户");
  assertOwnCustomer(action.actor, customer);
  if (!["", "A", "B", "C"].includes(action.tier)) throw Error("消费能力只能选 A、B、C 档");
  return { ...state, customers: state.customers.map(item => item.id === customer.id ? { ...item, spendTier: action.tier } : item) };
}

function updateFollowup(state: CrmState, action: Extract<CrmAction, { type: "updateFollowup" }>): CrmState {
  const customer = state.customers.find(item => item.id === action.customerId);
  if (!customer) throw Error("找不到该客户");
  assertOwnCustomer(action.actor, customer);
  return {
    ...state,
    customers: state.customers.map(item => item.id === customer.id ? {
      ...item,
      contact: action.contact,
      repliedOn: action.repliedOn,
      qualifiedOn: action.qualifiedOn,
      need: action.need.trim(),
      lossReason: action.lossReason.trim(),
      nextFollowup: action.nextFollowup,
      note: action.note.trim()
    } : item)
  };
}

function addOrder(state: CrmState, action: Extract<CrmAction, { type: "addOrder" }>, today: string): CrmState {
  const customer = state.customers.find(item => item.id === action.customerId);
  if (!customer) throw Error("找不到该客户");
  assertOwnCustomer(action.actor, customer);
  validPaymentDate(action.businessDate, today);
  const material = yuanToCents(action.materialCny);
  const fee = yuanToCents(action.channel === "private" ? "0" : action.feeCny);
  if (material === null || material <= 0 || fee === null) throw Error("请填写有效的人民币金额");
  if (action.channel === "private" && action.feeCny.trim() && yuanToCents(action.feeCny) !== 0) throw Error("私推不收代购费");
  if (action.channel !== "live" && action.channel !== "private") throw Error("成交渠道无效");
  const currency = action.customerCurrency ?? 'CNY';
  if (!['CNY', 'TWD', 'USD', 'SGD', 'HKD'].includes(currency)) throw Error('付款币种无效');
  const due = currency === 'CNY' ? material + fee : yuanToCents(action.customerDue ?? '');
  if (due === null || due <= 0) throw Error('请填写与客户约定的外币总应收');
  const orderId = nextDemoOrderRef(state, action.channel, action.businessDate, today);
  const items = action.items?.map((item, idx) => ({
    ...item,
    id: item.id || `${orderId}-i${idx + 1}`,
    label: item.label || (item.kind === "finished" ? "翡翠成品" : item.kind === "service" ? "工费 / 服务" : "翡翠原石")
  }));
  const order: CrmOrder = { id: orderId, customerId: customer.id, employeeId: customer.employeeId, employeeName: customer.employeeName, businessDate: action.businessDate, performanceTeamId: action.performanceTeamId, performanceTeamName: action.performanceTeamName, channel: action.channel, materialCents: material, feeCents: action.channel === "private" ? 0 : fee, cancelled: false, customerCurrency: currency, customerDueMinor: due, materialRef: action.materialRef?.trim().slice(0, 128), materialCostCny: action.materialCostCny?.trim() || undefined, cardPhotos: action.cardPhoto ? [action.cardPhoto] : [], items, receipts: [] };
  return { ...state, orders: [...state.orders, { ...order, personaName: action.personaName, note: action.note }] };
}

function pickPrimaryMergeOrder(orders: CrmOrder[]): CrmOrder {
  return [...orders].sort((a, b) => {
    const d = b.businessDate.localeCompare(a.businessDate);
    if (d !== 0) return d;
    return b.id.localeCompare(a.id);
  })[0];
}

function mergeShipOrders(state: CrmState, action: Extract<CrmAction, { type: "mergeShip" }>, today: string): CrmState {
  const customer = state.customers.find(c => c.id === action.customerId);
  if (!customer) throw Error("找不到该客户");
  assertOwnCustomer(action.actor, customer);
  validPaymentDate(action.shipDate, today);
  const uniqueIds = [...new Set(action.orderIds)];
  if (uniqueIds.length < 2) throw Error("合并发货至少需要勾选 2 笔未发货订单");
  if (!action.proofs.length || action.proofs.length > 3) throw Error("请上传 1 至 3 张快递记录截图");
  const freightMinor = yuanToCents(action.freightAmount || "0");
  if (freightMinor === null || freightMinor < 0) throw Error("请填写有效的公用运费金额");

  const targets = uniqueIds.map(id => {
    const ord = state.orders.find(o => o.id === id && o.customerId === customer.id);
    if (!ord) throw Error("所选订单不存在或不属于当前客户");
    if (ord.cancelled || ord.replacedById) throw Error("跑单或换料订单不能参与合并发货");
    if (resolveOrderShippedOn(ord)) throw Error(`订单 ${ord.id} 已发货，请重新选择`);
    return ord;
  });

  const latestDate = targets.reduce((max, o) => (o.businessDate > max ? o.businessDate : max), targets[0].businessDate);
  if (action.shipDate < latestDate) {
    throw Error(`实际发货日期不能早于所选订单最晚开单日期（${latestDate}）`);
  }

  const primary = pickPrimaryMergeOrder(targets);
  const batchId = nextId(state, "batch-");
  const freightExpenseId = freightMinor > 0 ? `${batchId}-freight` : undefined;
  const targetSet = new Set(targets.map(t => t.id));

  if (typeof window !== "undefined") {
    for (const ord of targets) {
      rememberShippingProofs(ord.id, action.shipDate, action.proofs);
    }
    if (freightMinor > 0 && freightExpenseId) {
      upsertDemoBatchFreight(primary.id, {
        id: freightExpenseId,
        businessDate: action.shipDate,
        amountCny: centsToYuan(freightMinor),
        label: `合并发货运费（共 ${targets.length} 单）`,
        note: `合并发货批次 ${batchId}；包含订单：${targets.map(t => t.id).join("、")}`
      });
    }
  }

  const batch: CrmShipmentBatch = {
    id: batchId,
    customerId: customer.id,
    shipDate: action.shipDate,
    primaryOrderId: primary.id,
    freightMinor,
    freightExpenseId,
    orderIds: targets.map(t => t.id),
    proofs: action.proofs,
    createdBy: action.actor.employeeName,
    createdAt: new Date().toISOString()
  };

  return {
    ...state,
    orders: state.orders.map(o =>
      targetSet.has(o.id)
        ? { ...o, shippedOn: action.shipDate, shipmentBatchId: batchId, shippingProofs: action.proofs }
        : o
    ),
    shipmentBatches: [...(state.shipmentBatches ?? []), batch]
  };
}

function unshipDemoOrder(state: CrmState, action: Extract<CrmAction, { type: "unshipOrder" }>): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const shippedOn = resolveOrderShippedOn(order);
  if (!shippedOn) throw Error("当前订单尚未发货，无需取消发货");
  const reason = (action.reason ?? "客户取消发货 / 退回未发货").trim();

  let batches = [...(state.shipmentBatches ?? [])];
  if (order.shipmentBatchId) {
    const idx = batches.findIndex(b => b.id === order.shipmentBatchId);
    if (idx >= 0) {
      const batch = batches[idx];
      const remainingIds = batch.orderIds.filter(id => id !== order.id);
      const remainingOrders = state.orders.filter(o => remainingIds.includes(o.id));
      if (remainingOrders.length === 0) {
        if (typeof window !== "undefined" && batch.freightExpenseId) {
          removeDemoBatchFreight(order.id, batch.freightExpenseId, reason);
        }
        batches[idx] = { ...batch, orderIds: [] };
      } else if (batch.primaryOrderId === order.id) {
        const nextPrimary = pickPrimaryMergeOrder(remainingOrders);
        if (typeof window !== "undefined" && batch.freightExpenseId && batch.freightMinor > 0) {
          removeDemoBatchFreight(order.id, batch.freightExpenseId);
          upsertDemoBatchFreight(nextPrimary.id, {
            id: batch.freightExpenseId,
            businessDate: batch.shipDate,
            amountCny: centsToYuan(batch.freightMinor),
            label: `合并发货运费（共 ${remainingOrders.length} 单）`,
            note: `合并发货批次 ${batch.id}；主单变更为 ${nextPrimary.id}`
          });
        }
        batches[idx] = { ...batch, primaryOrderId: nextPrimary.id, orderIds: remainingIds };
      } else {
        if (typeof window !== "undefined" && batch.freightExpenseId && batch.freightMinor > 0) {
          upsertDemoBatchFreight(batch.primaryOrderId, {
            id: batch.freightExpenseId,
            businessDate: batch.shipDate,
            amountCny: centsToYuan(batch.freightMinor),
            label: `合并发货运费（共 ${remainingOrders.length} 单）`,
            note: `合并发货批次 ${batch.id}；当前共 ${remainingOrders.length} 单`
          });
        }
        batches[idx] = { ...batch, orderIds: remainingIds };
      }
    }
  }

  if (typeof window !== "undefined") {
    clearShippingProofs(order.id);
    try {
      const whRaw = window.sessionStorage.getItem("cms-demo-warehouse-v1");
      if (whRaw) {
        const wh = JSON.parse(whRaw);
        if (wh && Array.isArray(wh.lines)) {
          wh.lines = wh.lines.filter((line: { orderId?: string; queueKind?: string; status?: string }) =>
            !(line.orderId === order.id && line.queueKind === "finished" && line.status === "priced")
          );
          window.sessionStorage.setItem("cms-demo-warehouse-v1", JSON.stringify(wh));
        }
      }
    } catch { /* ignore */ }
  }

  return {
    ...state,
    orders: state.orders.map(o =>
      o.id === order.id
        ? { ...o, shippedOn: null, shipmentBatchId: null, shippingProofs: [] }
        : o
    ),
    shipmentBatches: batches
  };
}

function addDemoOrderCharge(state: CrmState, action: Extract<CrmAction, { type: "addOrderCharge" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  validPaymentDate(action.businessDate, today);
  if (action.businessDate < order.businessDate) throw Error("收费日期不能早于成交日期");
  const label = action.label.trim();
  if (!label || label.length > 128) throw Error("请填写收费项目");
  const amtMinor = yuanToCents(action.amount);
  if (amtMinor === null || amtMinor <= 0) throw Error("约定金额必须大于 0");
  const matchedItem = action.itemId ? (order.items ?? []).find((it, idx) => (it.id || `${order.id}-i${idx + 1}`) === action.itemId) : undefined;
  const chargeId = nextId(state, "chg-");
  const newCharge: CrmOrderCharge = {
    id: chargeId,
    orderId: order.id,
    businessDate: action.businessDate,
    label,
    amountMinor: amtMinor,
    customerAmountMinor: amtMinor,
    itemId: action.itemId || undefined,
    itemLabel: matchedItem ? `${matchedItem.label || (matchedItem.kind === "finished" ? "成品" : "原石")}${matchedItem.materialRef ? ` · ${matchedItem.materialRef}` : ""}` : undefined,
    note: (action.note ?? "").trim().slice(0, 500),
    createdBy: action.actor.employeeName
  };
  let next: CrmState = {
    ...state,
    orderCharges: [...(state.orderCharges ?? []), newCharge]
  };
  if (action.syncPay) {
    if (action.usePrepay) {
      next = deductPrepay(next, {
        type: "deductPrepay",
        actor: action.actor,
        orderId: order.id,
        date: action.businessDate,
        afterSaleChargeId: chargeId
      }, today);
    } else {
      next = recordReceipt(next, {
        type: "recordReceipt",
        actor: action.actor,
        orderId: order.id,
        date: action.businessDate,
        amount: action.paidAmount ?? "",
        purpose: "balance",
        channel: action.channel ?? "",
        reference: "",
        proofUrl: action.proofUrl ?? "",
        afterSaleChargeId: chargeId,
        overpayToPrepay: action.overpayToPrepay
      }, today);
    }
  }
  return next;
}

function voidDemoOrderCharge(state: CrmState, action: Extract<CrmAction, { type: "voidOrderCharge" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const charge = (state.orderCharges ?? []).find(c => c.id === action.chargeId && c.orderId === order.id);
  if (!charge) throw Error("收费记录不存在");
  if (charge.voidedAt) return state;
  const reason = action.reason.trim();
  if (!reason) throw Error("请填写纠错原因");
  if ((order.receipts ?? []).some(r => !r.voidedAt && r.verifyStatus !== "rejected" && r.afterSaleChargeId === charge.id)) {
    throw Error("此售后业务已关联收款，请先处理关联收款再作废");
  }
  const funds = orderFunds(order, state.orderCharges);
  if (funds.allocated > funds.due - charge.customerAmountMinor) {
    throw Error("作废后应收小于客户已付，请先核对收款");
  }
  return {
    ...state,
    orderCharges: (state.orderCharges ?? []).map(c =>
      c.id === charge.id ? { ...c, voidedAt: today, voidReason: reason } : c
    )
  };
}

function addDemoOrderGift(state: CrmState, action: Extract<CrmAction, { type: "addOrderGift" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const businessDate = action.businessDate ?? today;
  validPaymentDate(businessDate, today);
  if (businessDate < order.businessDate) throw Error("赠品登记日期不能早于开单日期");
  const consumed = consumeDemoGift(action.giftId, action.qty);
  const unitCostMinor = yuanToCents(consumed.unitCost) ?? 0;
  const totalCostMinor = yuanToCents(consumed.totalCost) ?? 0;
  const row: CrmOrderGift = {
    id: nextId(state, "ogift-"),
    orderId: order.id,
    giftId: consumed.gift.id,
    giftName: consumed.gift.name,
    qty: action.qty,
    unitCostMinor,
    totalCostMinor,
    businessDate,
    createdBy: action.actor.employeeName,
    createdAt: new Date().toISOString()
  };
  return {
    ...state,
    orderGifts: [...(state.orderGifts ?? []), row]
  };
}

function voidDemoOrderGift(state: CrmState, action: Extract<CrmAction, { type: "voidOrderGift" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const row = (state.orderGifts ?? []).find(g => g.id === action.giftRecordId && g.orderId === order.id);
  if (!row) throw Error("赠品记录不存在");
  if (row.voidedAt) return state;
  const reason = action.reason.trim();
  if (!reason) throw Error("请填写作废原因");
  restoreDemoGift(row.giftId, row.qty);
  return {
    ...state,
    orderGifts: (state.orderGifts ?? []).map(g =>
      g.id === row.id ? { ...g, voidedAt: today, voidReason: reason } : g
    )
  };
}

function cancelDemoOrder(state: CrmState, action: Extract<CrmAction, { type: "cancelOrder" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const reason = action.reason.trim();
  if (!reason || reason.length > 500) throw Error("请填写跑单原因，最多 500 字");
  if (orderFunds(order).carried > 0 || (order.receipts ?? []).some(r => !r.voidedAt && r.verifyStatus !== "rejected")) {
    throw Error("已有生效或待核收款，请先处理后再登记跑单");
  }
  return {
    ...state,
    orders: state.orders.map(row => row.id === order.id ? {
      ...row,
      cancelled: true,
      cancelReason: reason,
      cancelledOn: today,
      cancelledBy: action.actor.employeeName,
    } : row),
  };
}
function undoCancelDemoOrder(state: CrmState, action: Extract<CrmAction, { type: "undoCancelOrder" }>): CrmState {
  const order = state.orders.find(row => row.id === action.orderId);
  const customer = state.customers.find(row => row.id === order?.customerId);
  if (!order || !customer) throw Error("找不到原订单或客户");
  assertOwnCustomer(action.actor, customer);
  if (!order.cancelled || order.replacedById || order.depositTransferOutId) throw Error("当前订单不可撤销跑单");
  const reason = action.reason.trim();
  if (!reason || reason.length > 500) throw Error("请填写撤销跑单原因，最多 500 字");
  return {
    ...state,
    orders: state.orders.map(row => row.id === order.id ? { ...row, cancelled: false, cancelReason: reason } : row),
  };
}
function addDemoCardPhoto(state: CrmState, action: Extract<CrmAction, { type: "addCardPhoto" }>): CrmState {
  const order = state.orders.find(row => row.id === action.orderId);
  const customer = state.customers.find(row => row.id === order?.customerId);
  if (!order || !customer) throw Error("找不到原订单或客户");
  assertOwnCustomer(action.actor, customer);
  if (!action.photoUrl) throw Error("请选择图片");
  return {
    ...state,
    orders: state.orders.map(row => row.id === order.id ? { ...row, cardPhotos: [...(row.cardPhotos ?? []), action.photoUrl] } : row),
  };
}
function ownedOrder(state: CrmState, actor: CrmActor, id: string) {
  const order = state.orders.find(row => row.id === id);
  const customer = state.customers.find(row => row.id === order?.customerId);
  if (!order || !customer) throw Error('找不到原订单或客户');
  assertOwnCustomer(actor, customer);
  if (order.cancelled || order.replacedById) throw Error('已取消或已换料的订单不能重复操作');
  return order;
}
function validPaymentDate(value: string, today: string) {
  if (!datePattern.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value || value > today) throw Error('日期无效');
}

function recordReceipt(state: CrmState, action: Extract<CrmAction, { type: 'recordReceipt' }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const funds = orderFunds(order, state.orderCharges);
  validPaymentDate(action.date, today);
  if (action.date < order.businessDate) throw Error('\u4ed8\u6b3e\u65e5\u671f\u4e0d\u80fd\u65e9\u4e8e\u5f00\u5355\u65e5\u671f');
  const amount = yuanToCents(action.amount);
  if (amount === null || amount <= 0) throw Error('\u4ed8\u6b3e\u91d1\u989d\u5fc5\u987b\u5927\u4e8e\u96f6');

  let targetRemaining = funds.balance;
  if (action.afterSaleChargeId) {
    const chg = (state.orderCharges ?? []).find(c => c.id === action.afterSaleChargeId && c.orderId === order.id && !c.voidedAt);
    if (!chg) throw Error('售后收费项不存在或已作废');
    const chgPaid = (order.receipts ?? [])
      .filter(r => !r.voidedAt && r.verifyStatus !== 'rejected' && r.afterSaleChargeId === chg.id)
      .reduce((s, r) => s + (r.creditMinor ?? r.amountMinor), 0);
    targetRemaining = Math.max(0, chg.customerAmountMinor - chgPaid);
    if (funds.balance < targetRemaining) targetRemaining = Math.max(0, funds.balance);
  }

  let appliedCredit = amount;
  let overpayCnyMinor = 0;
  if (amount > targetRemaining) {
    if (action.overpayToPrepay) {
      if (targetRemaining <= 0) throw Error('当前账单已结清，无可核销应收');
      appliedCredit = targetRemaining;
      const overpayOrderCur = amount - targetRemaining;
      const fx = DEFAULT_FX_TO_CNY[funds.currency] ?? 1;
      overpayCnyMinor = funds.currency === 'CNY' ? overpayOrderCur : Math.max(1, Math.round(overpayOrderCur * fx));
    } else {
      throw Error('\u4ed8\u6b3e\u91d1\u989d\u5fc5\u987b\u5927\u4e8e\u96f6\u4e14\u4e0d\u8d85\u8fc7\u5269\u4f59\u5e94\u6536');
    }
  }

  if (!['deposit', 'balance', 'full'].includes(action.purpose)) throw Error('\u8bf7\u9009\u62e9\u6536\u6b3e\u7c7b\u578b');
  if (!action.channel.trim()) throw Error('\u8bf7\u586b\u5199\u4ed8\u6b3e\u65b9\u5f0f');
  if (!action.proofUrl) throw Error('\u8bf7\u5148\u4e0a\u4f20\u5ba2\u6237\u4ed8\u6b3e\u51ed\u8bc1\u622a\u56fe');
  const reference = action.reference.trim().slice(0, 128);
  if (reference && state.orders.some(row => row.receipts?.some(p => !p.voidedAt && p.verifyStatus !== 'rejected' && p.channel === action.channel.trim() && p.reference === reference))) {
    throw Error('\u8be5\u4ed8\u6b3e\u51ed\u8bc1\u5df2\u62a5\u9001\uff0c\u8bf7\u52ff\u91cd\u590d\u767b\u8bb0');
  }

  const receiptId = order.id + '-receipt-' + ((order.receipts?.length ?? 0) + 1) + (overpayCnyMinor > 0 ? '-' + ((state.prepayLedger?.length ?? 0) + 1) : '');
  const receipt: CrmReceipt = {
    id: receiptId,
    date: action.date,
    amountMinor: amount,
    ...(appliedCredit !== amount ? { creditMinor: appliedCredit } : {}),
    ...(overpayCnyMinor > 0 ? { prepayOverpayMinor: overpayCnyMinor } : {}),
    ...(action.afterSaleChargeId ? { afterSaleChargeId: action.afterSaleChargeId } : {}),
    purpose: action.purpose,
    channel: action.channel.trim().slice(0, 128),
    reference,
    reportedBy: action.actor.employeeName,
    proofUrl: action.proofUrl,
    verifyStatus: 'pending'
  };

  let nextLedger = state.prepayLedger ?? [];
  if (overpayCnyMinor > 0) {
    const ledgerEntry: CrmPrepayEntry = {
      id: nextId(state, "prepay-"),
      customerId: order.customerId,
      orderId: order.id,
      paymentId: receiptId,
      direction: "credit",
      amountMinor: overpayCnyMinor,
      note: `订单 ${order.id} 实付溢缴转入预存（实付 ${centsToYuan(amount)} ${funds.currency}，核销 ${centsToYuan(appliedCredit)} ${funds.currency}）`,
      status: "active",
      createdBy: action.actor.employeeName,
      createdAt: new Date().toISOString()
    };
    nextLedger = [...nextLedger, ledgerEntry];
  }

  return {
    ...state,
    orders: state.orders.map(row => row.id === order.id ? { ...row, receipts: [...(row.receipts ?? []), receipt] } : row),
    prepayLedger: nextLedger
  };
}

function deductPrepay(state: CrmState, action: Extract<CrmAction, { type: "deductPrepay" }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const funds = orderFunds(order, state.orderCharges);
  const date = action.date ?? today;
  validPaymentDate(date, today);
  if (date < order.businessDate) throw Error("抵扣日期不能早于开单日期");

  let targetRemaining = funds.balance;
  let chargeLabel = "";
  if (action.afterSaleChargeId) {
    const chg = (state.orderCharges ?? []).find(c => c.id === action.afterSaleChargeId && c.orderId === order.id && !c.voidedAt);
    if (!chg) throw Error("售后收费项不存在或已作废");
    chargeLabel = chg.label;
    const chgPaid = (order.receipts ?? [])
      .filter(r => !r.voidedAt && r.verifyStatus !== "rejected" && r.afterSaleChargeId === chg.id)
      .reduce((s, r) => s + (r.creditMinor ?? r.amountMinor), 0);
    targetRemaining = Math.max(0, Math.min(funds.balance, chg.customerAmountMinor - chgPaid));
  }
  if (targetRemaining <= 0) throw Error("当前应收已结清，无需预存抵扣");

  const availCnyMinor = customerPrepayBalanceMinor(state, order.customerId);
  if (availCnyMinor <= 0) throw Error("客户当前可用预存余额不足");

  const fx = DEFAULT_FX_TO_CNY[funds.currency] ?? 1;
  const availOrderCurMinor = funds.currency === "CNY" ? availCnyMinor : Math.round(availCnyMinor / fx);
  const deductCreditMinor = Math.min(targetRemaining, availOrderCurMinor);
  if (deductCreditMinor <= 0) throw Error("可用预存余额不足以抵扣");
  const deductCnyMinor = funds.currency === "CNY"
    ? deductCreditMinor
    : Math.min(availCnyMinor, Math.max(1, Math.round((availCnyMinor * deductCreditMinor) / Math.max(1, availOrderCurMinor))));

  const receiptId = `${order.id}-prepay-${(order.receipts?.length ?? 0) + 1}-${(state.prepayLedger?.length ?? 0) + 1}`;
  const receipt: CrmReceipt = {
    id: receiptId,
    date,
    amountMinor: deductCnyMinor,
    creditMinor: deductCreditMinor,
    ...(action.afterSaleChargeId ? { afterSaleChargeId: action.afterSaleChargeId } : {}),
    purpose: action.afterSaleChargeId ? "balance" : (funds.allocated === 0 && deductCreditMinor >= targetRemaining ? "full" : "balance"),
    channel: "客户预存余额抵扣",
    reference: `PREPAY-${((state.prepayLedger?.length ?? 0) + 1).toString().padStart(4, "0")}`,
    reportedBy: action.actor.employeeName,
    isPrepayDeduction: true,
    verifyStatus: "confirmed",
    verifiedCny: 0,
    feeCny: 0,
    verifiedOn: date
  };

  const debitEntry: CrmPrepayEntry = {
    id: nextId(state, "prepay-"),
    customerId: order.customerId,
    orderId: order.id,
    paymentId: receiptId,
    direction: "debit",
    amountMinor: deductCnyMinor,
    note: `抵扣订单 ${order.id}${chargeLabel ? `（售后：${chargeLabel}）` : ""}`,
    status: "active",
    createdBy: action.actor.employeeName,
    createdAt: new Date().toISOString()
  };

  return {
    ...state,
    orders: state.orders.map(row => row.id === order.id ? { ...row, receipts: [...(row.receipts ?? []), receipt] } : row),
    prepayLedger: [...(state.prepayLedger ?? []), debitEntry]
  };
}

function reverseReceiptLedger(state: CrmState, customerId: string, receiptId: string): CrmPrepayEntry[] {
  const ledger = state.prepayLedger ?? [];
  const linked = ledger.filter(l => l.paymentId === receiptId && l.status === "active");
  if (!linked.length) return ledger;
  const creditTotal = linked.filter(l => l.direction === "credit").reduce((s, l) => s + l.amountMinor, 0);
  if (creditTotal > 0) {
    const activeBal = customerPrepayBalanceMinor(state, customerId);
    if (activeBal < creditTotal) {
      throw Error(PREPAY_CONSUMED_BLOCK_MESSAGE);
    }
  }
  return ledger.map(l => (l.paymentId === receiptId && l.status === "active") ? { ...l, status: "reversed" as const } : l);
}

function resubmitReceipt(state: CrmState, action: Extract<CrmAction, { type: 'resubmitReceipt' }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId), funds = orderFunds(order, state.orderCharges);
  validPaymentDate(action.date, today);
  if (action.date < order.businessDate) throw Error('付款日期不能早于开单日期');
  const amount = yuanToCents(action.amount);
  if (amount === null || amount <= 0 || amount > funds.balance) throw Error('付款金额必须大于零且不超过剩余应收');
  if (!action.channel.trim()) throw Error('请填写付款方式');
  let found = false;
  const orders = state.orders.map(row => {
    if (row.id !== order.id) return row;
    return {
      ...row,
      receipts: (row.receipts ?? []).map(item => {
        if (item.id !== action.receiptId) return item;
        found = true;
        if (item.voidedAt || item.verifyStatus !== 'rejected') throw Error('只能重新提交已退回的收款');
        const proofUrl = action.proofUrl || item.proofUrl || '';
        if (!proofUrl) throw Error('请先上传客户付款凭证截图');
        return { ...item, date: action.date, amountMinor: amount, creditMinor: undefined, prepayOverpayMinor: undefined, channel: action.channel.trim().slice(0, 128), reference: action.reference.trim().slice(0, 128), proofUrl, verifyStatus: 'pending' as const, verifyReason: '' };
      })
    };
  });
  if (!found) throw Error('收款不存在');
  return { ...state, orders };
}

function voidReceipt(state: CrmState, action: Extract<CrmAction, { type: 'voidReceipt' }>, today: string): CrmState {
  const order = ownedOrder(state, action.actor, action.orderId);
  const target = (order.receipts ?? []).find(item => item.id === action.receiptId);
  if (!target) throw Error("收款记录不存在");
  if (target.voidedAt) return state;
  const nextLedger = reverseReceiptLedger(state, order.customerId, action.receiptId);
  const reason = action.reason.trim().slice(0, 200) || '客服作废';
  const orders = state.orders.map(row => row.id !== order.id ? row : {
    ...row,
    receipts: (row.receipts ?? []).map(item => item.id === action.receiptId ? { ...item, voidedAt: today, voidReason: reason } : item)
  });
  return { ...state, orders, prepayLedger: nextLedger };
}

function verifyReceipt(state: CrmState, action: Extract<CrmAction, { type: 'verifyReceipt' }>): CrmState {
  let found = false;
  const targetOrder = state.orders.find(o => o.id === action.orderId);
  if (!targetOrder) throw Error('\u6536\u6b3e\u4e0d\u5b58\u5728');
  let nextLedger = state.prepayLedger ?? [];
  if (action.status === "rejected") {
    nextLedger = reverseReceiptLedger(state, targetOrder.customerId, action.receiptId);
  }
  const orders = state.orders.map(order => {
    if (order.id !== action.orderId) return order;
    return {
      ...order,
      receipts: (order.receipts ?? []).map(row => {
        if (row.id !== action.receiptId) return row;
        found = true;
        if (row.verifyStatus && row.verifyStatus !== 'pending') throw Error('\u8fd9\u7b14\u6536\u6b3e\u5df2\u6838\u8fc7');
        if (action.status === 'rejected') return { ...row, verifyStatus: 'rejected' as const, verifyReason: action.reason || '\u6838\u8d26\u9000\u56de' };
        return { ...row, verifyStatus: 'confirmed' as const, verifiedCny: action.verifiedCny, feeCny: action.feeCny ?? 0, verifiedOn: action.verifiedOn, verifyReason: '' };
      })
    };
  });
  if (!found) throw Error('\u6536\u6b3e\u4e0d\u5b58\u5728');
  return { ...state, orders, prepayLedger: nextLedger };
}

export function demoDepositSource(order: CrmOrder) {
  if (order.cancelled || order.refunded || order.replacedById || order.depositTransferOutId) throw Error("原订单已取消、退款或转出，不能重复转单");
  if (resolveOrderShippedOn(order) || order.shipmentBatchId) throw Error("原订单已发货，请交财务处理");
  const receipts = (order.receipts ?? []).filter(payment => !payment.voidedAt);
  if (receipts.some(payment => payment.verifyStatus !== "confirmed")) throw Error("原订单存在未核清款项，请先完成财务核账");
  const funds = orderFunds(order);
  if (funds.carried > 0 || receipts.some(payment =>
    payment.purpose !== "deposit" || payment.afterSaleChargeId || payment.isPrepayDeduction || (payment.prepayOverpayMinor ?? 0) > 0
  )) throw Error("原订单存在尾款、非定金或已抵扣款项，请交财务处理");
  if (funds.received <= 0) throw Error("没有可转出的已核账有效定金");
  if (funds.received >= funds.baseDue) throw Error("原订单已结清，请交财务处理");
  return { receipts, amountMinor: funds.received, currency: funds.currency };
}

export function demoDepositTargetBalance(source: CrmOrder, target: CrmOrder, amountMinor: number) {
  if (source.id === target.id) throw Error("不能转入原订单自身");
  if (source.customerId !== target.customerId) throw Error("仅支持同一客户档案内转单");
  if (target.cancelled || target.refunded) throw Error("目标订单已取消或退款");
  const funds = orderFunds(target);
  if ((source.customerCurrency ?? "CNY") !== funds.currency) throw Error("约定币种不同，请交财务处理换汇");
  const basePaid = (target.receipts ?? []).filter(payment => !payment.afterSaleChargeId && !payment.voidedAt && payment.verifyStatus !== "rejected")
    .reduce((total, payment) => total + (payment.creditMinor ?? payment.amountMinor), 0) + funds.carried;
  const balance = funds.baseDue - basePaid - amountMinor;
  if (balance < 0) throw Error("目标原开单尾款不足抵扣，涉及差额请交财务处理");
  return balance;
}

function transferReceiptSnapshot(order: CrmOrder) {
  return (order.receipts ?? []).map(receipt => JSON.stringify([
    receipt.id, receipt.date, receipt.amountMinor, receipt.creditMinor, receipt.voidedAt, receipt.verifyStatus
  ]));
}

function transferOrder(state: CrmState, action: Extract<CrmAction, { type: "transferOrder" }>, today: string): CrmState {
  if (action.actor.role !== "cs") throw Error("仅归属客服可发起定金转单");
  const source = state.orders.find(row => row.id === action.orderId);
  const customer = state.customers.find(row => row.id === source?.customerId);
  if (!source || !customer) throw Error("找不到原订单或客户");
  assertOwnCustomer(action.actor, customer);
  if (source.employeeId !== action.actor.employeeId) throw Error("无原订单操作权限");
  const reason = action.reason.trim();
  if (!reason || reason.length > 500) throw Error("请填写转单原因，最多 500 字");
  if (!action.requestKey) throw Error("缺少操作标识，请重新发起");
  const transfers = state.depositTransfers ?? [];
  const replay = transfers.find(transfer => transfer.requestKey === action.requestKey);
  if (replay) {
    if (replay.sourceId !== source.id || replay.reason !== reason || ("orderId" in action.target && replay.targetId !== action.target.orderId)) {
      throw Error("提交标识已用于另一笔转单，请重新发起");
    }
    return state;
  }
  const deposit = demoDepositSource(source);
  if ("draft" in action.target && action.target.draft.businessDate !== today) throw Error("转单新建订单的开单日期须为今天");
  const chosen = action.target;
  const added = "draft" in chosen
    ? addOrder(state, { ...chosen.draft, type: "addOrder", actor: action.actor, customerId: source.customerId }, today)
    : state;
  const target = "draft" in chosen ? added.orders.at(-1) : added.orders.find(row => row.id === chosen.orderId);
  if (!target) throw Error("找不到目标订单");
  if (target.employeeId !== action.actor.employeeId) throw Error("无目标订单操作权限");
  demoDepositTargetBalance(source, target, deposit.amountMinor);
  const businessOrderId = action.businessOrderId || target.addOnToOrderId;
  if (target.addOnToOrderId && target.addOnToOrderId !== businessOrderId) throw Error("目标单已关联另一张原订单");
  if (businessOrderId) {
    const businessOrder = ownedOrder(state, action.actor, businessOrderId);
    if (businessOrder.id === target.id || businessOrder.id === source.id || businessOrder.customerId !== source.customerId || businessOrder.refunded) {
      throw Error("关联原订单必须是同一客户下的另一笔有效订单");
    }
    if (businessOrder.employeeId !== action.actor.employeeId) throw Error("无关联原订单操作权限");
    const ancestors = new Set([source.id, target.id]);
    let cursor: CrmOrder | undefined = businessOrder;
    while (cursor) {
      if (ancestors.has(cursor.id)) throw Error("关联原订单不能形成循环");
      ancestors.add(cursor.id);
      const parentId: string | undefined = cursor.addOnToOrderId;
      cursor = parentId ? state.orders.find(row => row.id === parentId) : undefined;
    }
  }
  const transfer: CrmDepositTransfer = {
    id: "deposit-" + action.requestKey,
    requestKey: action.requestKey,
    sourceId: source.id,
    targetId: target.id,
    receiptIds: deposit.receipts.map(receipt => receipt.id),
    targetReceiptSnapshot: transferReceiptSnapshot(target),
    amountMinor: deposit.amountMinor,
    currency: deposit.currency,
    sourceBookingMinor: effectiveOrderCents(source),
    sourceEmployeeId: source.employeeId,
    sourceChannel: source.channel,
    reason, createdOn: today, createdAt: new Date().toISOString(), createdBy: action.actor.employeeName,
  };
  return {
    ...added,
    depositTransfers: [...transfers, transfer],
    orders: added.orders.map(row => {
      if (row.id === source.id) return { ...row, cancelled: true, depositTransferOutId: transfer.id };
      if (row.id === target.id) return { ...row, addOnToOrderId: businessOrderId, depositTransferInMinor: (row.depositTransferInMinor ?? 0) + deposit.amountMinor };
      return row;
    }),
  };
}

function demoSettlementBlocksUndo(orderIds: Set<string>) {
  if (typeof window === "undefined") return false;
  const raw = window.sessionStorage.getItem("cms-demo-warehouse-v1");
  if (!raw) return false;
  const value = JSON.parse(raw) as {
    lines?: { orderId?: string; status?: string }[];
    bills?: { orderId?: string; status?: string }[];
  };
  return [
    ...(value.lines ?? []).filter(line => line.status === "batched"),
    ...(value.bills ?? []).filter(bill => bill.status === "submitted" || bill.status === "approved"),
  ].some(row => row.orderId && orderIds.has(row.orderId));
}

function revokeDepositTransfer(state: CrmState, action: Extract<CrmAction, { type: "revokeDepositTransfer" }>, today: string): CrmState {
  if (action.actor.role !== "cs_supervisor") throw Error("仅有权限的客服主管可撤销转单");
  const reason = action.reason.trim();
  if (!reason || reason.length > 500) throw Error("请填写撤销原因，最多 500 字");
  const transfers = state.depositTransfers ?? [];
  const transferIndex = transfers.findIndex(row => row.id === action.transferId);
  const transfer = transfers[transferIndex];
  const source = state.orders.find(row => row.id === transfer?.sourceId);
  const target = state.orders.find(row => row.id === transfer?.targetId);
  const customer = state.customers.find(row => row.id === source?.customerId);
  if (!transfer || !source || !target || !customer) throw Error("找不到转单记录");
  assertOwnCustomer(action.actor, customer);
  for (const order of [source, target]) if (order.performanceTeamId) assertTeam(action.actor, order.performanceTeamId);
  if (transfer.revokedOn) return state;
  const ids = new Set([source.id, target.id]);
  const subsequentTransfer = transfers.slice(transferIndex + 1).some(row =>
    !row.revokedOn && (ids.has(row.sourceId) || ids.has(row.targetId))
  );
  const laterReceipt = JSON.stringify(transferReceiptSnapshot(target)) !== JSON.stringify(transfer.targetReceiptSnapshot);
  if (source.depositTransferOutId !== transfer.id || target.cancelled || target.refunded || source.refunded ||
    laterReceipt || subsequentTransfer || [source, target].some(row => resolveOrderShippedOn(row) || row.shipmentBatchId) || demoSettlementBlocksUndo(ids)) {
    throw Error("转单后已有收款、发货、结算或订单状态变动，无法安全恢复，请交财务处理");
  }
  return {
    ...state,
    depositTransfers: transfers.map(row => row.id === transfer.id ? {
      ...row, revokedOn: today, revokedAt: new Date().toISOString(), revokedBy: action.actor.employeeName, revokeReason: reason,
    } : row),
    orders: state.orders.map(row => {
      if (row.id === source.id) return { ...row, cancelled: false, depositTransferOutId: undefined };
      if (row.id === target.id) return { ...row, depositTransferInMinor: (row.depositTransferInMinor ?? 0) - transfer.amountMinor };
      return row;
    }),
  };
}

export function demoDepositAdjustments(state: CrmState, employeeId: string, from: string, to: string): OrderPerformanceAdjustment[] {
  return (state.depositTransfers ?? []).filter(transfer => transfer.sourceEmployeeId === employeeId).flatMap(transfer => {
    const metadata = {
      orderId: transfer.sourceId,
      orderRef: transfer.sourceId,
      dealChannel: transfer.sourceChannel,
      transferredAmount: centsToYuan(transfer.amountMinor),
      currency: transfer.currency,
    };
    const entries: OrderPerformanceAdjustment[] = [];
    if (transfer.createdOn >= from && transfer.createdOn <= to) entries.push({
      ...metadata, id: transfer.id, date: transfer.createdOn, kind: "transfer", amountCny: centsToYuan(-transfer.sourceBookingMinor),
    });
    if (transfer.revokedOn && transfer.revokedOn >= from && transfer.revokedOn <= to) entries.push({
      ...metadata, id: transfer.id + ":revoke", date: transfer.revokedOn, kind: "revoke", amountCny: centsToYuan(transfer.sourceBookingMinor),
    });
    return entries;
  });
}

export function normalizeCrmState(state: CrmState): CrmState {
  return {
    ...state,
    customers: state.customers.map(customer => ({ ...customer, adAccountId: typeof customer.adAccountId === "string" ? customer.adAccountId.trim() : "" })),
    shipmentBatches: Array.isArray(state.shipmentBatches) ? state.shipmentBatches : [],
    prepayLedger: Array.isArray(state.prepayLedger) ? state.prepayLedger : [],
    orderCharges: Array.isArray(state.orderCharges) ? state.orderCharges : [],
    orderGifts: Array.isArray(state.orderGifts) ? state.orderGifts : [],
    depositTransfers: Array.isArray(state.depositTransfers) ? state.depositTransfers : []
  };
}
export function normalizeAdAccountId(value: string): string {
  const id = value.trim();
  if (!id) return "";
  if (!/^\d{1,32}$/.test(id)) throw Error("下粉广告户ID只保留数字，前导零按原文保留");
  return id;
}

const emptyProductionState: CrmState = {
  customers: [], orders: [], reviews: [], shipmentBatches: [], prepayLedger: [], orderCharges: [], orderGifts: []
};

const crmListeners = new Set<() => void>();
let cachedRawCrm: string | null | undefined;
let cachedCrmState: CrmState | null = null;

function readCrmSnapshot(today: string): CrmState {
  if (import.meta.env.MODE === "production" || typeof window === "undefined") {
    return emptyProductionState;
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (cachedCrmState && raw === cachedRawCrm) return cachedCrmState;
    if (!raw) {
      cachedRawCrm = null;
      cachedCrmState = createSeed(today);
      return cachedCrmState;
    }
    const parsed = JSON.parse(raw) as CrmState;
    if (!Array.isArray(parsed.customers) || !Array.isArray(parsed.orders) || !Array.isArray(parsed.reviews)) {
      cachedRawCrm = raw;
      cachedCrmState = createSeed(today);
      return cachedCrmState;
    }
    cachedRawCrm = raw;
    cachedCrmState = normalizeCrmState(parsed);
    return cachedCrmState;
  } catch {
    return createSeed(today);
  }
}

function writeCrmSnapshot(next: CrmState) {
  if (typeof window !== "undefined") {
    try {
      const serialized = JSON.stringify(next);
      window.sessionStorage.setItem(storageKey, serialized);
      cachedRawCrm = serialized;
    } catch { /* ignore */ }
  }
  cachedCrmState = next;
  crmListeners.forEach(fn => fn());
}

function subscribeCrm(listener: () => void) {
  crmListeners.add(listener);
  return () => {
    crmListeners.delete(listener);
  };
}

export function useCustomerCrm(today: string) {
  const state = useSyncExternalStore(
    subscribeCrm,
    () => readCrmSnapshot(today),
    () => createSeed(today)
  );
  const errorRef = useRef("");
  const dispatch = useCallback((action: CrmAction) => {
    const current = readCrmSnapshot(today);
    const next = reduceCrm(current, action, today);
    writeCrmSnapshot(next);
    errorRef.current = "";
  }, [today]);
  const adoptDirectory = useCallback((directory: DirectorySample) => {
    const current = readCrmSnapshot(today);
    const next = ensureTeamSamples(current, today, directory);
    if (next !== current) writeCrmSnapshot(next);
  }, [today]);
  const setError = useCallback((msg: string) => { errorRef.current = msg; }, []);
  return { state, dispatch, error: errorRef.current, setError, adoptDirectory };
}
