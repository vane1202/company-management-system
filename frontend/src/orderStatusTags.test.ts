import { describe, expect, it } from "vitest";
import { classifyOrderStatus, factsFromCrm, matchesStatusFilter, orderRecordFacts } from "./orderStatusTags";

const base = { customerDue: "1980.00", basePaid: "0.00", basePaymentCount: 0, hasSplitPayment: false, hasFullPayment: false, shippedOn: null as string | null, chargeDue: "0.00", chargePaid: "0.00" };

describe("order status tags", () => {
  it("shows unpaid and unshipped", () => {
    const view = classifyOrderStatus(base);
    expect(view.tags.map(tag => tag.label)).toEqual(["待付款", "未发货"]);
    expect(view.followup).toBeNull();
    expect(view.balanceText).toBeNull();
  });
  it("shows the deposit balance", () => {
    const view = classifyOrderStatus({ ...base, basePaid: "1300.00", basePaymentCount: 1, hasSplitPayment: true });
    expect(view.payment).toBe("balance");
    expect(view.tags[0].label).toBe("补尾款");
    expect(view.followup).toBe("已付定金 ¥1,300.00 · 待补尾款 ¥680.00");
    expect(view.balanceText).toBe("¥680.00");
  });
  it("preserves foreign currency on deposit balance and leaves settled/voided balanceText null", () => {
    const twd = classifyOrderStatus({ ...base, currency: "TWD", customerDue: "4000.00", basePaid: "1500.00", basePaymentCount: 1, hasSplitPayment: true });
    expect(twd.balanceText).toBe("2,500.00 TWD");
    expect(classifyOrderStatus({ ...base, basePaid: "1980.00", basePaymentCount: 1, hasFullPayment: true }).balanceText).toBeNull();
    expect(classifyOrderStatus({ ...base, cancelled: true, basePaid: "500.00" }).balanceText).toBeNull();
  });
  it("separates split settlement from one full payment", () => {
    const split = classifyOrderStatus({ ...base, basePaid: "1980.00", basePaymentCount: 2, hasSplitPayment: true });
    const full = classifyOrderStatus({ ...base, basePaid: "1980.00", basePaymentCount: 1, hasFullPayment: true });
    const namedBalance = classifyOrderStatus({ ...base, basePaid: "1980.00", basePaymentCount: 1, hasSplitPayment: true });
    expect(split.tags[0].label).toBe("已补尾款");
    expect(full.tags[0].label).toBe("已全款");
    expect(namedBalance.tags[0].label).toBe("已补尾款");
  });
  it("adds shipping, after-sales and sourcing tags", () => {
    const view = classifyOrderStatus({ ...base, basePaid: "1980.00", basePaymentCount: 1, hasFullPayment: true, shippedOn: "2026-11-26", chargeDue: "200.00", chargePaid: "0.00", hasSourcingNoSettle: true });
    expect(view.tags.map(tag => tag.label)).toEqual(["已全款", "已发货", "售后待收", "接待（PH）"]);
  });
  it("replaces payment and shipping when voided", () => {
    const ran = classifyOrderStatus({ ...base, cancelled: true, basePaid: "1980.00", shippedOn: "2026-11-26", hasSourcingNoSettle: true });
    const refunded = classifyOrderStatus({ ...base, status: "refunded" });
    expect(ran.tags.map(tag => tag.label)).toEqual(["已跑单", "接待（PH）"]);
    expect(ran.unshipped).toBe(false);
    expect(refunded.tags.map(tag => tag.label)).toEqual(["已退款"]);
  });
  it("filters by the same facts", () => {
    const view = classifyOrderStatus({ ...base, basePaid: "100.00", basePaymentCount: 1, hasSplitPayment: true, chargeDue: "50.00" });
    expect(matchesStatusFilter(view, "balance")).toBe(true);
    expect(matchesStatusFilter(view, "unshipped")).toBe(true);
    expect(matchesStatusFilter(view, "aftersales")).toBe(true);
    expect(matchesStatusFilter(view, "settled-full")).toBe(false);
  });
  it("counts a carried deposit as paid without a new receipt", () => {
    const facts = factsFromCrm({ cancelled: false, channel: "live", materialCents: 100000, feeCents: 10000, customerDueMinor: 110000, receipts: [], replacesId: "old", transferMinor: 110000 });
    expect(classifyOrderStatus(facts).tags[0].label).toBe("已补尾款");
    expect(facts.basePaymentCount).toBe(0);
  });
  it("ignores voided and rejected receipts in factsFromCrm and preserves shippedOn", () => {
    const facts = factsFromCrm({
      cancelled: false,
      channel: "live",
      materialCents: 150000,
      feeCents: 15000,
      customerDueMinor: 165000,
      shippedOn: "2026-12-01",
      receipts: [
        { purpose: "deposit", amountMinor: 97000, verifyStatus: "confirmed" },
        { purpose: "balance", amountMinor: 68000, verifyStatus: "rejected" },
        { purpose: "balance", amountMinor: 50000, voidedAt: "2026-12-01" },
      ],
    });
    const view = classifyOrderStatus(facts);
    expect(facts.basePaid).toBe("970.00");
    expect(facts.shippedOn).toBe("2026-12-01");
    expect(view.tags.map(tag => tag.label)).toEqual(["补尾款", "已发货"]);
    expect(view.balanceText).toBe("¥680.00");
  });
  it("derives status facts from Formal OrderRecord", () => {
    const facts = orderRecordFacts({
      legacy: false,
      order: {
        id: "ord-1",
        order_ref: "ORD-1",
        customer_label: "林小姐",
        business_date: "2026-12-01",
        amount: "1650.00",
        status: "placed",
        display_name: "林小姐",
        custom_product_cost: "0.00",
        labor_cost: "0.00",
        shipping_cost: "0.00",
      },
      details: {
        personaName: "小玉",
        operatorName: "小林",
        source: "messenger",
        customerCurrency: "CNY",
        customerDue: "1650.00",
        shippedOn: null,
        version: 1,
      },
      payments: [
        { id: "p1", payment_date: "2026-12-01", amount: "970.00", currency: "CNY", credit_amount: "970.00", purpose: "deposit", channel: "微信", third_party: false, reference: "", voided_at: null, settled_amount: "970.00", verify_status: "confirmed" },
        { id: "p2", payment_date: "2026-12-02", amount: "680.00", currency: "CNY", credit_amount: "680.00", purpose: "balance", channel: "微信", third_party: false, reference: "", voided_at: null, settled_amount: "680.00", verify_status: "rejected" },
      ],
      charges: [
        { id: "c1", business_date: "2026-12-02", label: "证书补办", amount_cny: "160.00", customer_amount: "160.00", note: "", voided_at: null },
      ],
      items: [{ id: "i1", label: "翡翠原石", material_ref: "R-042", kind: "material", price_cny: "1500.00", buying_fee_cny: "150.00", sourcing_no_settle: true }],
    });
    const view = classifyOrderStatus(facts);
    expect(view.tags.map(tag => tag.label)).toEqual(["补尾款", "未发货", "售后待收", "接待（PH）"]);
    expect(view.balanceText).toBe("¥680.00");
  });
});
