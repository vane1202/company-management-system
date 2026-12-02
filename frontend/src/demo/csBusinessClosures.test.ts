import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PREPAY_CONSUMED_BLOCK_MESSAGE,
  centsToYuan,
  createSeed,
  customerPrepayBalanceMinor,
  orderFunds,
  reduceCrm,
  resolveOrderShippedOn,
  type CrmActor
} from "./customerCrm";
import { readAllDemoCosts } from "../OrderCostForms";

const today = "2026-12-02";
const cs: CrmActor = { role: "cs", employeeId: "demo-cs-a", employeeName: "演示客服甲", teamIds: ["demo-team-a"] };

const mockStorage = new Map<string, string>();
const prevWindow = (globalThis as { window?: unknown }).window;

beforeAll(() => {
  if (typeof (globalThis as { window?: unknown }).window === "undefined") {
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => void mockStorage.set(k, String(v)),
        removeItem: (k: string) => void mockStorage.delete(k),
        clear: () => mockStorage.clear()
      }
    };
  }
});

afterAll(() => {
  if (prevWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = prevWindow;
  }
});

describe("Demo 客服三大真实业务闭环", () => {
  it("跨月合并发货仅在最新主单按发货日期计一次运费，单笔移出顺延运费至下一主单", () => {
    let state = createSeed(today);
    const o1 = state.orders.find(o => o.id === "sample-o2")!;
    const o2 = state.orders.find(o => o.id === "sample-o4")!;
    expect(o1.customerId).toBe(o2.customerId);
    expect(o1.businessDate < o2.businessDate).toBe(true);

    const proofs = [{ id: "sp-1", name: "proof.png", url: "data:image/png;base64,iVBORw0KGgo=" }];
    state = reduceCrm(
      state,
      {
        type: "mergeShip",
        actor: cs,
        customerId: o1.customerId,
        orderIds: [o1.id, o2.id],
        shipDate: today,
        freightAmount: "36.00",
        proofs
      },
      today
    );

    const batch = state.shipmentBatches!.at(-1)!;
    expect(batch.primaryOrderId).toBe(o2.id);
    expect(centsToYuan(batch.freightMinor)).toBe("36.00");
    expect(resolveOrderShippedOn(state.orders.find(o => o.id === o1.id)!)).toBe(today);
    expect(resolveOrderShippedOn(state.orders.find(o => o.id === o2.id)!)).toBe(today);

    const allCosts = readAllDemoCosts();
    const priCosts = allCosts[o2.id] ?? [];
    const secCosts = allCosts[o1.id] ?? [];
    expect(priCosts.some(c => c.business_date === today && c.amount_cny === "36.00" && !c.voided_at)).toBe(true);
    expect(secCosts.some(c => !c.voided_at)).toBe(false);

    // Unship current primary o2 -> freight migrates to remaining order o1
    state = reduceCrm(state, { type: "unshipOrder", actor: cs, orderId: o2.id, reason: "改期" }, today);
    const afterO2 = state.orders.find(o => o.id === o2.id)!;
    expect(afterO2.shipmentBatchId).toBeNull();
    expect(resolveOrderShippedOn(afterO2)).toBeNull();
    expect((readAllDemoCosts()[o1.id] ?? []).some(c => c.business_date === today && c.amount_cny === "36.00" && !c.voided_at)).toBe(true);
  });

  it("多付立即转入客户预存余额并支持跨单抵扣，已被抵扣的溢缴收款禁止退回/作废", () => {
    let state = createSeed(today);
    // Add two orders for sample-dealt
    state = reduceCrm(
      state,
      {
        type: "addOrder",
        actor: cs,
        customerId: "sample-dealt",
        businessDate: "2026-12-01",
        channel: "live",
        materialCny: "1000.00",
        feeCny: "100.00",
        customerCurrency: "CNY",
        customerDue: "1100.00",
        materialRef: "M-PREPAY-1",
        cardPhoto: "data:image/png;base64,iVBORw0KGgo=",
        items: [{ kind: "material", materialRef: "M-PREPAY-1", priceCny: "1000.00", buyingFeeCny: "100.00" }]
      },
      today
    );
    const firstOrder = state.orders.at(-1)!;

    state = reduceCrm(
      state,
      {
        type: "addOrder",
        actor: cs,
        customerId: "sample-dealt",
        businessDate: "2026-12-02",
        channel: "private",
        materialCny: "500.00",
        feeCny: "0.00",
        customerCurrency: "CNY",
        customerDue: "500.00",
        materialRef: "M-PREPAY-2",
        cardPhoto: "data:image/png;base64,iVBORw0KGgo=",
        items: [{ kind: "finished", materialRef: "M-PREPAY-2", priceCny: "500.00", buyingFeeCny: "0.00" }]
      },
      today
    );
    const secondOrder = state.orders.at(-1)!;

    // Customer overpays 1500.00 against 1100.00 due -> 400.00 immediate prepay balance
    state = reduceCrm(
      state,
      {
        type: "recordReceipt",
        actor: cs,
        orderId: firstOrder.id,
        date: today,
        amount: "1500.00",
        purpose: "full",
        channel: "微信直收",
        reference: "OVERPAY-01",
        proofUrl: "data:image/png;base64,iVBORw0KGgo=",
        overpayToPrepay: true
      },
      today
    );
    expect(customerPrepayBalanceMinor(state, "sample-dealt")).toBe(40000);
    const firstUpdated = state.orders.find(o => o.id === firstOrder.id)!;
    expect(orderFunds(firstUpdated).balance).toBe(0);
    const overpayReceipt = firstUpdated.receipts!.at(-1)!;
    expect(overpayReceipt.prepayOverpayMinor).toBe(40000);

    // Deduct prepay on secondOrder
    state = reduceCrm(
      state,
      { type: "deductPrepay", actor: cs, orderId: secondOrder.id, date: today },
      today
    );
    expect(customerPrepayBalanceMinor(state, "sample-dealt")).toBe(0);
    const secondUpdated = state.orders.find(o => o.id === secondOrder.id)!;
    expect(orderFunds(secondUpdated).balance).toBe(10000);
    expect(secondUpdated.receipts!.at(-1)!.isPrepayDeduction).toBe(true);

    // Attempt to reject or void the original overpay receipt -> blocked
    expect(() =>
      reduceCrm(
        state,
        { type: "verifyReceipt", orderId: firstOrder.id, receiptId: overpayReceipt.id, status: "rejected", reason: "误点退回" },
        today
      )
    ).toThrow(PREPAY_CONSUMED_BLOCK_MESSAGE);
    expect(() =>
      reduceCrm(
        state,
        { type: "voidReceipt", actor: cs, orderId: firstOrder.id, receiptId: overpayReceipt.id, reason: "作废" },
        today
      )
    ).toThrow(PREPAY_CONSUMED_BLOCK_MESSAGE);
  });

  it("加工追加费用可绑定多件订单具体商品，随单赠品扣减并支持作废退回库存", () => {
    let state = createSeed(today);
    state = reduceCrm(
      state,
      {
        type: "addOrder",
        actor: cs,
        customerId: "sample-dealt",
        businessDate: today,
        channel: "live",
        materialCny: "1200.00",
        feeCny: "80.00",
        customerCurrency: "CNY",
        customerDue: "1280.00",
        materialRef: "M-GIFT-1",
        cardPhoto: "data:image/png;base64,iVBORw0KGgo=",
        items: [
          { kind: "material", materialRef: "A1", priceCny: "800.00", buyingFeeCny: "80.00" },
          { kind: "finished", materialRef: "B2", priceCny: "400.00", buyingFeeCny: "0.00" }
        ]
      },
      today
    );
    const order = state.orders.at(-1)!;
    const itemId = order.items![1].id!;

    state = reduceCrm(
      state,
      {
        type: "addOrderCharge",
        actor: cs,
        orderId: order.id,
        label: "18K金镶嵌加固",
        businessDate: today,
        amount: "200.00",
        itemId
      },
      today
    );
    expect(state.orderCharges!.at(-1)!.itemId).toBe(itemId);

    // 售后追加收费同步收款（溢缴多付立即转入客户预存余额）
    state = reduceCrm(
      state,
      {
        type: "addOrderCharge",
        actor: cs,
        orderId: order.id,
        label: "升级K金扣头",
        businessDate: today,
        amount: "200.00",
        syncPay: true,
        paidAmount: "350.00",
        channel: "微信收款",
        proofUrl: "data:image/png;base64,iVBORw0KGgo=",
        overpayToPrepay: true
      },
      today
    );
    expect(customerPrepayBalanceMinor(state, "sample-dealt")).toBe(15000);

    // 使用预存余额抵扣新售后收费（免传新截图与通道）
    state = reduceCrm(
      state,
      {
        type: "addOrderCharge",
        actor: cs,
        orderId: order.id,
        label: "证书加急工本",
        businessDate: today,
        amount: "100.00",
        syncPay: true,
        usePrepay: true
      },
      today
    );
    expect(customerPrepayBalanceMinor(state, "sample-dealt")).toBe(5000);
    expect(state.orders.find(o => o.id === order.id)!.receipts!.at(-1)!.isPrepayDeduction).toBe(true);

    // 未付场景取消勾选同步收款，仅保存售后应收
    const receiptCountBefore = state.orders.find(o => o.id === order.id)!.receipts!.length;
    state = reduceCrm(
      state,
      {
        type: "addOrderCharge",
        actor: cs,
        orderId: order.id,
        label: "待付刻字费",
        businessDate: today,
        amount: "60.00",
        syncPay: false
      },
      today
    );
    expect(state.orders.find(o => o.id === order.id)!.receipts!.length).toBe(receiptCountBefore);

    state = reduceCrm(
      state,
      {
        type: "addOrderGift",
        actor: cs,
        orderId: order.id,
        giftId: "gift-box-jade",
        qty: 2,
        businessDate: today
      },
      today
    );
    const giftRec = state.orderGifts!.at(-1)!;
    expect(giftRec.qty).toBe(2);
    expect(centsToYuan(giftRec.totalCostMinor)).toBe("30.00");

    state = reduceCrm(
      state,
      {
        type: "voidOrderGift",
        actor: cs,
        orderId: order.id,
        giftRecordId: giftRec.id,
        reason: "客户更换其他赠品"
      },
      today
    );
    expect(state.orderGifts!.at(-1)!.voidedAt).toBeTruthy();
  });
});
