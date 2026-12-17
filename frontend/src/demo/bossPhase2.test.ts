import { describe, expect, it } from "vitest";
import {
  buildDualAxisScales,
  buildGapLineSegments,
  buildWaterfallLayout,
  buildWaterfallSteps,
  computeDayDerivedBadge,
  formatCompactYuan,
  niceAxisCeiling
} from "./bossPhase2";

describe("bossPhase2", () => {
  it("formats compact yuan and computes nice axis ceilings", () => {
    expect(formatCompactYuan(0)).toBe("¥0");
    expect(formatCompactYuan(3820)).toBe("¥3,820");
    expect(formatCompactYuan(15800)).toBe("¥1.6万");
    expect(formatCompactYuan(-7270)).toBe("-¥7,270");
    expect(formatCompactYuan(-24500)).toBe("-¥2.5万");

    expect(niceAxisCeiling(0)).toBe(100);
    expect(niceAxisCeiling(3820)).toBe(4000);
    expect(niceAxisCeiling(68400)).toBe(80000);
  });

  it("builds waterfall steps and layout for positive profit and negative loss crossing zero", () => {
    const posSteps = buildWaterfallSteps({
      turnover: 958400,
      materialCost: 428600,
      afterSaleAndFee: 45600,
      adSpendCny: 69240,
      grossProfit: 414960,
      operatingCost: 62800,
      estimatedNetProfit: 352160,
      isTeamScoped: false,
      includesPayroll: false
    });
    expect(posSteps).toHaveLength(7);
    expect(posSteps[0]).toMatchObject({ key: "turnover", start: 0, end: 958400 });
    expect(posSteps[4]).toMatchObject({ key: "grossProfit", start: 0, end: 414960, color: "#146c5c" });
    expect(posSteps[6]).toMatchObject({ key: "netProfit", start: 0, end: 352160, color: "#0e4a3d" });

    const posLayout = buildWaterfallLayout(posSteps);
    expect(posLayout.hasData).toBe(true);
    expect(posLayout.ticks.some((t) => t.isZero)).toBe(true);
    expect(posLayout.columns).toHaveLength(7);
    expect(posLayout.columns[6].connector).toBeNull();
    expect(posLayout.columns[0].connector).not.toBeNull();

    // Negative net profit crossing zero baseline
    const lossSteps = buildWaterfallSteps({
      turnover: 74200,
      materialCost: 46800,
      afterSaleAndFee: 7600,
      adSpendCny: 18650,
      grossProfit: 1150,
      operatingCost: 8420,
      estimatedNetProfit: -7270,
      isTeamScoped: true,
      includesPayroll: false,
      missingMaterialCostCount: 2
    });
    expect(lossSteps[1].note).toContain("待补本价 2 单");
    expect(lossSteps[3].short).toBe("- 投流(全公司)");
    expect(lossSteps[6]).toMatchObject({
      key: "netProfit",
      end: -7270,
      color: "#b91c1c"
    });

    const lossLayout = buildWaterfallLayout(lossSteps);
    expect(lossLayout.hasData).toBe(true);
    expect(lossLayout.ticks.some((t) => t.value < 0)).toBe(true);
    const netCol = lossLayout.columns[6];
    expect(netCol.isNegativeValue).toBe(true);
    // Negative anchor bar starts at y0 and extends downward (textY placed below bar)
    expect(netCol.top).toBe(lossLayout.y0);
    expect(netCol.textY).toBeGreaterThan(netCol.top + netCol.barH);

    // All-zero state reports hasData = false cleanly
    const zeroLayout = buildWaterfallLayout(
      buildWaterfallSteps({
        turnover: 0,
        materialCost: 0,
        afterSaleAndFee: 0,
        adSpendCny: 0,
        grossProfit: 0,
        operatingCost: 0,
        estimatedNetProfit: 0,
        isTeamScoped: false,
        includesPayroll: false
      })
    );
    expect(zeroLayout.hasData).toBe(false);
  });

  it("splits line segments strictly on null gaps without interpolation", () => {
    expect(buildGapLineSegments([null, null])).toEqual([]);
    expect(buildGapLineSegments([100])).toEqual([[{ idx: 0, value: 100 }]]);
    expect(buildGapLineSegments([100, 200, null, -50, 120, null])).toEqual([
      [
        { idx: 0, value: 100 },
        { idx: 1, value: 200 }
      ],
      [
        { idx: 3, value: -50 },
        { idx: 4, value: 120 }
      ]
    ]);
  });

  it("computes dual-axis scales including negative floor when left axis has losses", () => {
    const dual = buildDualAxisScales([52000, 68000], [3800, 5200], true, 18, 196);
    expect(dual.leftMin).toBe(0);
    expect(dual.leftMax).toBeGreaterThanOrEqual(68000);
    expect(dual.rightMax).toBeGreaterThanOrEqual(5200);
    expect(dual.leftTicks).toHaveLength(5);
    expect(dual.rightTicks).toHaveLength(5);

    const negLeft = buildDualAxisScales([24000, -3200], [], false, 18, 196);
    expect(negLeft.leftMin).toBeLessThan(0);
    expect(negLeft.rightTicks).toHaveLength(0);
  });

  it("formats derived daily metrics for all three trend modes", () => {
    expect(computeDayDerivedBadge("perf-ads", { perf: 40000, gp: null, ads: 4000, ops: null })).toBe(
      "当日费比 10.0% · ROI 10.00"
    );
    expect(computeDayDerivedBadge("perf-ads", { perf: 40000, gp: null, ads: null, ops: null })).toBe(
      "投流未填报（不估算 ROI）"
    );
    expect(computeDayDerivedBadge("perf-ads", { perf: 40000, gp: null, ads: 0, ops: null })).toBe(
      "当日无投流消耗"
    );
    expect(computeDayDerivedBadge("perf-gp", { perf: 50000, gp: 20000, ads: null, ops: null })).toBe(
      "当日毛利率 40.0%"
    );
    expect(computeDayDerivedBadge("cost-dual", { perf: null, gp: null, ads: 3000, ops: 1500 })).toBe(
      "当日成本合计 ¥4,500.00"
    );
    expect(computeDayDerivedBadge("cost-dual", { perf: null, gp: null, ads: null, ops: null })).toBe(
      "当日暂无成本记录"
    );
  });
});
