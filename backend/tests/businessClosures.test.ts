import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PREPAY_CONSUMED_BLOCK_MESSAGE,
  buildMergeFreightPlan,
  checkPrepayReversalAllowed,
  computeOverpaySplit,
  computePrepayDeduction,
  computeWeightedGiftCost,
  selectMergePrimaryOrder,
  shouldIncludeReimbursementInOperatingCost
} from "../src/lib/businessClosures.js";

describe("036_cs_business_closures migration & pure closure rules", () => {
  it("migration 036 uses IF NOT EXISTS idempotent guards without destructive drops", () => {
    const sqlPath = path.resolve(__dirname, "../migrations/036_cs_business_closures.sql");
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS shipment_batches/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS customer_prepay_ledger/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS gift_inventory/i);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS order_gifts/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS shipment_batch_id/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS is_prepay_deduction/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS prepay_overpay_cny/i);
    expect(sql).not.toMatch(/DROP TABLE/i);
  });

  it("merge ship selects latest booking-date order as primary and assigns freight strictly on shipDate", () => {
    const orders = [
      { id: "o-nov", orderRef: "ORD-20261125-001", businessDate: "2026-11-25" },
      { id: "o-dec", orderRef: "ORD-20261201-002", businessDate: "2026-12-01" },
      { id: "o-nov2", orderRef: "ORD-20261128-003", businessDate: "2026-11-28" }
    ];
    const primary = selectMergePrimaryOrder(orders);
    expect(primary.id).toBe("o-dec");

    const plan = buildMergeFreightPlan(orders, "2026-12-02", "35.50");
    expect(plan.primaryOrder.id).toBe("o-dec");
    expect(plan.secondaryOrderIds).toEqual(["o-nov", "o-nov2"]);
    expect(plan.expenseBusinessDate).toBe("2026-12-02");
    expect(plan.expenseLabel).toBe("合并发货运费（共 3 单）");
    expect(plan.freightCny).toBe("35.50");

    expect(() => buildMergeFreightPlan(orders, "2026-11-30", "20.00")).toThrow(/最晚开单日期/);
  });

  it("overpay settles remaining due without negative balance and credits overflow to prepay", () => {
    const split = computeOverpaySplit({
      amountCents: 200000n,
      creditCents: 200000n,
      remainingDueCents: 150000n,
      receivedCnyCents: null,
      currency: "CNY",
      customerCurrency: "CNY"
    });
    expect(split.appliedCreditCents).toBe(150000n);
    expect(split.overpayCreditCents).toBe(50000n);
    expect(split.overpayCnyCents).toBe(50000n);

    expect(computePrepayDeduction(30000n, 50000n)).toBe(30000n);
    expect(computePrepayDeduction(80000n, 50000n)).toBe(50000n);
  });

  it("blocks reversing/rejecting an overpaid receipt once its prepay balance has been consumed", () => {
    expect(checkPrepayReversalAllowed(50000n, 50000n)).toEqual({ allowed: true });
    expect(checkPrepayReversalAllowed(20000n, 50000n)).toEqual({
      allowed: false,
      error: PREPAY_CONSUMED_BLOCK_MESSAGE
    });
  });

  it("computes weighted gift inventory cost and enforces口径 2 exclusion from operating expenses", () => {
    const first = computeWeightedGiftCost(0, 0n, 10, 10000n);
    expect(first.batchUnitCostCents).toBe(1000n);
    expect(first.newStockQty).toBe(10);
    expect(first.newUnitCostCents).toBe(1000n);

    const second = computeWeightedGiftCost(10, 1000n, 10, 20000n);
    expect(second.batchUnitCostCents).toBe(2000n);
    expect(second.newStockQty).toBe(20);
    expect(second.newUnitCostCents).toBe(1500n);

    expect(
      shouldIncludeReimbursementInOperatingCost({ status: "approved", claimType: "gift_purchase", postedExpenseId: "" })
    ).toBe(false);
    expect(
      shouldIncludeReimbursementInOperatingCost({ status: "approved", claimType: "office", postedExpenseId: "" })
    ).toBe(true);
  });
});
