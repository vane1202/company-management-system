import { describe, expect, it } from "vitest";
import { centsToYuan, createSeed, customerStatus, customerTags, ensureTeamSamples, nextDemoOrderRef, normalizeCrmState, officialInvalidCustomers, orderFunds, personalPerformance, reduceCrm, resolveDemoOrderRefPrefix, type CrmActor, type CrmOrder } from "./customerCrm";
import { demoOrderDailyReport } from "./csDailyReportDemo";

const today = "2026-11-14";
const cs: CrmActor = { role: "cs", employeeId: "demo-cs-a", employeeName: "演示客服甲", teamIds: ["demo-team-a"] };
const supervisor: CrmActor = { role: "cs_supervisor", employeeId: "demo-supervisor", employeeName: "演示客服主管", teamIds: ["demo-team-a", "registered-team-qiuju"] };

describe("客资标签与无效复核", () => {
  it("待复核仍算有效，确认后才进入无效池，退回和恢复不删除订单", () => {
    const seed = createSeed(today);
    const pending = seed.customers.find(customer => customer.name.includes("待复核"))!;
    expect(customerStatus(seed, pending)).toBe("valid");
    expect(customerTags(seed, pending)).toContain("待复核");
    expect(officialInvalidCustomers(seed).map(customer => customer.id)).not.toContain(pending.id);
    const approved = reduceCrm(seed, { type: "reviewInvalid", actor: supervisor, reviewId: "sample-r1", decision: "approve", note: "" }, today);
    expect(customerStatus(approved, pending)).toBe("invalid");
    expect(officialInvalidCustomers(approved).some(customer => customer.id === pending.id)).toBe(true);
    const rejected = reduceCrm(seed, { type: "reviewInvalid", actor: supervisor, reviewId: "sample-r1", decision: "reject", note: "仍可继续聊需求" }, today);
    expect(customerStatus(rejected, pending)).toBe("valid");
    expect(customerTags(rejected, pending)).toContain("尝试沟通");
    expect(rejected.orders).toHaveLength(seed.orders.length);
    const restored = reduceCrm(seed, { type: "reviewInvalid", actor: supervisor, reviewId: "sample-r2", decision: "restore", note: "客户后来可以用中文沟通" }, today);
    const invalid = seed.customers.find(customer => customer.id === "sample-invalid")!;
    expect(customerStatus(restored, invalid)).toBe("dealt");
    expect(restored.orders.some(order => order.customerId === invalid.id)).toBe(true);
  });

  it("有效订单超过两笔才标复购，跑单和售后都不增加订单数", () => {
    const seed = createSeed(today);
    const repeat = seed.customers.find(customer => customer.id === "sample-repeat")!;
    expect(customerTags(seed, repeat)).toEqual(["已成交", "A档", "复购"]);
    const dealt = seed.customers.find(customer => customer.id === "sample-dealt")!;
    expect(customerTags(seed, dealt)).not.toContain("复购");
  });

  it("个人业绩按经办客服保留，私推只计料价，跑单回冲", () => {
    const seed = createSeed(today);
    const result = personalPerformance(seed, "demo-cs-a");
    expect(centsToYuan(result.liveCents)).toBe("7238.00");
    expect(result.liveCount).toBe(6);
    expect(centsToYuan(result.privateCents)).toBe("600.00");
    expect(result.privateCount).toBe(1);
    expect(centsToYuan(result.totalCents)).toBe("7838.00");
    const moved = { ...seed, customers: seed.customers.map(customer => customer.id === "sample-private" ? { ...customer, employeeId: "other", employeeName: "后来的客服" } : customer) };
    expect(personalPerformance(moved, "demo-cs-a").privateCount).toBe(1);
    expect(personalPerformance(moved, "other").privateCount).toBe(0);
  });

  it("预设无效原因直接生效，其他原因须提交主管复核，主管以外不能复核", () => {
    const seed = createSeed(today);
    const target = seed.customers.find(customer => customer.id === "sample-valid")!;
    const preset = reduceCrm(seed, { type: "requestInvalid", actor: cs, customerId: target.id, reason: "obscene", note: "色粉骚扰" }, today);
    expect(customerStatus(preset, target)).toBe("invalid");
    const requested = reduceCrm(seed, { type: "requestInvalid", actor: cs, customerId: target.id, reason: "custom", note: "同行套价广告号" }, today);
    expect(customerStatus(requested, target)).toBe("valid");
    expect(() => reduceCrm(requested, { type: "reviewInvalid", actor: cs, reviewId: requested.reviews.at(-1)!.id, decision: "approve", note: "" }, today)).toThrow("只有客服主管");
    expect(() => reduceCrm(seed, { type: "addOrder", actor: cs, customerId: target.id, businessDate: today, channel: "private", materialCny: "980", feeCny: "98" }, today)).toThrow("不收代购费");
  });

  it("真实名册只补充一次演练样本", () => {
    const once = ensureTeamSamples(createSeed(today), today, { teamId: "registered-team-qiuju", teamName: "秋菊组", personId: "registered-ronghui", personName: "荣慧", accountId: "registered-wa" });
    const twice = ensureTeamSamples(once, today, { teamId: "registered-team-qiuju", teamName: "秋菊组", personId: "registered-ronghui", personName: "荣慧", accountId: "registered-wa" });
    expect(twice).toBe(once);
    expect(once.customers.filter(customer => customer.employeeName === "荣慧")).toHaveLength(6);
  });
});

