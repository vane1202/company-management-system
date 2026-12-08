import { describe, expect, it } from "vitest";
import { createSeed, demoDepositAdjustments, orderFunds, reduceCrm, type CrmActor, type CrmOrder, type CrmReceipt, type CrmState } from "./customerCrm";
import { demoOrderDailyReport } from "./csDailyReportDemo";

const today = "2026-12-07";
const supervisor: CrmActor = { role: "cs_supervisor", employeeId: "supervisor", employeeName: "演示主管", teamIds: ["demo-team-a"] };
const actor: CrmActor = { role: "cs", employeeId: "demo-cs-a", employeeName: "演示客服甲", teamIds: ["demo-team-a"] };
const proofUrl = "data:image/png;base64,iVBORw0KGgo=";
const deposit: CrmReceipt = { id: "deposit-A", date: "2026-11-15", amountMinor: 100000, purpose: "deposit", channel: "账户 A", reference: "A-001", reportedBy: actor.employeeName, proofUrl, verifyStatus: "confirmed", verifiedOn: "2026-11-15" };
const source: CrmOrder = { id: "A", customerId: "sample-dealt", employeeId: actor.employeeId, employeeName: actor.employeeName, businessDate: "2026-11-15", channel: "private", materialCents: 180000, feeCents: 0, cancelled: false, receipts: [deposit] };
const businessOrder: CrmOrder = { ...source, id: "B", materialCents: 200000, receipts: [{ ...deposit, id: "deposit-B", amountMinor: 50000 }] };
const target: CrmOrder = { ...source, id: "C", businessDate: today, materialCents: 150000, receipts: [] };
const fresh = (): CrmState => ({ ...createSeed(today), orders: [source, businessOrder, target] });
const action = { type: "transferOrder" as const, actor, orderId: source.id, target: { orderId: target.id }, requestKey: "once", businessOrderId: businessOrder.id, reason: "客户更换为加购料" };

describe("定金转单演练", () => {
  it("分别保存 A → C 资金抵扣与 C → B 业务关系，现金原账只记一次", () => {
    const state = reduceCrm(fresh(), action, today);
    const [cancelled, existing, updated] = state.orders;
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.receipts).toEqual([deposit]);
    expect(orderFunds(cancelled).balance).toBe(0);
    expect(existing).toEqual(businessOrder);
    expect(orderFunds(existing).balance).toBe(150000);
    expect(orderFunds(updated)).toMatchObject({ carried: 100000, received: 0, balance: 50000 });
    expect(updated.addOnToOrderId).toBe("B");
    expect(updated.businessDate).toBe(target.businessDate);
    expect(state.depositTransfers?.[0]).toMatchObject({ sourceId: "A", targetId: "C", receiptIds: [deposit.id] });
    const balances = [existing, updated].map(order => orderFunds(order));
    expect(balances.reduce((total, row) => total + row.due, 0)).toBe(350000);
    expect(balances.reduce((total, row) => total + row.allocated, 0)).toBe(150000);
    expect(balances.reduce((total, row) => total + row.balance, 0)).toBe(200000);
    expect(state.orders.flatMap(order => order.receipts ?? []).filter(row => row.verifiedOn === today)).toHaveLength(0);
    expect(reduceCrm(state, action, today)).toBe(state);
    expect(() => reduceCrm(state, { ...action, requestKey: "different" }, today)).toThrow("不能重复");
    expect(demoDepositAdjustments(state, actor.employeeId, "2026-11-01", "2026-11-30")).toEqual([]);
    expect(demoDepositAdjustments(state, actor.employeeId, today, today)).toMatchObject([{ kind: "transfer", amountCny: "-1800.00", transferredAmount: "1000.00" }]);
    expect(demoOrderDailyReport("2026-11-15", false, actor, state)).toContain("单号：A");
    expect(demoOrderDailyReport(today, false, actor, state)).toContain("定金转入抵扣");
  });

  it("新开目标单只增加新增料金额，超限失败不留下新单", () => {
    const draft = { businessDate: today, channel: "private" as const, materialCny: "1500", feeCny: "0", cardPhoto: proofUrl };
    const before = fresh();
    const created = reduceCrm(before, { ...action, target: { draft } }, today);
    expect(created.orders).toHaveLength(4);
    expect(created.orders.at(-1)).toMatchObject({ materialCents: 150000, addOnToOrderId: "B", depositTransferInMinor: 100000 });
    expect(() => reduceCrm(before, { ...action, target: { draft: { ...draft, materialCny: "999" } } }, today)).toThrow("尾款不足");
    expect(before.orders).toHaveLength(3);
    expect(before.depositTransfers).toBeUndefined();
  });

  it.each([
    { customerId: "sample-private" }, { cancelled: true }, { refunded: true },
    { customerCurrency: "HKD" as const }, { depositTransferInMinor: 50001 }, { employeeId: "someone-else" },
  ])("拒绝不合格的目标单 %j", patch => {
    const before = { ...fresh(), orders: [source, businessOrder, { ...target, ...patch }] };
    expect(() => reduceCrm(before, action, today)).toThrow();
  });

  it.each([
    { verifyStatus: "pending" as const }, { verifyStatus: "rejected" as const },
    { purpose: "balance" as const }, { isPrepayDeduction: true }, { prepayOverpayMinor: 100 },
  ])("拒绝不合格的源收款 %j", patch => {
    const before = { ...fresh(), orders: [{ ...source, receipts: [{ ...deposit, ...patch }] }, businessOrder, target] };
    expect(() => reduceCrm(before, action, today)).toThrow();
  });

  it("只允许有权主管撤销，保留业务关系及跨日审计", () => {
    const state = reduceCrm(fresh(), action, today);
    const revokeDate = "2026-12-08";
    const revoke = { type: "revokeDepositTransfer" as const, actor: supervisor, transferId: state.depositTransfers![0].id, reason: "订单指定错误" };
    expect(() => reduceCrm(state, { ...revoke, actor }, revokeDate)).toThrow("客服主管");
    expect(() => reduceCrm(state, { ...revoke, reason: "" }, revokeDate)).toThrow("原因");
    for (const changedTarget of [
      { ...state.orders[2], receipts: [{ ...deposit, id: "after" }] },
      { ...state.orders[2], shippedOn: revokeDate },
      { ...state.orders[2], refunded: true },
    ]) {
      expect(() => reduceCrm({ ...state, orders: [state.orders[0], businessOrder, changedTarget] }, revoke, revokeDate)).toThrow("无法安全恢复");
    }
    const restored = reduceCrm(state, revoke, revokeDate);
    expect(restored.orders[0]).toEqual(source);
    expect(restored.orders[2].addOnToOrderId).toBe("B");
    expect(orderFunds(restored.orders[2]).balance).toBe(150000);
    expect(demoDepositAdjustments(restored, actor.employeeId, revokeDate, revokeDate)).toMatchObject([{ kind: "revoke", amountCny: "1800.00" }]);
    expect(restored.depositTransfers?.[0]?.revokeReason).toBe(revoke.reason);
  });
});
