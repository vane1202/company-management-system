import { describe, expect, it } from "vitest";
import { formatDealReport, formatFanReport, type DealReportRow } from "./csDailyReport";

describe("客服微信群日报", () => {
  it("区分确认零进粉、未打卡与有客资，并按真实竖排输出无效原因", () => {
    expect(formatFanReport("2026-12-04", "客服甲（Messenger·尾号0088）", [], true)).toBe(
      "【加粉日报】26.12.04\n客服：客服甲（Messenger·尾号0088）\n汇总：今日零进粉（已打卡确认）"
    );
    expect(formatFanReport("2026-12-04", "客服甲", [], false)).toContain("未打卡");
    expect(formatFanReport("2026-12-04", "客服甲", [
      { customer: "甲", source: "Messenger", progress: "已明确需求", need: "手镯", tier: "A档" },
      { customer: "乙", source: "", progress: "待沟通", invalid: "误点咨询" }
    ], true)).toContain("新增 2 人（有效 1 · 无效 1）\n\n1.日期：26.12.04\n客户：甲\n来源：Messenger\n进度：已明确需求\n需求：手镯\n档位：A档\n\n2.日期：26.12.04\n客户：乙\n来源：待补\n状态：无效粉（误点咨询）");
  });

  it("保留原币、部分付款与发货日期，并区分售后收费和成本", () => {
    const row: DealReportRow = {
      orderRef: "CS-DEMO-01", persona: "演示主页", operator: "客服甲", customer: "客户甲", sale: 130000, fee: 68000,
      materialCost: 50000, paid: 20000, balance: 8000, currency: "USD",
      payments: [{ channel: "银行转账", date: "2026-12-04" }], channel: "直播间", shippedOn: "2026-12-05",
      costs: [{ label: "运费", minor: 5000 }, { label: "赠品·包装", minor: 1000 }],
      charges: [{ label: "雕刻", minor: 9000 }]
    };
    const full = formatDealReport("2026-12-04", [row], true);
    expect(full).toContain("卖价：1,300+680元\n本价：500元\n实收：已付200 USD（待补80 USD）\n付款方式：银行转账\n付款日期：26.12.04");
    expect(full).toContain("发货日期：12.05\n售后收费·雕刻：90 USD\n运费：50元\n赠品·包装：10元\n成本合计：560元");
    expect(formatDealReport("2026-12-04", [row], false)).not.toMatch(/售后收费|运费|成本合计/);
  });
});
