import { describe, expect, it } from "vitest";
import { createSeed, type CrmOrder } from "./demo/customerCrm";
import { formatPerfDate, summarizeDemoOrders, summarizeFormalOrders } from "./csPerformanceModel";

describe("csPerformanceModel", () => {
  it("summarizes formal orders with live + private effective total, bookingAmount priority, and no double deduction", () => {
    const summary = summarizeFormalOrders([
      { cancelled: false, status: "placed", dealChannel: "live", bookingAmount: "1980.00", amount: "1800.00" },
      { cancelled: false, status: "confirmed", dealChannel: "live", amount: "2400.00" },
      { cancelled: false, status: "placed", dealChannel: "private", bookingAmount: "600.00", amount: "500.00" },
      { cancelled: true, status: "placed", dealChannel: "live", bookingAmount: "880.00", amount: "880.00" },
      { cancelled: false, status: "refunded", dealChannel: "private", bookingAmount: "1200000.00", amount: "1200000.00" },
    ]);
    expect(summary).toEqual({
      validCount: 3,
      liveCount: 2,
      privateCount: 1,
      excludedCount: 2,
      effectiveAmount: "4980.00",
      liveAmount: "4380.00",
      privateAmount: "600.00",
      excludedAmount: "1200880.00",
    });
  });

  it("handles large 7-digit formal totals cleanly", () => {
    const summary = summarizeFormalOrders([
      { cancelled: false, status: "placed", dealChannel: "live", bookingAmount: "1234567.89", amount: "1234567.89" },
      { cancelled: false, status: "placed", dealChannel: "private", bookingAmount: "654321.11", amount: "654321.11" },
    ]);
    expect(summary.effectiveAmount).toBe("1888889.00");
    expect(summary.validCount).toBe(2);
  });

  it("keeps original-period performance and separately offsets transfer and revocation dates", () => {
    const original = { cancelled: true, performanceCancelled: false, status: "placed", dealChannel: "live" as const, amount: "1800.00" };
    const booked = summarizeFormalOrders([original]);
    expect(booked).toMatchObject({ validCount: 1, effectiveAmount: "1800.00", excludedCount: 0 });
    const adjustment = { id: "transfer-a-c", date: "2026-12-07", kind: "transfer" as const, orderId: "A", orderRef: "A", dealChannel: "live" as const, amountCny: "-1800.00", transferredAmount: "1000.00", currency: "CNY" as const };
    expect(summarizeFormalOrders([], [adjustment])).toMatchObject({ effectiveAmount: "-1800.00", validCount: 0 });
    expect(summarizeFormalOrders([], [{ ...adjustment, kind: "revoke", amountCny: "1800.00" }])).toMatchObject({ effectiveAmount: "1800.00", validCount: 0 });
  });

  it("summarizes demo CRM orders matching channel and excluded offset rules without double deduction", () => {
    const seed = createSeed("2026-12-02");
    const orders: CrmOrder[] = [
      ...seed.orders,
      {
        id: "extra-private",
        customerId: "sample-private",
        employeeId: "demo-cs-a",
        employeeName: "演示客服甲",
        businessDate: "2026-12-02",
        channel: "private",
        materialCents: 35000,
        feeCents: 3500, // private channel effectiveOrderCents ignores feeCents
        cancelled: false,
      },
    ];
    const summary = summarizeDemoOrders(orders);
    // seed valid live: o1(107800) + o2(132000) + o3(88000) + o4(165000) + o5(55000) + o-hist-t3(176000) = 723800 (7238.00)
    // seed valid private: o6(60000) + extra-private(35000) = 95000 (950.00)
    // seed cancelled: o7(99900 + 9990 = 109890 -> 1098.90)
    expect(summary).toEqual({
      validCount: 8,
      liveCount: 6,
      privateCount: 2,
      excludedCount: 1,
      effectiveAmount: "8188.00",
      liveAmount: "7238.00",
      privateAmount: "950.00",
      excludedAmount: "1098.90",
    });
  });

  it("splits same-year date prefix and preserves cross-year dates in full", () => {
    expect(formatPerfDate("2026-12-02", "2026-12-02")).toEqual({ yearPrefix: "2026-", rest: "12-02" });
    expect(formatPerfDate("2025-12-31", "2026-12-02")).toEqual({ yearPrefix: "", rest: "2025-12-31" });
    expect(formatPerfDate("2026-12", "2026-12-02")).toEqual({ yearPrefix: "", rest: "2026-12" });
  });
});
