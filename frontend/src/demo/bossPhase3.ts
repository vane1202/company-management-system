import type { BossPriorityData } from "./BossPriority";

export type BossAlertRuleKey = "feeRate" | "minMargin" | "missingCost" | "pendingPay";
export type WechatBriefTemplate = "full" | "brief" | "action";

export type BossAlertConfig = {
  version: number;
  rules: Record<BossAlertRuleKey, { enabled: boolean; threshold: number }>;
  schedule: {
    enabled: boolean;
    time: string;
    template: WechatBriefTemplate;
    channelLabel: string;
  };
  hasWebhook: boolean;
  webhookProvider: "wecom" | "feishu" | "none";
  maskedWebhookUrl: string;
};

export type BossDayDetailOrder = {
  id: string;
  orderRef: string;
  customerLabel: string;
  channel: "live" | "private";
  roomName: string;
  teamName: string;
  operatorName: string;
  amount: string;
  materialCost: string | null;
  afterSaleCost: string;
  grossProfit: string | null;
  grossMargin: number | null;
  missingMaterialCost: boolean;
};

export type BossDayDetailAd = {
  id: string;
  platform: string;
  adAccountRef: string;
  personaName: string;
  spendUsd: string;
  spendCny: string;
  consultCount: number | null;
  cplUsd: string | null;
  balanceUsd: string | null;
};

export type BossDayDetailOpsRecord = {
  id: string;
  kind: "daily" | "reimbursement";
  categoryLabel: string;
  purpose: string;
  operator: string;
  proof: string;
  amount: string;
  scope: "company" | "team";
};

export type BossDayDetailData = {
  version: string;
  date: string;
  isTeamScoped: boolean;
  summary: {
    total: string;
    grossProfit: string;
    grossMargin: number;
    adSpendUsd: string;
    adSpendCny: string;
    feeRate: number;
    roi: number | null;
    operatingCost: string;
    orderCount: number;
    missingMaterialCostCount: number;
  };
  orders: BossDayDetailOrder[];
  ads: BossDayDetailAd[];
  opsRecords: BossDayDetailOpsRecord[];
};

export type EvaluatedBossAlert = {
  key: BossAlertRuleKey;
  label: string;
  triggered: boolean;
  currentText: string;
  thresholdText: string;
  pillText: string;
  severity: "alert" | "warn";
  targetDate?: string;
  targetTab: "orders" | "ads" | "ops";
  targetFilter?: "all" | "anomaly";
};

export const bossDayDetailApi =
  import.meta.env.MODE === "demo" ? "/api/demo/boss-day-detail" : "/api/dashboard/boss-day-detail";

export const bossAlertsApi =
  import.meta.env.MODE === "demo" ? "/api/demo/boss-alerts" : "/api/dashboard/boss-alerts";

export const DEFAULT_BOSS_ALERT_CONFIG: BossAlertConfig = {
  version: 0,
  rules: {
    feeRate: { enabled: true, threshold: 15 },
    minMargin: { enabled: true, threshold: 25 },
    missingCost: { enabled: true, threshold: 3 },
    pendingPay: { enabled: true, threshold: 10 }
  },
  schedule: {
    enabled: false,
    time: "22:00",
    template: "full",
    channelLabel: "企业微信 · 管理层群"
  },
  hasWebhook: false,
  webhookProvider: "none",
  maskedWebhookUrl: ""
};

function fmtYuan(val: string | number | null | undefined): string {
  if (val == null || val === "") return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return n < 0 ? `-¥${abs}` : `¥${abs}`;
}

