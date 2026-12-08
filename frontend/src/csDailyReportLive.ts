import { api, type Order, type OrderRecord } from "./api";
import { costCategoryLabel } from "./OrderCostForms";
import { fanProgress, formatDealReport, formatFanReport, reportIdentity, toMinor, type DealReportRow } from "./csDailyReport";
import { isConfirmedInvalidLead, leadApi } from "./leadApi";

export async function loadFanDailyReport(date: string, operator: string, platform?: string | null, account?: string | null) {
  if ((await api.modules()).modules.csDailyExport === false) throw new Error("客服日报导出已停用");
  const [data, zero] = await Promise.all([leadApi.list(date, date), leadApi.zeroStatus(date)]);
  return formatFanReport(date, reportIdentity(operator, platform, account), data.leads.filter(lead => !lead.voidedAt).map(lead => ({
    customer: lead.customerLabel,
    source: [lead.channel === "ws" ? "WhatsApp" : "Messenger", lead.pageName, lead.sourceAdAccountId].filter(Boolean).join(" · "),
    progress: fanProgress(lead.contactStatus, lead.qualifiedOn, lead.lossReason),
    invalid: isConfirmedInvalidLead(lead) ? lead.invalidReason || "主管已确认" : undefined,
    need: lead.needSummary
  })), zero.zeroCheckedIn);
}

function reportOrder(order: Order, record: OrderRecord, operator: string): DealReportRow {
  const items = record.items ?? [];
  const payments = (record.payments ?? []).filter(payment => !payment.voided_at && payment.verify_status !== "rejected");
  const gifts = (record.gifts ?? []).filter(gift => !gift.voidedAt);
  const giftExpenses = new Set(gifts.map(gift => gift.expenseId));
  const material = record.order.material_cost_cny ?? order.materialCostCny;
  return {
    orderRef: record.order.order_ref,
    persona: record.details?.personaName || order.personaName || "",
    operator: record.details?.operatorName || order.operatorName || operator,
    customer: record.order.customer_label || order.customerLabel || "",
    sale: items.length ? items.reduce((sum, item) => sum + toMinor(item.price_cny), 0) : toMinor(order.bookingAmount ?? order.amount),
    fee: items.reduce((sum, item) => sum + toMinor(item.buying_fee_cny), 0),
    materialCost: material == null || material === "" ? null : toMinor(material),
    currency: record.details?.customerCurrency ?? order.customerCurrency ?? "CNY",
    paid: toMinor(record.paid) - toMinor(record.depositCredit),
    depositCredit: toMinor(record.depositCredit),
    balance: order.cancelled && order.performanceCancelled === false
      ? Math.max(0, toMinor(record.details?.customerDue) - toMinor(record.paid))
      : toMinor(record.balance),
    paymentUnknown: record.legacy,
    payments: payments.map(payment => ({
      channel: payment.is_prepay_deduction ? "预存抵扣" : payment.channel,
      date: payment.payment_date,
      currency: payment.currency,
      amount: toMinor(payment.amount)
    })),
    channel: (record.details?.dealChannel ?? order.dealChannel) === "private" ? "私推" : "直播间",
    note: record.order.note,
    shippedOn: record.details?.shippedOn ?? order.shipmentBatch?.shipDate,
    items: items.map(item => [item.label, item.material_ref].filter(Boolean).join(" · ")).filter(Boolean),
    costs: [
      ...(record.expenses ?? []).filter(expense => !expense.voided_at && !giftExpenses.has(expense.id)).map(expense => ({
        label: expense.category === "sourcing" ? costCategoryLabel(expense.category) || expense.label : expense.label || costCategoryLabel(expense.category) || "公司成本",
        minor: toMinor(expense.amount_cny)
      })),
      ...gifts.map(gift => ({ label: "赠品·" + gift.giftName + " × " + gift.qty, minor: toMinor(gift.totalCost) }))
    ],
    charges: (record.charges ?? []).filter(charge => !charge.voided_at).map(charge => ({ label: charge.label, minor: toMinor(charge.customer_amount) }))
  };
}

export async function loadOrderDailyReport(date: string, includeCosts: boolean, operator: string) {
  if ((await api.modules()).modules.csDailyExport === false) throw new Error("客服日报导出已停用");
  const { orders, adjustments } = await api.orders(undefined, { from: date, to: date });
  const valid = orders.filter(order => !(order.performanceCancelled ?? order.cancelled) && !["refunded", "cancelled", "voided"].includes(order.status));
  const rows: DealReportRow[] = [];
  for (let index = 0; index < valid.length; index += 6) {
    const batch = valid.slice(index, index + 6);
    const records = await Promise.all(batch.map(order => api.orderRecord(order.id)));
    records.forEach((record, offset) => {
      if (record.order.status !== "refunded" && (!record.order.cancelled || batch[offset].performanceCancelled === false && batch[offset].cancelled)) {
        rows.push(reportOrder(batch[offset], record, operator));
      }
    });
  }
  return formatDealReport(date, rows, includeCosts, adjustments);
}
