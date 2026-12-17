export type WaterfallStepKind = "anchor" | "deduct";

export type WaterfallStep = {
  key: "turnover" | "material" | "afterSaleAndFee" | "ads" | "grossProfit" | "operating" | "netProfit";
  label: string;
  short: string;
  kind: WaterfallStepKind;
  start: number;
  end: number;
  delta: number;
  color: string;
  note: string;
};

export type WaterfallInput = {
  turnover: number;
  materialCost: number;
  afterSaleAndFee: number;
  adSpendCny: number;
  grossProfit: number;
  operatingCost: number;
  estimatedNetProfit: number;
  isTeamScoped: boolean;
  includesPayroll: boolean;
  missingMaterialCostCount?: number;
};

export function formatCompactYuan(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (abs >= 10000) {
    return `${sign}¥${(abs / 10000).toFixed(1)}万`;
  }
  return `${sign}¥${Math.round(abs).toLocaleString("zh-CN")}`;
}

export function niceAxisCeiling(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 100;
  const mag = Math.pow(10, Math.floor(Math.log10(max)));
  const mult = [1, 1.5, 2, 2.5, 4, 5, 8, 10].find((m) => m * mag >= max) ?? 10;
  return mult * mag;
}

export function buildWaterfallSteps(input: WaterfallInput): WaterfallStep[] {
  const afterMat = input.turnover - input.materialCost;
  const afterFee = afterMat - input.afterSaleAndFee;
  const gp = input.grossProfit;
  const net = input.estimatedNetProfit;

  const matNote = input.missingMaterialCostCount
    ? `白条价 / 库房结算价扣减（含待补本价 ${input.missingMaterialCostCount} 单）`
    : input.isTeamScoped
      ? "当前小组订单白条价 / 库房结算价"
      : "白条价 / 库房结算价扣减";

  const adNote = input.isTeamScoped
    ? "按全公司投流口径扣除（提醒：未按小组拆分）"
    : "全公司广告消耗按参考汇率折合人民币";

  const opNote = input.includesPayroll
    ? "日常运营 + 已核报销 + 当期已核定固定薪资"
    : input.isTeamScoped
      ? "全公司日常运营（房租/水电）+ 本组已核报销（不含待核工资）"
      : "已登记日常运营 + 已核报销（不含待核工资）";

  const netNote =
    net < 0
      ? "当前已低于 ¥0 零轴，建议重点复盘料本或投流占比"
      : "经营毛利扣除已录运营成本后的本期预估净利";

  return [
    {
      key: "turnover",
      label: "总业绩",
      short: "总业绩",
      kind: "anchor",
      start: 0,
      end: input.turnover,
      delta: input.turnover,
      color: "#0f766e",
      note: input.isTeamScoped ? "当前小组有效直播间开单与私推合计" : "直播间开单 + 客服私推有效成交合计"
    },
    {
      key: "material",
      label: "- 料子本钱",
      short: "- 料本",
      kind: "deduct",
      start: input.turnover,
      end: afterMat,
      delta: -input.materialCost,
      color: "#4e7c6f",
      note: matNote
    },
    {
      key: "afterSaleAndFee",
      label: "- 售后与扣点",
      short: "- 售后扣点",
      kind: "deduct",
      start: afterMat,
      end: afterFee,
      delta: -input.afterSaleAndFee,
      color: "#9a6f33",
      note: "订单售后公司成本 + 第三方收款手续费"
    },
    {
      key: "ads",
      label: "- 投流成本",
      short: input.isTeamScoped ? "- 投流(全公司)" : "- 投流成本",
      kind: "deduct",
      start: afterFee,
      end: gp,
      delta: -input.adSpendCny,
      color: "#c58a2e",
      note: adNote
    },
    {
      key: "grossProfit",
      label: "= 经营毛利",
      short: "= 经营毛利",
      kind: "anchor",
      start: 0,
      end: gp,
      delta: gp,
      color: gp >= 0 ? "#146c5c" : "#dc2626",
      note: "口径 A 经营毛利 = 总业绩 - 料本 - 售后扣点 - 投流"
    },
    {
      key: "operating",
      label: "- 运营成本",
      short: "- 运营成本",
      kind: "deduct",
      start: gp,
      end: net,
      delta: -input.operatingCost,
      color: "#59738c",
      note: opNote
    },
    {
      key: "netProfit",
      label: "= 预估净利",
      short: "= 预估净利",
      kind: "anchor",
      start: 0,
      end: net,
      delta: net,
      color: net >= 0 ? "#0e4a3d" : "#b91c1c",
      note: netNote
    }
  ];
}