export function evaluateBossAlerts(
  config: BossAlertConfig,
  priorityData: BossPriorityData | null
): {
  items: EvaluatedBossAlert[];
  triggered: EvaluatedBossAlert[];
  alertDates: Set<string>;
} {
  const trendRows = priorityData?.trend ?? [];
  const totalPerf = Number(priorityData?.performance?.total || 0);
  const periodAdCny = Number(priorityData?.grossProfit?.adSpendCny || 0);

  // 1. Max single-day ad fee rate
  let maxFeeRate = totalPerf > 0 ? (periodAdCny / totalPerf) * 100 : 0;
  let maxFeeDate: string | undefined = priorityData?.period?.to;
  let foundDailyFee = false;
  for (const row of trendRows) {
    const t = Number(row.total || 0);
    const a = row.adSpendCny != null ? Number(row.adSpendCny) : NaN;
    if (t > 0 && Number.isFinite(a)) {
      const rate = (a / t) * 100;
      if (!foundDailyFee || rate > maxFeeRate) {
        maxFeeRate = rate;
        maxFeeDate = row.date;
        foundDailyFee = true;
      }
    }
  }
  const feeThreshold = config.rules.feeRate.threshold;
  const feeTriggered =
    config.rules.feeRate.enabled &&
    (foundDailyFee || totalPerf > 0) &&
    maxFeeRate > feeThreshold;

  // 2. Min single-day gross margin
  let minMargin = priorityData?.grossProfit?.margin ?? 0;
  let minMarginDate: string | undefined = priorityData?.period?.to;
  let foundDailyMargin = false;
  for (const row of trendRows) {
    const t = Number(row.total || 0);
    const gp = row.grossProfit != null ? Number(row.grossProfit) : NaN;
    if (t > 0 && Number.isFinite(gp)) {
      const margin = (gp / t) * 100;
      if (!foundDailyMargin || margin < minMargin) {
        minMargin = margin;
        minMarginDate = row.date;
        foundDailyMargin = true;
      }
    }
  }
  const marginThreshold = config.rules.minMargin.threshold;
  const marginTriggered =
    config.rules.minMargin.enabled &&
    (foundDailyMargin || totalPerf > 0) &&
    minMargin < marginThreshold;

  // 3. Missing material cost count
  const missingCostCount =
    priorityData?.attention?.missingMaterialCostOrders ??
    priorityData?.grossProfit?.missingMaterialCostCount ??
    0;
  const missingThreshold = config.rules.missingCost.threshold;
  const missingTriggered =
    config.rules.missingCost.enabled && missingCostCount > 0 && missingCostCount >= missingThreshold;

  // 4. Pending payment verifications
  const pendingPayCount = priorityData?.attention?.pendingPaymentVerifications ?? 0;
  const pendingThreshold = config.rules.pendingPay.threshold;
  const pendingTriggered =
    config.rules.pendingPay.enabled && pendingPayCount > 0 && pendingPayCount >= pendingThreshold;

  const items: EvaluatedBossAlert[] = [
    {
      key: "feeRate",
      label: "单日投流费比超阈值",
      triggered: feeTriggered,
      currentText: foundDailyFee || totalPerf > 0 ? `${maxFeeRate.toFixed(1)}%` : "0.0%",
      thresholdText: `>${feeThreshold}%`,
      pillText: `${maxFeeDate ? maxFeeDate.slice(5) + " " : ""}投流费比 ${maxFeeRate.toFixed(1)}% 超阈值(>${feeThreshold}%)`,
      severity: "alert",
      targetDate: maxFeeDate,
      targetTab: "ads",
      targetFilter: "all"
    },
    {
      key: "minMargin",
      label: "单日经营毛利率偏低",
      triggered: marginTriggered,
      currentText: foundDailyMargin || totalPerf > 0 ? `${minMargin.toFixed(1)}%` : "0.0%",
      thresholdText: `<${marginThreshold}%`,
      pillText: `${minMarginDate ? minMarginDate.slice(5) + " " : ""}毛利率仅 ${minMargin.toFixed(1)}% (<${marginThreshold}%)`,
      severity: "alert",
      targetDate: minMarginDate,
      targetTab: "orders",
      targetFilter: "anomaly"
    },
    {
      key: "missingCost",
      label: "待补本价订单堆积",
      triggered: missingTriggered,
      currentText: `${missingCostCount} 单`,
      thresholdText: `>=${missingThreshold} 单`,
      pillText: `待补本价订单堆积 ${missingCostCount} 单`,
      severity: "warn",
      targetDate: priorityData?.period?.to,
      targetTab: "orders",
      targetFilter: "anomaly"
    },
    {
      key: "pendingPay",
      label: "财务待确认收款积压",
      triggered: pendingTriggered,
      currentText: `${pendingPayCount} 笔`,
      thresholdText: `>=${pendingThreshold} 笔`,
      pillText: `待财务确认收款 ${pendingPayCount} 笔`,
      severity: "warn",
      targetDate: priorityData?.period?.to,
      targetTab: "orders",
      targetFilter: "all"
    }
  ];

  const triggered = items.filter((item) => item.triggered);
  const alertDates = new Set<string>();
  for (const item of triggered) {
    if ((item.key === "feeRate" || item.key === "minMargin") && item.targetDate) {
      alertDates.add(item.targetDate);
    }
  }

  return { items, triggered, alertDates };
}

