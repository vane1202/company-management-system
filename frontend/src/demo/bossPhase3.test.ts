import { describe, expect, it } from "vitest";
import type { BossPriorityData } from "./BossPriority";
import {
  DEFAULT_BOSS_ALERT_CONFIG,
  evaluateBossAlerts,
  formatBossDayReview,
  formatBossWechatBriefing,
  type BossDayDetailData
} from "./bossPhase3";

const samplePriority: BossPriorityData = {
  version: "boss-priority/v1",
  period: { from: "2026-12-10", to: "2026-12-16" },
  teamBreakdown: [
    {
      id: "t1",
      name: "客服一组",
      isActive: true,
      orderCount: 10,
      liveTurnover: "80000.00",
      privateTurnover: "20000.00",
      turnover: "100000.00",
      fans: 80,
      spendCny: "52000.00",
      grossProfit: "48000.00",
      grossMargin: 48
    }
  ],
  performance: {
    live: "80000.00",
    private: "20000.00",
    total: "100000.00",
    count: 10,
    privateShare: 20,
    afterSales: "500.00",
    avgOrder: "10000.00"
  },
  grossProfit: {
    amount: "36000.00",
    margin: 36,
    materialCost: "50000.00",
    afterSaleCost: "1000.00",
    thirdPartyFee: "500.00",
    adSpendUsd: "1726.52",
    adSpendCny: "12500.00",
    missingMaterialCostCount: 2
  },
  acquisition: {
    totalFans: 80,
    effectiveFans: 52,
    costPerEffectiveFanCny: "240.38"
  },
  structure: {
    estimatedNetProfit: "28000.00",
    netMargin: 28,
    includesPayroll: false,
    items: []
  },
  attention: {
    pendingPaymentVerifications: 12,
    missingMaterialCostOrders: 2,
    pendingExpensesAndWarehouse: 1
  },
  days: [],
  trend: [
    { date: "2026-12-15", total: "20000.00", grossProfit: "3800.00", adSpendCny: "3600.00", operatingCost: "2000.00" },
    { date: "2026-12-16", total: "80000.00", grossProfit: "32200.00", adSpendCny: "8900.00", operatingCost: "6000.00" }
  ],
  rooms: [],
  expenses: {
    registered: "8000.00",
    recordedSubtotal: "8000.00",
    status: "incomplete",
    categories: [],
    records: []
  },
  definitions: { performance: "", fans: "", expenses: "" }
};

