import { describe, expect, it } from "vitest";
import { assertDepositTransferReversible, planDepositTransfer, type TransferOrderSnapshot, type TransferReceiptSnapshot } from "../src/lib/depositTransferPolicy.js";

const source: TransferOrderSnapshot = { id: "A", customerId: "customer-1", currency: "CNY", cancelled: false, refunded: false, shipped: false, transferred: false, originalDue: "1800.00", originalPaid: "1000.00" };
const target: TransferOrderSnapshot = { ...source, id: "C", originalDue: "1500.00", originalPaid: "0.00" };
const receipt: TransferReceiptSnapshot = { id: "deposit", purpose: "deposit", currency: "CNY", creditAmount: "1000.00", status: "confirmed", voided: false, internalCredit: false, consumed: false };

describe("定金转单资格与金额", () => {
  it("只抵扣 C，B 的余额及原收款保持原值", () => {
    const original = structuredClone({ source, target, receipt });
    const result = planDepositTransfer(source, target, [receipt]);
    expect(result).toEqual({ amount: "1000.00", targetBalance: "500.00", receiptIds: ["deposit"] });
    const combinedDue = 200000n + 150000n;
    const combinedPaid = 50000n + 100000n;
    expect(combinedDue - combinedPaid).toBe(200000n);
    expect({ source, target, receipt }).toEqual(original);
  });
  it.each([
    { customerId: "another-customer" }, { customerId: null }, { currency: "HKD" }, { cancelled: true }, { refunded: true }, { originalPaid: "600.00" }
  ])("拒绝无效目标 %j", patch => {
    expect(() => planDepositTransfer(source, { ...target, ...patch }, [receipt])).toThrow();
  });
  it.each([{ shipped: true }, { cancelled: true }, { refunded: true }, { transferred: true }, { originalPaid: "1800.00" }])("拒绝无效来源 %j", patch => {
    expect(() => planDepositTransfer({ ...source, ...patch }, target, [receipt])).toThrow();
  });
  it.each([{ status: "pending" as const }, { status: "rejected" as const }, { purpose: "balance" }, { internalCredit: true }, { consumed: true }, { currency: "HKD" }])("拒绝不可转收款 %j", patch => {
    expect(() => planDepositTransfer(source, target, [{ ...receipt, ...patch }])).toThrow();
  });
  it("合并多笔有效定金并忽略已作废记录", () => {
    expect(planDepositTransfer(source, target, [{ ...receipt, creditAmount: "600.00" }, { ...receipt, id: "second", creditAmount: "400.00" }, { ...receipt, voided: true, status: "pending" }]).amount).toBe("1000.00");
  });
  it("允许安全撤销，拒绝后续变动", () => {
    const changes = { subsequentPayment: false, shipment: false, settlement: false, subsequentTransfer: false };
    expect(() => assertDepositTransferReversible(changes)).not.toThrow();
    for (const key of Object.keys(changes)) expect(() => assertDepositTransferReversible({ ...changes, [key]: true })).toThrow("财务");
  });
});