export function formatBossWechatBriefing({
  template,
  priorityData,
  period,
  scopeLabel,
  cashReceived,
  cashPending,
  cashUnpaid,
  evaluatedAlerts,
  includeTeams,
  includeAlerts,
  maskProfit
}: {
  template: WechatBriefTemplate;
  priorityData: BossPriorityData | null;
  period: { from: string; to: string };
  scopeLabel: string;
  cashReceived: string;
  cashPending: string;
  cashUnpaid: string;
  evaluatedAlerts: EvaluatedBossAlert[];
  includeTeams: boolean;
  includeAlerts: boolean;
  maskProfit: boolean;
}): string {
  const perf = priorityData?.performance;
  const gp = priorityData?.grossProfit;
  const st = priorityData?.structure;
  const acq = priorityData?.acquisition;
  const totalNum = Number(perf?.total || 0);
  const adCnyNum = Number(gp?.adSpendCny || 0);
  const feeRateText = adCnyNum > 0 && totalNum > 0 ? `${((adCnyNum / totalNum) * 100).toFixed(1)}%` : "0.0%";
  const roiText = adCnyNum > 0 ? (totalNum / adCnyNum).toFixed(2) : "—";
  const dateLabel = period.from === period.to ? period.from : `${period.from} 至 ${period.to}`;

  if (template === "brief") {
    return [
      `【翠管家 · BOSS 经营速报】${scopeLabel} · ${dateLabel}`,
      `有效业绩：${fmtYuan(perf?.total)}（${perf?.count ?? 0} 单，客单 ${fmtYuan(perf?.avgOrder)}）`,
      maskProfit
        ? "成本与利润：已按业务群口径脱敏隐藏"
        : `经营毛利：${fmtYuan(gp?.amount)}（毛利率 ${gp ? gp.margin.toFixed(1) : "0.0"}%）｜预估净利：${fmtYuan(st?.estimatedNetProfit)}`,
      `投流消耗：约 ${fmtYuan(gp?.adSpendCny)}（费比 ${feeRateText} · ROI ${roiText}）｜总进粉 ${acq?.totalFans ?? 0}`,
      includeAlerts && evaluatedAlerts.length
        ? `关注提醒：${evaluatedAlerts.map((a) => a.pillText).join("；")}`
        : ""
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (template === "action") {
    const missingCount =
      priorityData?.attention?.missingMaterialCostOrders ?? gp?.missingMaterialCostCount ?? 0;
    const pendingPay = priorityData?.attention?.pendingPaymentVerifications ?? 0;
    const pendingExpWh = priorityData?.attention?.pendingExpensesAndWarehouse ?? 0;
    const actionLines = [
      `【翠管家 · 经营异常与待办催办】${scopeLabel} · ${period.to}`
    ];
    let idx = 1;
    for (const a of evaluatedAlerts) {
      if (a.key === "feeRate" || a.key === "minMargin") {
        actionLines.push(`${idx++}. 请相关负责人复核：${a.pillText}。`);
      }
    }
    if (missingCount > 0) {
      actionLines.push(`${idx++}. 请库房与客服补录：当前待补本价订单 ${missingCount} 单，避免影响毛利精度。`);
    }
    if (pendingPay > 0) {
      actionLines.push(`${idx++}. 请财务核对：待财务确认收款 ${pendingPay} 笔（当前待确认 ${cashPending}）。`);
    }
    if (pendingExpWh > 0) {
      actionLines.push(`${idx++}. 请财务处理：费用 / 库房待核 ${pendingExpWh} 笔。`);
    }
    if (idx === 1) {
      actionLines.push("当前各项经营阈值均正常，无异常积压待办。");
    }
    return actionLines.join("\n");
  }

  // Full executive daily/period report
  const lines: string[] = [
    `【翠管家 · BOSS 经营简报】${scopeLabel} · ${dateLabel}`,
    "━━━━━━━━━━━━",
    "一、核心指标",
    `• 有效业绩：${fmtYuan(perf?.total)}（${perf?.count ?? 0} 单 · 客单 ${fmtYuan(perf?.avgOrder)}）`,
    `  直播间 ${fmtYuan(perf?.live)} ｜ 私推 ${fmtYuan(perf?.private)} ｜ 售后追加 ${fmtYuan(perf?.afterSales)}`,
    `• 资金回流：实收 ${cashReceived} ｜ 待确认 ${cashPending} ｜ 待收尾款 ${cashUnpaid}`
  ];

  if (maskProfit) {
    lines.push("• 料本与利润：已按业务群口径脱敏隐藏");
  } else {
    lines.push(
      `• 经营毛利：${fmtYuan(gp?.amount)}（毛利率 ${gp ? gp.margin.toFixed(1) : "0.0"}%）`,
      `• 预估净利：${fmtYuan(st?.estimatedNetProfit)}（${st?.includesPayroll ? "含已核薪资" : "不含月底待核薪资"}）`
    );
  }

  lines.push(
    `• 投流成本：约 ${fmtYuan(gp?.adSpendCny)}（原币 ${gp?.adSpendUsd ?? "0.00"} USD · 费比 ${feeRateText} · ROI ${roiText}）`,
    `• 获客进粉：总进粉 ${acq?.totalFans ?? 0} ｜ 有效粉 ${acq?.effectiveFans ?? "—"}`
  );

  const breakdown = priorityData?.teamBreakdown ?? [];
  if (includeTeams && breakdown.length > 0) {
    lines.push("", "二、客服小组对比");
    for (const row of breakdown) {
      const inactiveTag = row.isActive ? "" : "（已停用）";
      if (maskProfit) {
        lines.push(`• ${row.name}${inactiveTag}：业绩 ${fmtYuan(row.turnover)}（${row.orderCount} 单 · 进粉 ${row.fans}）`);
      } else {
        const margin =
          row.grossMargin ?? (Number(row.turnover) > 0 ? (Number(row.grossProfit) / Number(row.turnover)) * 100 : 0);
        lines.push(
          `• ${row.name}${inactiveTag}：业绩 ${fmtYuan(row.turnover)}（${row.orderCount} 单）｜ 毛利 ${fmtYuan(row.grossProfit)}（${margin.toFixed(1)}%）`
        );
      }
    }
  }

  if (includeAlerts) {
    const missingCount =
      priorityData?.attention?.missingMaterialCostOrders ?? gp?.missingMaterialCostCount ?? 0;
    const pendingPay = priorityData?.attention?.pendingPaymentVerifications ?? 0;
    const alertNotes = evaluatedAlerts.map((a) => `• ${a.pillText}`);
    if (missingCount > 0 && !evaluatedAlerts.some((a) => a.key === "missingCost")) {
      alertNotes.push(`• 待补本价订单 ${missingCount} 单`);
    }
    if (pendingPay > 0 && !evaluatedAlerts.some((a) => a.key === "pendingPay")) {
      alertNotes.push(`• 待财务确认收款 ${pendingPay} 笔`);
    }
    if (alertNotes.length > 0) {
      lines.push("", includeTeams && breakdown.length > 0 ? "三、异常与待办" : "二、异常与待办", ...alertNotes);
    }
  }

  return lines.join("\n");
}

export function formatBossDayReview(detail: BossDayDetailData): string {
  const s = detail.summary;
  const lines = [
    `【翠管家 · ${detail.date} 单日经营复盘】`,
    `业绩：${fmtYuan(s.total)}（${s.orderCount} 单）｜ 毛利：${fmtYuan(s.grossProfit)}（${s.grossMargin.toFixed(1)}%）`,
    `投流：${fmtYuan(s.adSpendCny)}（费比 ${s.feeRate.toFixed(1)}% · ROI ${s.roi != null ? s.roi.toFixed(2) : "—"}）｜ 运营+报销：${fmtYuan(s.operatingCost)}`
  ];
  const anomalies = detail.orders.filter(
    (o) => o.missingMaterialCost || (o.grossMargin != null && o.grossMargin < 20)
  );
  if (anomalies.length > 0) {
    lines.push("待跟进异常订单：");
    for (const o of anomalies) {
      const reason = o.missingMaterialCost
        ? "待补本价"
        : `薄利 ${o.grossMargin != null ? o.grossMargin.toFixed(1) : "—"}%`;
      lines.push(`• ${o.orderRef}（${o.teamName}·${o.operatorName} · ${o.customerLabel}）：${fmtYuan(o.amount)} · ${reason}`);
    }
  }
  return lines.join("\n");
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* Fall back to execCommand */
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