describe("bossPhase3", () => {
  it("evaluates alert rules reactively against daily trend & attention counts", () => {
    // 12-15 has feeRate = 18.0% (>15%), margin = 19.0% (<25%), pendingPay = 12 (>=10), missingCost = 2 (<3)
    const initial = evaluateBossAlerts(DEFAULT_BOSS_ALERT_CONFIG, samplePriority);
    expect(initial.triggered.map((a) => a.key)).toEqual(["feeRate", "minMargin", "pendingPay"]);
    expect(initial.alertDates.has("2026-12-15")).toBe(true);
    expect(initial.alertDates.has("2026-12-16")).toBe(false);

    // Adjusting feeRate threshold to 20% and disabling minMargin updates triggered list immediately
    const relaxed = evaluateBossAlerts(
      {
        ...DEFAULT_BOSS_ALERT_CONFIG,
        rules: {
          ...DEFAULT_BOSS_ALERT_CONFIG.rules,
          feeRate: { enabled: true, threshold: 20 },
          minMargin: { enabled: false, threshold: 25 },
          missingCost: { enabled: true, threshold: 2 }
        }
      },
      samplePriority
    );
    expect(relaxed.triggered.map((a) => a.key)).toEqual(["missingCost", "pendingPay"]);
    expect(relaxed.alertDates.size).toBe(0);
  });

  it("formats all 3 WeChat briefing templates and masks profit/cost when maskProfit is true", () => {
    const evalRes = evaluateBossAlerts(DEFAULT_BOSS_ALERT_CONFIG, samplePriority);

    const fullUnmasked = formatBossWechatBriefing({
      template: "full",
      priorityData: samplePriority,
      period: { from: "2026-12-10", to: "2026-12-16" },
      scopeLabel: "全公司",
      cashReceived: "¥60,000.00",
      cashPending: "¥10,000.00",
      cashUnpaid: "¥30,000.00",
      evaluatedAlerts: evalRes.triggered,
      includeTeams: true,
      includeAlerts: true,
      maskProfit: false
    });
    expect(fullUnmasked).toContain("¥100,000.00");
    expect(fullUnmasked).toContain("经营毛利：¥36,000.00");
    expect(fullUnmasked).toContain("预估净利：¥28,000.00");
    expect(fullUnmasked).toContain("客服一组");

    const fullMasked = formatBossWechatBriefing({
      template: "full",
      priorityData: samplePriority,
      period: { from: "2026-12-10", to: "2026-12-16" },
      scopeLabel: "全公司",
      cashReceived: "¥60,000.00",
      cashPending: "¥10,000.00",
      cashUnpaid: "¥30,000.00",
      evaluatedAlerts: evalRes.triggered,
      includeTeams: true,
      includeAlerts: true,
      maskProfit: true
    });
    expect(fullMasked).toContain("已按业务群口径脱敏隐藏");
    expect(fullMasked).not.toContain("36,000.00");
    expect(fullMasked).not.toContain("28,000.00");
    expect(fullMasked).not.toContain("48,000.00");

    const briefMasked = formatBossWechatBriefing({
      template: "brief",
      priorityData: samplePriority,
      period: { from: "2026-12-16", to: "2026-12-16" },
      scopeLabel: "全公司",
      cashReceived: "¥60,000.00",
      cashPending: "¥10,000.00",
      cashUnpaid: "¥30,000.00",
      evaluatedAlerts: evalRes.triggered,
      includeTeams: false,
      includeAlerts: true,
      maskProfit: true
    });
    expect(briefMasked).toContain("BOSS 经营速报");
    expect(briefMasked).not.toContain("36,000.00");

    const actionText = formatBossWechatBriefing({
      template: "action",
      priorityData: samplePriority,
      period: { from: "2026-12-10", to: "2026-12-16" },
      scopeLabel: "全公司",
      cashReceived: "¥60,000.00",
      cashPending: "¥10,000.00",
      cashUnpaid: "¥30,000.00",
      evaluatedAlerts: evalRes.triggered,
      includeTeams: true,
      includeAlerts: true,
      maskProfit: false
    });
    expect(actionText).toContain("待补本价订单 2 单");
    expect(actionText).toContain("待财务确认收款 12 笔");
  });

  it("formats single-day review text highlighting missing material cost and thin-margin orders", () => {
    const detail: BossDayDetailData = {
      version: "boss-day-detail/v1",
      date: "2026-12-15",
      isTeamScoped: false,
      summary: {
        total: "26200.00",
        grossProfit: "5030.00",
        grossMargin: 19.2,
        adSpendUsd: "665.00",
        adSpendCny: "4820.00",
        feeRate: 18.4,
        roi: 5.44,
        operatingCost: "4250.00",
        orderCount: 2,
        missingMaterialCostCount: 1
      },
      orders: [
        {
          id: "o1",
          orderRef: "ST-1215-03",
          customerLabel: "李小姐",
          channel: "private",
          roomName: "客服私推",
          teamName: "客服一组",
          operatorName: "小伦",
          amount: "8600.00",
          materialCost: null,
          afterSaleCost: "0.00",
          grossProfit: null,
          grossMargin: null,
          missingMaterialCost: true
        },
        {
          id: "o2",
          orderRef: "LZ-1215-08",
          customerLabel: "张总",
          channel: "live",
          roomName: "二号直播间",
          teamName: "客服二组",
          operatorName: "阿杰",
          amount: "11800.00",
          materialCost: "8900.00",
          afterSaleCost: "1240.00",
          grossProfit: "1660.00",
          grossMargin: 14.1,
          missingMaterialCost: false
        }
      ],
      ads: [],
      opsRecords: []
    };

    const text = formatBossDayReview(detail);
    expect(text).toContain("2026-12-15 单日经营复盘");
    expect(text).toContain("ST-1215-03");
    expect(text).toContain("待补本价");
    expect(text).toContain("LZ-1215-08");
    expect(text).toContain("薄利 14.1%");
  });
});
