const { test } = require("node:test");
const assert = require("node:assert/strict");
const { apply } = require("./reimbursements.js");
const { build } = require("./boss-priority.js");

const today = "2026-12-02";

test("赠品批量采购报销：禁止客服本人提交，允许主管提交并计算单件成本，审核通过后标记入库且不计入 BOSS 营运费用", () => {
  const baseState = { claims: [], payments: [] };
  const dummyProof = "data:image/png;base64,iVBORw0KGgo=";
  const ctxBase = {
    today,
    actor: "演示客服",
    actorId: "cs-1",
    expenses: [],
    teams: [{ id: "t1", name: "测试组" }],
    orders: [],
    liveRooms: [],
    references: [],
    id: "claim-1",
    now: `${today}T08:00:00.000Z`
  };

  assert.throws(
    () =>
      apply(
        baseState,
        {
          action: "create",
          requestKey: "rk-cs",
          claimType: "gift_purchase",
          giftName: "高档锦盒",
          giftQty: 10,
          amount: "150.00",
          expenseDate: today,
          proofs: [dummyProof]
        },
        { ...ctxBase, role: "cs" }
      ),
    /客服主管或财务/
  );

  const afterCreate = apply(
    baseState,
    {
      action: "create",
      requestKey: "rk-sup",
      claimType: "gift_purchase",
      giftName: "高档锦盒",
      giftQty: 10,
      category: "purchase",
      amount: "150.00",
      expenseDate: today,
      proofs: [dummyProof]
    },
    { ...ctxBase, role: "cs_supervisor", actor: "演示主管" }
  );

  assert.equal(afterCreate.claims.length, 1);
  assert.equal(afterCreate.claims[0].claimType, "gift_purchase");
  assert.equal(afterCreate.claims[0].giftName, "高档锦盒");
  assert.equal(afterCreate.claims[0].giftQty, 10);
  assert.equal(afterCreate.claims[0].giftUnitCost, "15.00");
  assert.equal(afterCreate.claims[0].stage, "finance");

  const afterReview = apply(
    afterCreate,
    {
      action: "review",
      id: "claim-1",
      version: 1,
      decision: "approved",
      reason: "核对无误入库"
    },
    { ...ctxBase, role: "finance", actor: "演示财务" }
  );
  assert.equal(afterReview.claims[0].status, "approved");
  assert.equal(afterReview.claims[0].giftStocked, true);

  // 口径 2：gift_purchase 不计入 BOSS 营运成本；只有实际发出的 orderExpenses(category='gift') 扣减毛利
  const boss = build({
    from: today,
    to: today,
    orders: [{ id: "o1", date: today, room: "overseas-one", employeeId: "a", amount: "1000.00", materialCost: "500.00", channel: "live" }],
    people: [{ id: "a", name: "客服", room: "overseas-one", team: "秋菊组" }],
    reimbursements: afterReview.claims.map(c => ({ id: c.id, date: c.expenseDate, amount: c.amount, status: c.status, claimType: c.claimType, postedExpenseId: c.postedExpenseId })),
    orderExpenses: [{ orderId: "o1", date: today, category: "gift", amount: "30.00", room: "overseas-one", channel: "live" }]
  });

  // 营运成本不计入 150.00 赠品采购
  assert.equal(boss.expenses.recordedSubtotal, "0.00");
  // 毛利 = 1000 - 500 - 30(赠品出库) = 470.00
  assert.equal(boss.grossProfit.amount, "470.00");
});