describe("下粉广告户ID", () => {
  it("新客户保留登记当时的文本，旧档案没有该字段时显示来源待补", () => {
    const seed = createSeed(today);
    expect(seed.customers.every(customer => customer.adAccountId === "")).toBe(true);
    const saved = reduceCrm(seed, { type: "registerLeads", leads: [{ name: "新客户", accountId: "demo-account-a", employeeId: "demo-cs-a", employeeName: "演示客服甲", teamId: "demo-team-a", teamName: "演示一组", source: "演示主页", adAccountId: "01871", createdOn: today, need: "手镯", contact: "replied", invalidReason: "", invalidNote: "" }] }, today);
    expect(saved.customers.at(-1)?.adAccountId).toBe("01871");
    const legacy = normalizeCrmState({ ...seed, customers: seed.customers.map(customer => { const { adAccountId: _removed, ...rest } = customer; return rest as typeof customer; }) });
    expect(legacy.customers[0].adAccountId).toBe("");
    expect(() => reduceCrm(seed, { type: "registerLeads", leads: [{ name: "坏编号", accountId: "demo-account-a", employeeId: "demo-cs-a", employeeName: "演示客服甲", teamId: "demo-team-a", teamName: "演示一组", source: "演示主页", adAccountId: "18.71", createdOn: today, need: "", contact: "", invalidReason: "", invalidNote: "" }] }, today)).toThrow(/数字/);
  });
});

describe("新订单编号生成规则与历史单号兼容", () => {
  const orderDay = "2026-12-08";

  it("同日直播间与客服私推分别按 ZBJ-YYYYMMDD-001 / ST-YYYYMMDD-001 独立递增，超过999自动顺延", () => {
    expect(resolveDemoOrderRefPrefix("live")).toBe("ZBJ");
    expect(resolveDemoOrderRefPrefix("private")).toBe("ST");
    expect(resolveDemoOrderRefPrefix("other")).toBe("ORD");

    let state = createSeed(orderDay);
    state = reduceCrm(state, {
      type: "addOrder", actor: cs, customerId: "sample-valid", businessDate: orderDay,
      channel: "live", materialCny: "1000", feeCny: "100"
    }, orderDay);
    expect(state.orders.at(-1)?.id).toBe("ZBJ-20261208-001");

    state = reduceCrm(state, {
      type: "addOrder", actor: cs, customerId: "sample-valid", businessDate: orderDay,
      channel: "live", materialCny: "500", feeCny: "50"
    }, orderDay);
    expect(state.orders.at(-1)?.id).toBe("ZBJ-20261208-002");

    state = reduceCrm(state, {
      type: "addOrder", actor: cs, customerId: "sample-valid", businessDate: orderDay,
      channel: "private", materialCny: "600", feeCny: "0"
    }, orderDay);
    expect(state.orders.at(-1)?.id).toBe("ST-20261208-001");

    // 超过 999 自动顺延为 1000 不截断
    const seeded999: CrmOrder = {
      ...state.orders.at(-1)!,
      id: "ZBJ-20261208-999",
      channel: "live"
    };
    state = { ...state, orders: [...state.orders, seeded999] };
    expect(nextDemoOrderRef(state, "live", orderDay, orderDay)).toBe("ZBJ-20261208-1000");
    expect(nextDemoOrderRef(state, "unknown", orderDay, orderDay)).toBe("ORD-20261208-001");
  });

  it("定金转单新建目标订单同步按新规则生成，且历史 ORD-/IMP- 订单向后兼容", () => {
    const seed = createSeed(orderDay);
    const legacyOrd: CrmOrder = {
      id: "ORD-20261101-001", customerId: "sample-dealt", employeeId: cs.employeeId, employeeName: cs.employeeName,
      businessDate: "2026-11-01", channel: "live", materialCents: 120000, feeCents: 12000, cancelled: false,
      receipts: [{ id: "leg-r1", date: "2026-11-01", amountMinor: 50000, purpose: "deposit", channel: "账户A", reference: "R1", reportedBy: cs.employeeName, verifyStatus: "confirmed", verifiedOn: "2026-11-01" }]
    };
    const legacyImp: CrmOrder = {
      id: "IMP-20261102-003", customerId: "sample-dealt", employeeId: cs.employeeId, employeeName: cs.employeeName,
      businessDate: "2026-11-02", channel: "private", materialCents: 80000, feeCents: 0, cancelled: false, receipts: []
    };
    let state = { ...seed, orders: [...seed.orders, legacyOrd, legacyImp] };
    state = reduceCrm(state, {
      type: "transferOrder",
      actor: cs,
      orderId: legacyOrd.id,
      requestKey: "req-transfer-new-rule",
      reason: "换购新直播间料子",
      target: { draft: { businessDate: orderDay, channel: "live", materialCny: "1500", feeCny: "150" } }
    }, orderDay);

    const transferred = state.orders.at(-1)!;
    expect(transferred.id).toBe("ZBJ-20261208-001");
    expect(orderFunds(transferred).carried).toBe(50000);
    expect(state.orders.some(o => o.id === "ORD-20261101-001")).toBe(true);
    expect(state.orders.some(o => o.id === "IMP-20261102-003")).toBe(true);
    expect(demoOrderDailyReport(orderDay, false, cs, state)).toContain("单号：ZBJ-20261208-001");
    expect(demoOrderDailyReport("2026-11-01", false, cs, state)).toContain("单号：ORD-20261101-001");
  });
});