export type WaterfallTick = {
  value: number;
  y: number;
  isZero: boolean;
};

export type WaterfallColumnLayout = {
  idx: number;
  step: WaterfallStep;
  cx: number;
  x: number;
  colLeft: number;
  colWidth: number;
  barW: number;
  top: number;
  barH: number;
  yStart: number;
  yEnd: number;
  connector: { x1: number; x2: number; y: number } | null;
  valLabel: string;
  textY: number;
  isNegativeValue: boolean;
  sharePct: number;
};

export type WaterfallLayout = {
  hasData: boolean;
  width: number;
  height: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  y0: number;
  ticks: WaterfallTick[];
  columns: WaterfallColumnLayout[];
};

export function buildWaterfallLayout(steps: WaterfallStep[], width = 760, height = 256): WaterfallLayout {
  const allVals = steps.flatMap((s) => [s.start, s.end, 0]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const padL = 68;
  const padR = 18;
  const padT = 28;
  const padB = rawMin < 0 ? 54 : 40;
  const innerW = Math.max(1, width - padL - padR);
  const innerH = Math.max(1, height - padT - padB);

  const hasData = steps.some((s) => Math.abs(s.delta) > 0.004 || Math.abs(s.end) > 0.004);
  const yMin = rawMin < 0 ? rawMin * 1.18 : 0;
  const yMax = rawMax > 0 ? rawMax * 1.12 : 100;
  const span = Math.max(1, yMax - yMin);
  const yAt = (v: number) => padT + ((yMax - v) / span) * innerH;
  const y0 = yAt(0);

  const rawTickValues = [0];
  if (rawMax > 0) {
    rawTickValues.push(Math.round(rawMax * 0.5), rawMax);
  }
  if (rawMin < 0) {
    rawTickValues.push(rawMin);
  }
  const ticks: WaterfallTick[] = [...new Set(rawTickValues)]
    .sort((a, b) => a - b)
    .map((val) => ({
      value: val,
      y: Number(yAt(val).toFixed(1)),
      isZero: val === 0
    }));

  const colW = innerW / Math.max(1, steps.length);
  const barW = Math.min(58, colW * 0.56);
  const turnoverBase = Math.max(0, steps[0]?.delta ?? 0);

  const columns: WaterfallColumnLayout[] = steps.map((step, idx) => {
    const cx = padL + colW * (idx + 0.5);
    const x = cx - barW / 2;
    const yStart = yAt(step.start);
    const yEnd = yAt(step.end);
    const top = Math.min(yStart, yEnd);
    const barH = Math.max(4, Math.abs(yEnd - yStart));

    let connector: WaterfallColumnLayout["connector"] = null;
    if (idx < steps.length - 1) {
      const nextCx = padL + colW * (idx + 1.5);
      connector = {
        x1: Number((cx + barW / 2).toFixed(1)),
        x2: Number((nextCx - barW / 2).toFixed(1)),
        y: Number(yEnd.toFixed(1))
      };
    }

    const valLabel =
      Math.abs(step.delta) < 0.005
        ? "¥0"
        : step.kind === "anchor"
          ? formatCompactYuan(step.delta)
          : `${step.delta < 0 ? "-" : "+"}${formatCompactYuan(Math.abs(step.delta))}`;

    const labelAbove = step.kind === "anchor" ? step.end >= 0 : step.delta >= 0;
    const textY = labelAbove ? Math.max(14, top - 7) : Math.min(height - 26, top + barH + 15);
    const sharePct = turnoverBase > 0 ? (Math.abs(step.delta) / turnoverBase) * 100 : 0;

    return {
      idx,
      step,
      cx: Number(cx.toFixed(1)),
      x: Number(x.toFixed(1)),
      colLeft: Number((cx - colW * 0.44).toFixed(1)),
      colWidth: Number((colW * 0.88).toFixed(1)),
      barW: Number(barW.toFixed(1)),
      top: Number(top.toFixed(1)),
      barH: Number(barH.toFixed(1)),
      yStart: Number(yStart.toFixed(1)),
      yEnd: Number(yEnd.toFixed(1)),
      connector,
      valLabel,
      textY: Number(textY.toFixed(1)),
      isNegativeValue: step.delta < 0 && step.kind === "anchor",
      sharePct
    };
  });

  return {
    hasData,
    width,
    height,
    padL,
    padR,
    padT,
    padB,
    y0: Number(y0.toFixed(1)),
    ticks,
    columns
  };
}

export type TrendMode = "perf-ads" | "perf-gp" | "cost-dual";
export type TrendChartStyle = "combo" | "line";

export type GapPoint = {
  idx: number;
  value: number;
};

export function buildGapLineSegments(values: (number | null)[]): GapPoint[][] {
  const segments: GapPoint[][] = [];
  let current: GapPoint[] = [];
  values.forEach((v, idx) => {
    if (v != null && Number.isFinite(v)) {
      current.push({ idx, value: v });
    } else if (current.length) {
      segments.push(current);
      current = [];
    }
  });
  if (current.length) segments.push(current);
  return segments;
}

export type AxisTick = {
  value: number;
  y: number;
  isZero: boolean;
};

export type DualAxisScales = {
  leftMin: number;
  leftMax: number;
  rightMax: number;
  leftTicks: AxisTick[];
  rightTicks: AxisTick[];
  yLeft: (v: number) => number;
  yRight: (v: number) => number;
};

export function buildDualAxisScales(
  leftValues: number[],
  rightValues: number[],
  dualAxis: boolean,
  padT: number,
  innerH: number
): DualAxisScales {
  const leftFinite = leftValues.filter((v) => Number.isFinite(v));
  const rightFinite = rightValues.filter((v) => Number.isFinite(v));

  const lMinRaw = Math.min(0, ...leftFinite);
  const lMaxRaw = Math.max(100, ...leftFinite);
  const leftMax = niceAxisCeiling(lMaxRaw * 1.08);
  const leftMin = lMinRaw < 0 ? -niceAxisCeiling(Math.abs(lMinRaw) * 1.15) : 0;
  const leftSpan = Math.max(1, leftMax - leftMin);
  const yLeft = (v: number) => padT + ((leftMax - v) / leftSpan) * innerH;

  const tickCount = 4;
  const leftTicks: AxisTick[] = [];
  for (let t = 0; t <= tickCount; t++) {
    const value = leftMin + (leftSpan * t) / tickCount;
    leftTicks.push({
      value,
      y: Number(yLeft(value).toFixed(1)),
      isZero: Math.abs(value) < 0.5
    });
  }

  const rMaxRaw = Math.max(100, ...rightFinite);
  const rightMax = niceAxisCeiling(rMaxRaw * 1.12);
  const yRight = (v: number) => padT + ((rightMax - v) / rightMax) * innerH;

  const rightTicks: AxisTick[] = [];
  if (dualAxis) {
    for (let t = 0; t <= tickCount; t++) {
      const value = (rightMax * t) / tickCount;
      rightTicks.push({
        value,
        y: Number(yRight(value).toFixed(1)),
        isZero: t === 0
      });
    }
  }

  return {
    leftMin,
    leftMax,
    rightMax,
    leftTicks,
    rightTicks,
    yLeft,
    yRight
  };
}

export function computeDayDerivedBadge(
  mode: TrendMode,
  values: { perf: number | null; gp: number | null; ads: number | null; ops: number | null }
): string | null {
  if (mode === "perf-ads") {
    if (values.ads == null) return "投流未填报（不估算 ROI）";
    if (values.ads === 0) return "当日无投流消耗";
    if (values.ads > 0 && values.perf != null) {
      if (values.perf > 0) {
        const feeRate = ((values.ads / values.perf) * 100).toFixed(1);
        const roi = (values.perf / values.ads).toFixed(2);
        return `当日费比 ${feeRate}% · ROI ${roi}`;
      }
      return "当日无有效开单";
    }
    return null;
  }

  if (mode === "perf-gp") {
    if (values.gp == null) return "当日暂无毛利记录";
    if (values.perf != null && values.perf > 0) {
      const margin = ((values.gp / values.perf) * 100).toFixed(1);
      return `当日毛利率 ${margin}%`;
    }
    return null;
  }

  if (values.ads == null && values.ops == null) {
    return "当日暂无成本记录";
  }
  const total = (values.ads ?? 0) + (values.ops ?? 0);
  const abs = Math.abs(total).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `当日成本合计 ${total < 0 ? `-¥${abs}` : `¥${abs}`}`;
}
