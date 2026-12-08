import { readAllDemoCosts, costCategoryLabel } from "../OrderCostForms";
import { fanProgress, formatDealReport, formatFanReport, reportIdentity, toMinor } from "../csDailyReport";
import { customerStatus, demoDepositAdjustments, invalidReasons, latestCustomerReview, orderFunds, resolveOrderShippedOn, type CrmActor, type CrmState } from "./customerCrm";
import type { FillAccount } from "./serviceDirectory";

export function demoFanDailyReport(date: string, actor: CrmActor, state: CrmState, account: FillAccount | undefined, checkedIn: boolean) {
  const rows = state.customers.filter(customer => customer.employeeId === actor.employeeId && customer.createdOn === date && (!account || customer.accountId === account.id));
  return formatFanReport(date, reportIdentity(actor.employeeName, account?.platform, account?.wechatId), rows.map(customer => {
    const review = latestCustomerReview(state, customer.id);
    return {
      customer: customer.name,
      source: [customer.channel === "ws" ? "WhatsApp" : "Messenger", customer.source, customer.adAccountId].filter(Boolean).join(" · "),
      progress: fanProgress(customer.contact, customer.qualifiedOn, customer.lossReason),
      invalid: customerStatus(state, customer) === "invalid" ? review?.note || (review ? invalidReasons[review.reason] : "主管已确认") : undefined,
      need: customer.need,
      tier: customer.spendTier ? customer.spendTier + "档" : undefined
    };
  }), checkedIn);
}

export function demoOrderDailyReport(date: string, includeCosts: boolean, actor: CrmActor, state: CrmState) {
  const customers = new Map(state.customers.map(customer => [customer.id, customer]));
  const expenses = includeCosts ? readAllDemoCosts() : {};
  return formatDealReport(date, state.orders.filter(order => order.employeeId === actor.employeeId && order.businessDate === date && (!order.cancelled || order.depositTransferOutId) && !order.refunded)
    .map(order => {
      const customer = customers.get(order.customerId);
      const funds = orderFunds(order, state.orderCharges);
      return {
        orderRef: order.id,
        persona: order.personaName ?? customer?.source ?? "",
        operator: order.employeeName || actor.employeeName,
        customer: customer?.name ?? "",
        sale: order.materialCents,
        fee: order.feeCents,
        materialCost: order.materialCostCny ? toMinor(order.materialCostCny) : null,
        currency: funds.currency,
        paid: funds.received,
        depositCredit: funds.carried,
        balance: funds.balance,
        payments: (order.receipts ?? []).filter(payment => !payment.voidedAt && payment.verifyStatus !== "rejected").map(payment => ({
          channel: payment.isPrepayDeduction ? "预存抵扣" : payment.channel, date: payment.date
        })),
        channel: order.channel === "private" ? "私推" : "直播间",
        note: order.note,
        shippedOn: resolveOrderShippedOn(order),
        items: order.items?.map(item => [item.label, item.materialRef].filter(Boolean).join(" · ")).filter(Boolean),
        costs: [
          ...(expenses[order.id] ?? []).filter(expense => !expense.voided_at).map(expense => ({
            label: costCategoryLabel(expense.category) || expense.label, minor: toMinor(expense.amount_cny)
          })),
          ...(state.orderGifts ?? []).filter(gift => gift.orderId === order.id && !gift.voidedAt).map(gift => ({
            label: "赠品·" + gift.giftName + " × " + gift.qty, minor: gift.totalCostMinor
          }))
        ],
        charges: (state.orderCharges ?? []).filter(charge => charge.orderId === order.id && !charge.voidedAt).map(charge => ({
          label: charge.label, minor: charge.customerAmountMinor
        }))
      };
    }), includeCosts, demoDepositAdjustments(state, actor.employeeId, date, date));
}
