import BossPriority, { bossPriorityApi, type BossPriorityData, type BossTeamItem } from "./BossPriority";
import BossSparkline from "./BossSparkline";
import { buildBossShareUrl, computeDelta, readBossFilterFromUrl, syncBossUrl } from "./bossPhase1";
import type { WaterfallStep } from "./bossPhase2";
import {
  bossAlertsApi,
  DEFAULT_BOSS_ALERT_CONFIG,
  evaluateBossAlerts,
  type BossAlertConfig
} from "./bossPhase3";
import { BossAlertConfigDrawer } from "./BossAlertConfigDrawer";
import { BossDayDetailDrawer, type DayDetailTab, type DayOrderFilter } from "./BossDayDetailDrawer";
import { BossWechatBriefModal } from "./BossWechatBriefModal";
import { toast } from "../Toast";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, requestInner, type FinanceData, type LiveBusinessData } from "../api";
import { InfoTip } from "../InfoTip";
import type { Page } from "../access";
import type { CashView } from "../cashNavigation";
import { yuan } from "../dashboardDisplay";
import { createRequestGate } from "../requestGate";
import { toErrorMessage } from "../errors";
import { buildEstimateView, type EstimateSources } from "./estimateBoardData";
import { convertAdSpend, referenceFxClient, FX_REFRESH_MS, type AdFxView } from "./adExchangeRates";
import { buildCashBoard, formatCashValue, formatPendingCash } from "./cashBoardData";
import { loadCashOrderBalances, useBossCashPending, type CashOrderBalances } from "./useBossCashPending";
import BossHomeTrend from "./BossHomeTrend";
import BossProfitWaterfall from "./BossProfitWaterfall";
import "./boss-estimate-board.css";
import "./customer-payment-summary.css";
import { useReferenceQuotes } from "./useReferenceQuotes";
import { dashboardPresetRange } from "../dates";
import { PeriodToolbar } from "../PeriodToolbar";
import { buildTrend, previousRange, type TrendKey } from "./bossTrendData";
import { defaultLiveView } from "../liveBusinessNavigation";
import type { WorkspaceRoute } from "../workspaceHistory";

const filters = { room: "", host: "", persona: "", operator: "" };
const presets = [["day", "今日"], ["week", "本周"], ["month", "本月"]] as const;
const spendTip = "广告消耗按消耗日统计。美元金额按消耗日参考汇率折算为人民币，原美元金额保留。";
const presetKey = "cms-demo-boss-estimate-period";

function InlinePaymentAmount({ value }: { value: string }) {
  return <strong>{value.startsWith("约 ") ? <><span className="payment-inline-approximation">约{" "}</span>{value.slice(2)}</> : value}</strong>;
}

function moneyText(v: string | null | undefined) {
  if (v == null) return "—";
  const num = Number(v);
  if (!Number.isFinite(num)) return "—";
  const abs = Math.abs(num).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return num < 0 ? `-¥${abs}` : `¥${abs}`;
}

export default function BossEstimateBoard({
  today,
  onError,
  onOpen,
  onDrill
}: {
  today: string;
  onError: (value: string) => void;
  onOpen?: (page: Page, cash?: CashView) => void;
  onDrill?: (route: WorkspaceRoute) => void;
}) {
  const [preset, setPreset] = useState<(typeof presets)[number][0]>(() => {
    const fromUrl = typeof window !== "undefined" ? readBossFilterFromUrl(window.location.href, today) : null;
    if (fromUrl?.preset) return fromUrl.preset;
    try {
      const saved = sessionStorage.getItem(presetKey);
      return saved === "week" || saved === "month" ? saved : "day";
    } catch {
      return "day";
    }
  });
  const [custom, setCustom] = useState<{ from: string; to: string } | undefined>(() => {
    const fromUrl = typeof window !== "undefined" ? readBossFilterFromUrl(window.location.href, today) : null;
    return fromUrl?.custom;
  });
  const [selectedTeamId, setSelectedTeamId] = useState(() => {
    const fromUrl = typeof window !== "undefined" ? readBossFilterFromUrl(window.location.href, today) : null;
    return fromUrl?.teamId ?? "";
  });
  const [live, setLive] = useState<LiveBusinessData | null>(null);
  const [finance, setFinance] = useState<FinanceData | null>(null);
  const [cashOrders, setCashOrders] = useState<CashOrderBalances>();
  const [cashLoading, setCashLoading] = useState(true);
  const [legacy, setLegacy] = useState<EstimateSources | null>(null);
  const [priorityData, setPriorityData] = useState<BossPriorityData | null>(null);
  const [knownTeams, setKnownTeams] = useState<BossTeamItem[]>([]);
  const [priorityLoading, setPriorityLoading] = useState(true);
  const [priorityError, setPriorityError] = useState("");
  const [loading, setLoading] = useState(true);
  const [liveFailed, setLiveFailed] = useState(false);
  const [gate] = useState(() => createRequestGate());
  const [priorityGate] = useState(() => createRequestGate());
  const priorityAbortRef = useRef<AbortController | null>(null);
  const refreshAllRef = useRef<() => void>(() => {});
  const [fxClient] = useState(() => referenceFxClient("USD"));
  const checked = useRef(0);
  const [adFx, setAdFx] = useState<AdFxView | null>(null);
  const [fxLoading, setFxLoading] = useState(false);
  const [trendTick, setTrendTick] = useState(0);
  const [baseline, setBaseline] = useState<Partial<Record<TrendKey, string | null>>>({});
  const [baselineLoading, setBaselineLoading] = useState(true);
  const [alertConfig, setAlertConfig] = useState<BossAlertConfig>(DEFAULT_BOSS_ALERT_CONFIG);
  const [drillState, setDrillState] = useState<{
    open: boolean;
    date: string;
    tab: DayDetailTab;
    orderFilter: DayOrderFilter;
  }>({ open: false, date: today, tab: "orders", orderFilter: "all" });
  const [wechatOpen, setWechatOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const revision = useReferenceQuotes();
  const view = buildEstimateView(live, legacy);
  const period = custom || dashboardPresetRange(today, preset);
  const effectivePreset = custom ? "custom" : preset;
  const cash = useMemo(() => (finance ? buildCashBoard(finance, period) : null), [finance, period.from, period.to]);
  const pendingCash = useBossCashPending(period.to, cashOrders, cash?.pending);
  const receivedAmount = !cash && cashLoading ? "…" : !cash ? "—" : cash.totalCny === null ? "待核对" : `¥${formatCashValue(cash.totalCny)}`;
  const unconfirmedAmount = !cash && cashLoading ? "…" : !cash ? "—" : `¥${formatCashValue(cash.unconfirmedThirdPartyCny)}`;
  const outstandingAmount = !pendingCash.value && (loading || cashLoading || pendingCash.loading) ? "…" : formatPendingCash(pendingCash.value?.total);

  function drill(kind: "income" | "expenses" | "ads", room?: string) {
    if (kind === "ads") onDrill?.({ page: "ops", ops: { ...period } });
    else onDrill?.({ page: "orders", live: { ...defaultLiveView(), preset, range: { ...period }, view: kind, ...(room ? { room } : {}) } });
  }

  const benchmark = (key: TrendKey) => (
    <span className="be-baseline">
      <span>{preset === "day" ? "昨日已登记" : "上期已登记"}</span>
      <b>{baselineLoading && baseline[key] === undefined ? "…" : baseline[key] == null ? "—" : `${key === "receipts" || key === "ads" ? "约 " : ""}${yuan(baseline[key]!)}`}</b>
    </span>
  );

  function pickPreset(next: (typeof presets)[number][0]) {
    setPreset(next);
    setCustom(undefined);
    try {
      sessionStorage.setItem(presetKey, next);
    } catch {
      /* The in-memory selection still works when storage is disabled. */
    }
  }

  async function loadPeriod(nextPreset = preset, nextCustom = custom) {
    const ticket = gate.next();
    checked.current = Date.now();
    setLoading(true);
    setCashLoading(true);
    setBaselineLoading(true);
    const range = nextCustom || dashboardPresetRange(today, nextPreset);
    const previous = previousRange(range.from, range.to);

    void api.liveBusiness("custom", { from: previous.from, to: range.to }, filters)
      .then((source) => buildTrend(source, range))
      .then((result) => {
        if (ticket.isCurrent()) setBaseline(result.previous);
      })
      .catch(() => {
        if (ticket.isCurrent()) setBaseline({});
      })
      .finally(() => {
        if (ticket.isCurrent()) setBaselineLoading(false);
      });

    void Promise.allSettled([api.finance(), loadCashOrderBalances(range.to)]).then(([financeResult, ordersResult]) => {
      if (!ticket.isCurrent()) return;
      setFinance(financeResult.status === "fulfilled" ? financeResult.value : null);
      setCashOrders(ordersResult.status === "fulfilled" ? ordersResult.value : undefined);
      setCashLoading(false);
    });

    const [liveResult, legacyResult] = await Promise.allSettled([
      api.liveBusiness(nextCustom ? "custom" : nextPreset, nextCustom, filters),
      api.dashboard(nextCustom ? "custom" : nextPreset, nextCustom)
    ]);
    if (!ticket.isCurrent()) return;
    setLive(liveResult.status === "fulfilled" ? liveResult.value : null);
    setLegacy(legacyResult.status === "fulfilled" ? legacyResult.value : null);
    setLiveFailed(liveResult.status === "rejected");
    onError(liveResult.status === "rejected" && legacyResult.status === "rejected" ? toErrorMessage(liveResult.reason, "加载经营估算失败") : "");
    setLoading(false);
    setTrendTick((n) => n + 1);
  }

  async function loadPriority(range = period, nextTeamId = selectedTeamId, nextPreset = effectivePreset) {
    const ticket = priorityGate.next();
    priorityAbortRef.current?.abort();
    const controller = new AbortController();
    priorityAbortRef.current = controller;
    setPriorityLoading(true);
    setPriorityError("");

    const priorityParams = new URLSearchParams({ from: range.from, to: range.to, preset: nextPreset });
    if (nextTeamId) priorityParams.set("teamId", nextTeamId);

    try {
      const response = await fetch(bossPriorityApi + "?" + priorityParams.toString(), {
        signal: controller.signal,
        cache: "no-store",
        credentials: "include"
      });
      const payload = await response.json();
      if (!response.ok || payload.version !== "boss-priority/v1") {
        throw Error(payload.error || "首页数据读取失败");
      }
      if (!ticket.isCurrent() || controller.signal.aborted) return;
      const nextData = payload as BossPriorityData;
      setPriorityData(nextData);
      if (Array.isArray(nextData.teams)) {
        setKnownTeams(nextData.teams);
      }
      setPriorityError("");
      setPriorityLoading(false);
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      if (!ticket.isCurrent() || controller.signal.aborted) return;
      setPriorityError(cause instanceof Error ? cause.message : "首页数据读取失败");
      setPriorityLoading(false);
    }
  }

  refreshAllRef.current = () => {
    void loadPeriod(preset, custom);
    void loadPriority(period, selectedTeamId, effectivePreset);
  };

  const fallbackAdUsd = priorityData?.grossProfit?.adSpendUsd;

  useEffect(() => {
    let active = true;
    const usd = live?.ads.spendUsd ?? legacy?.opsUsd.spendUsd ?? fallbackAdUsd;
    if (usd == null) {
      setAdFx(null);
      setFxLoading(false);
      return;
    }
    setFxLoading(true);
    void convertAdSpend(live?.ads.records ?? [], usd, fxClient.get, live?.ads.unknownCount ?? 0)
      .then((result) => {
        if (active) setAdFx(result);
      })
      .finally(() => {
        if (active) setFxLoading(false);
      });
    return () => {
      active = false;
    };
  }, [live, legacy, fallbackAdUsd, revision, fxClient]);

  useEffect(() => {
    void loadPeriod(preset, custom);
    return () => {
      gate.next();
    };
  }, [today, preset, custom?.from, custom?.to]);

  useEffect(() => {
    void loadPriority({ from: period.from, to: period.to }, selectedTeamId, effectivePreset);
    return () => {
      priorityGate.next();
      priorityAbortRef.current?.abort();
    };
  }, [period.from, period.to, selectedTeamId, effectivePreset]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const nextUrl = syncBossUrl(window.location.href, { preset, custom, teamId: selectedTeamId });
    if (!nextUrl) return;
    const current = window.location.pathname + window.location.search;
    if (nextUrl !== current) {
      try {
        window.history.replaceState(window.history.state, "", nextUrl);
      } catch {
        /* Ignore history update errors in sandboxed contexts */
      }
    }
  }, [preset, custom?.from, custom?.to, selectedTeamId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) refreshAllRef.current();
    }, FX_REFRESH_MS);
    const resume = () => {
      if (!document.hidden && Date.now() - checked.current >= FX_REFRESH_MS) refreshAllRef.current();
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  useEffect(() => {
    let active = true;
    void requestInner<BossAlertConfig>(bossAlertsApi)
      .then((cfg) => {
        if (active && cfg && typeof cfg.version === "number") {
          setAlertConfig(cfg);
        }
      })
      .catch(() => {
        /* Fallback to default alert thresholds when endpoint is unavailable */
      });
    return () => {
      active = false;
    };
  }, []);

  const evaluatedAlerts = useMemo(
    () => evaluateBossAlerts(alertConfig, priorityData),
    [alertConfig, priorityData]
  );
  const availableDrillDates = useMemo(
    () => (priorityData?.trend ?? priorityData?.days ?? []).map((d) => d.date),
    [priorityData]
  );

  function openDayDetail(
    date: string,
    tab: DayDetailTab = "orders",
    orderFilter: DayOrderFilter = "all"
  ) {
    setDrillState({
      open: true,
      date: date || period.to,
      tab,
      orderFilter
    });
  }

  function handleWaterfallInspect(stepKey: WaterfallStep["key"]) {
    const targetDate = availableDrillDates[availableDrillDates.length - 1] || period.to;
    if (stepKey === "ads") {
      openDayDetail(targetDate, "ads", "all");
    } else if (stepKey === "operating") {
      openDayDetail(targetDate, "ops", "all");
    } else if (stepKey === "material") {
      openDayDetail(targetDate, "orders", "anomaly");
    } else {
      openDayDetail(targetDate, "orders", "all");
    }
  }

  const pendingVerificationCount =
    priorityData?.attention?.pendingPaymentVerifications ??
    (live?.operations?.orders.filter((order) => order.status === "unknown").length ?? 0);
  const missingCostCount = priorityData?.attention?.missingMaterialCostOrders ?? priorityData?.grossProfit?.missingMaterialCostCount ?? 0;
  const pendingExpAndWhCount = priorityData?.attention?.pendingExpensesAndWarehouse ?? live?.legacyCost.count ?? 0;
  const hasAttention = pendingVerificationCount > 0 || missingCostCount > 0 || pendingExpAndWhCount > 0;

  const structure = priorityData?.structure;
  const channelProfits = priorityData?.channelProfits ?? [];
  const allBossTeams = priorityData?.teams ?? knownTeams;
  const activeBossTeams = allBossTeams.filter((t) => t.isActive);
  const selectedTeamObj = selectedTeamId ? allBossTeams.find((t) => t.id === selectedTeamId) : undefined;
  const selectedTeamName = selectedTeamObj?.name ?? "";
  const pillTeams = [
    ...activeBossTeams,
    ...(selectedTeamObj && !selectedTeamObj.isActive ? [selectedTeamObj] : [])
  ];
  const teamBreakdown = priorityData?.teamBreakdown ?? [];
  const totalBreakdownTurnover = teamBreakdown.reduce((sum, r) => sum + Math.max(0, Number(r.turnover) || 0), 0);
  const scopeLabel = selectedTeamName || "全公司";
  const isTeamScoped = Boolean(selectedTeamId && selectedTeamObj);
  const compareFallbackLabel = effectivePreset === "day" ? "较昨日同期" : effectivePreset === "week" ? "较上周同期" : effectivePreset === "month" ? "较上月同期" : "较上期";

  useEffect(() => {
    if (allBossTeams.length > 0 && selectedTeamId && !allBossTeams.some((t) => t.id === selectedTeamId)) {
      setSelectedTeamId("");
    }
  }, [allBossTeams, selectedTeamId]);

  async function copyShareUrl() {
    if (typeof window === "undefined") return;
    const shareUrl = buildBossShareUrl(window.location.href, { preset, custom, teamId: selectedTeamId });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        toast.success("已复制当前视角链接");
        return;
      }
    } catch {
      /* Fall through to textarea fallback */
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = shareUrl;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      if (copied) toast.success("已复制当前视角链接");
      else toast.error("复制失败，请手动复制地址栏链接");
    } catch {
      toast.error("复制失败，请手动复制地址栏链接");
    }
  }

  return (
    <section
      className={"be-board" + (priorityLoading && priorityData ? " is-priority-refreshing" : "")}
      aria-label="经营总览"
      aria-busy={loading || priorityLoading}
    >
      <header className="be-heading">
        <div>
          <h1>
            经营总览{" "}
            <InfoTip
              label="首页统计口径"
              text="开单按开单日、公司已到账按到账日、售后费用按发生日、广告按消耗日统计。经营毛利按口径 A 扣减料本、售后、第三方扣点与投流成本；工资未核算时不隐藏已登记日常运营和已核报销。"
            />
          </h1>
        </div>
      </header>

      <PeriodToolbar
        today={today}
        preset={preset}
        custom={custom}
        onPreset={pickPreset}
        onCustom={(next) => setCustom(next)}
        filters={
          isTeamScoped ? (
            <span className="be-active-filter-chip">
              <span>
                当前筛选：{selectedTeamName}
                {selectedTeamObj && !selectedTeamObj.isActive ? "（已停用）" : ""}
              </span>
              <button
                type="button"
                className="be-active-filter-clear"
                aria-label="清除小组筛选"
                onClick={() => setSelectedTeamId("")}
              >
                ×
              </button>
            </span>
          ) : undefined
        }
        caption={view ? `${scopeLabel} · ${view.period.from} 至 ${view.period.to} · 今日未结束` : `${scopeLabel} · ${period.from} 至 ${period.to}`}
        actions={
          <>
            <button
              type="button"
              className="secondary bp-wechat-btn"
              onClick={() => setWechatOpen(true)}
            >
              微信简报
            </button>
            <button
              type="button"
              className="secondary bp-alert-btn"
              onClick={() => setAlertOpen(true)}
            >
              告警规则
              {evaluatedAlerts.triggered.length > 0 && (
                <span className="bp-alert-count-badge">{evaluatedAlerts.triggered.length}</span>
              )}
            </button>
            <button type="button" className="secondary" onClick={() => void copyShareUrl()}>复制视角</button>
            <button type="button" className="secondary" onClick={() => refreshAllRef.current()}>刷新</button>
          </>
        }
        ariaLabel="经营总览日期筛选"
      />

      {(activeBossTeams.length > 1 || Boolean(selectedTeamObj)) && (
        <div className="be-team-bar" role="group" aria-label="按客服小组筛选">
          <span className="be-team-bar-label">客服小组</span>
          <div className="be-team-pills">
            <button type="button" className="secondary" aria-pressed={!selectedTeamId} onClick={() => setSelectedTeamId("")}>
              全部小组
            </button>
            {pillTeams.map((team) => (
              <button
                type="button"
                key={team.id}
                className="secondary"
                aria-pressed={selectedTeamId === team.id}
                onClick={() => setSelectedTeamId(team.id)}
              >
                {team.name}
                {!team.isActive && <span className="be-team-pill-tag">已停用</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {(hasAttention || evaluatedAlerts.triggered.length > 0) && (
        <section className="bh-attention" aria-label="经营待关注">
          <strong>经营待关注</strong>
          {evaluatedAlerts.triggered
            .filter(
              (a) =>
                a.key === "feeRate" ||
                a.key === "minMargin" ||
                (a.key === "missingCost" && missingCostCount === 0) ||
                (a.key === "pendingPay" && pendingVerificationCount === 0)
            )
            .map((a) => (
              <button
                type="button"
                key={a.key}
                className="is-alert"
                onClick={() => openDayDetail(a.targetDate || period.to, a.targetTab, a.targetFilter || "all")}
              >
                {a.pillText} ›
              </button>
            ))}
          {pendingVerificationCount > 0 && (
            <button type="button" onClick={() => onOpen?.("finance", { ...period, metric: "receipts", scope: "company" })}>
              待财务确认收款 <b>{pendingVerificationCount}</b> 笔 ›
            </button>
          )}
          {missingCostCount > 0 && (
            <button type="button" onClick={() => drill("expenses")}>
              待补本价订单 <b>{missingCostCount}</b> 单 ›
            </button>
          )}
          {pendingExpAndWhCount > 0 && (
            <button type="button" onClick={() => onOpen?.("finance", { ...period, metric: "receipts", scope: "company" })}>
              费用 / 库房待核 <b>{pendingExpAndWhCount}</b> 笔 ›
            </button>
          )}
        </section>
      )}

      <BossPriority
        from={period.from}
        to={period.to}
        today={today}
        tick={trendTick}
        priorityData={priorityData}
        priorityError={priorityError}
        isTeamScoped={isTeamScoped}
        compareFallbackLabel={compareFallbackLabel}
        onRetry={() => void loadPriority(period, selectedTeamId, effectivePreset)}
        onSalary={() => onOpen?.("salaries")}
        onProfitDetail={() => drill("expenses")}
        ads={({ total, data, isTeamScoped: teamScoped }) => {
          const adCnyStr = adFx?.cny != null && !adFx.missingDates.length ? adFx.cny : (data?.grossProfit?.adSpendCny ?? null);
          const adCnyNum = adCnyStr != null ? Number(adCnyStr) : null;
          const totalNum = total != null ? Number(total) : 0;
          const feeRateText = adCnyNum != null && totalNum > 0 ? `${((adCnyNum / totalNum) * 100).toFixed(1)}%` : "0.0%";
          const roiText = adCnyNum != null && adCnyNum > 0 ? (totalNum / adCnyNum).toFixed(2) : "—";
          const acq = data?.acquisition;
          const usdStr = view?.adUsd ?? data?.grossProfit?.adSpendUsd ?? "—";
          const adsCurrUsd = data?.grossProfit?.adSpendUsd != null && Number.isFinite(Number(data.grossProfit.adSpendUsd))
            ? Number(data.grossProfit.adSpendUsd)
            : null;
          const adsPrevUsd = data?.comparison?.adSpendUsd != null && Number.isFinite(Number(data.comparison.adSpendUsd))
            ? Number(data.comparison.adSpendUsd)
            : null;
          const adsDelta = data?.comparison
            ? computeDelta(adsCurrUsd, adsPrevUsd, { inverseGood: true, hasPrevious: data.comparison.hasAdSpend })
            : null;
          const adSparkPoints = (data?.sparkline ?? data?.trend ?? []).slice(-7).map((row) => ({
            date: row.date,
            value: row.adSpendCny != null && row.adSpendCny !== "" && Number.isFinite(Number(row.adSpendCny)) ? Number(row.adSpendCny) : null
          }));
          return (
            <article className={"bp-ads" + (teamScoped ? " is-company-scope" : "")} aria-label="投流成本">
              <header>
                <h2>投流成本</h2>
                <InfoTip scrollable label="广告消耗口径" text={spendTip} />
                {teamScoped && <span className="bp-scope-badge is-company">全公司口径</span>}
                <span className="bp-chip bp-gold">费比 {feeRateText} · ROI {roiText}</span>
              </header>
              <div className="bp-kpi-hero-row">
                <div className="bp-kpi-num-col">
                  <strong className="bp-main-number">
                    {loading && adCnyStr == null ? "…" : fxLoading && adCnyStr == null ? <span className="fx-pending">折算中…</span> : adCnyStr != null ? `约 ${moneyText(adCnyStr)}` : "待折算"}
                  </strong>
                  {adsDelta && (
                    <div className="bp-delta-row">
                      <span className={`bp-delta-pill is-${adsDelta.tone}`}>{adsDelta.text}</span>
                      <span className="bp-delta-label">
                        {data?.comparison?.label || compareFallbackLabel}
                        {adsDelta.pct !== null ? "（越低越省）" : ""}
                      </span>
                    </div>
                  )}
                </div>
                <BossSparkline
                  points={adSparkPoints}
                  today={today}
                  caption="近 7 日消耗"
                  tone="gold"
                  ariaLabel="投流成本近 7 日走势"
                  loading={!data}
                />
              </div>
              <small className="bp-subline">
                原币 {loading && usdStr === "—" ? "…" : usdStr} USD{adFx?.stale ? " · 行情延迟" : ""} · {benchmark("ads")}
              </small>
              <div className="bp-efficiency">
                <div>
                  <span>总进粉{teamScoped && <span className="bp-scope-badge is-team">本组</span>}</span>
                  <b>{acq ? `${acq.totalFans}` : "—"}</b>
                </div>
                <div>
                  <span>有效粉</span>
                  <b>{acq?.effectiveFans != null ? `${acq.effectiveFans}` : "—"}</b>
                </div>
                <div>
                  <span>单有效粉成本</span>
                  <b>{acq?.costPerEffectiveFanCny != null ? moneyText(acq.costPerEffectiveFanCny) : "—"}</b>
                </div>
              </div>
              <button type="button" className="bp-link" onClick={() => drill("ads")}>
                进入投流数据分析 →
              </button>
            </article>
          );
        }}
        receipts={
          <div className="bp-cash">
            {[
              ["实收已到账", receivedAmount],
              ["待财务确认", unconfirmedAmount],
              ["待收尾款", outstandingAmount]
            ].map(([label, value]) => (
              <button key={label} type="button" onClick={() => onOpen?.("finance", { ...period, metric: "receipts", scope: "company" })}>
                <span>{label}</span>
                <InlinePaymentAmount value={value} />
              </button>
            ))}
          </div>
        }
      />

      {structure && priorityData?.grossProfit && (
        <BossProfitWaterfall
          turnover={priorityData.performance.total}
          grossProfit={priorityData.grossProfit}
          expenses={priorityData.expenses}
          structure={structure}
          isTeamScoped={isTeamScoped}
          onInspectStep={handleWaterfallInspect}
        />
      )}

      {liveFailed && <p className="notice">开单、收款和售后费用暂不可用。</p>}

      {teamBreakdown.length > 0 && (
        <section className="bp-channel-card be-team-breakdown-card" aria-label="各客服小组经营对比">
          <header>
            <h2>
              各客服小组经营对比
              <InfoTip
                label="小组汇总口径"
                text="「全部小组」汇总计入已停用小组在所选时间段内的历史成交、进粉、成本与毛利；明细表中若已停用小组在当前所选时间段内成交、花费、进粉全为 0 则自动隐藏。点击任意行可联动筛选上方经营看板。"
              />
            </h2>
            <span className="be-team-breakdown-note">
              点击任意小组行可原地联动上方看板，再次点击恢复全公司 · 「全部小组」含已停用小组历史数据
            </span>
          </header>
          <div className="bp-channel-table-wrap">
            <table className="bp-channel-table be-team-table">
              <thead>
                <tr>
                  <th>客服小组</th>
                  <th>有效单数</th>
                  <th>进粉数</th>
                  <th>有效业绩（占比）</th>
                  <th>料本+售后+报销</th>
                  <th>小组毛利</th>
                  <th>毛利率</th>
                  <th>交叉筛选</th>
                </tr>
              </thead>
              <tbody>
                {teamBreakdown.map((row) => {
                  const isSelected = selectedTeamId === row.id;
                  const sharePct =
                    totalBreakdownTurnover > 0
                      ? (Math.max(0, Number(row.turnover) || 0) / totalBreakdownTurnover) * 100
                      : 0;
                  const rowMargin =
                    row.grossMargin ??
                    (Number(row.turnover) > 0 ? (Number(row.grossProfit) / Number(row.turnover)) * 100 : 0);
                  const toggleRow = () => setSelectedTeamId((prev) => (prev === row.id ? "" : row.id));
                  return (
                    <tr
                      key={row.id}
                      className={"be-team-row" + (isSelected ? " is-selected" : selectedTeamId ? " is-dimmed" : "")}
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={toggleRow}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleRow();
                        }
                      }}
                    >
                      <td>
                        <strong>{row.name}</strong>
                        {!row.isActive && <span className="admin-status-badge is-inactive be-team-inactive-badge">已停用</span>}
                      </td>
                      <td>{row.orderCount}</td>
                      <td>{row.fans}</td>
                      <td>
                        <div className="be-share-bar-cell">
                          <span>
                            {moneyText(row.turnover)} <small className="be-share-pct">{sharePct.toFixed(1)}%</small>
                          </span>
                          <span className="be-mini-bar-track" aria-hidden="true">
                            <span className="be-mini-bar-fill" style={{ width: `${Math.min(100, Math.max(0, sharePct))}%` }} />
                          </span>
                        </div>
                      </td>
                      <td>{moneyText(row.spendCny)}</td>
                      <td className={Number(row.grossProfit) < 0 ? "is-neg" : "is-pos"}>{moneyText(row.grossProfit)}</td>
                      <td>
                        <span className={"bp-margin-pill " + (rowMargin < 0 ? "is-neg" : "")}>{rowMargin.toFixed(1)}%</span>
                      </td>
                      <td>
                        <span className="be-row-filter-pill">{isSelected ? "✓ 已筛选" : "筛选此组"}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <div className="bp-bottom-grid">
        <BossHomeTrend
          today={today}
          from={period.from}
          to={period.to}
          tick={trendTick}
          live={live}
          priorityData={priorityData}
          isTeamScoped={isTeamScoped}
          compareLabel={priorityData?.comparison?.label || compareFallbackLabel}
          onDrillDay={(d) => openDayDetail(d, "orders", "all")}
          alertDates={evaluatedAlerts.alertDates}
        />

        <section className="bp-channel-card" aria-label="直播间与渠道毛利速览">
          <header>
            <h2>
              直播间与渠道毛利速览
              <InfoTip label="渠道毛利口径" text="各直播间及私推渠道均按口径 A 核算：有效业绩减料本、售后、第三方扣点与按业绩占比分摊的投流成本；点击任意行下钻直播间经营。" />
            </h2>
            <button type="button" className="text-action" onClick={() => drill("income")}>
              全部明细 →
            </button>
          </header>
          {!priorityData ? (
            <p role="status">正在汇总渠道毛利…</p>
          ) : !channelProfits.length ? (
            <p className="empty-state">当前日期范围暂无有效成交渠道记录。</p>
          ) : (
            <div className="bp-channel-table-wrap">
              <table className="bp-channel-table">
                <thead>
                  <tr>
                    <th>渠道 / 直播间</th>
                    <th>单数</th>
                    <th>有效业绩</th>
                    <th>料本+售后</th>
                    <th>投流</th>
                    <th>经营毛利</th>
                    <th>毛利率</th>
                  </tr>
                </thead>
                <tbody>
                  {channelProfits.map((row) => (
                    <tr
                      key={row.id}
                      className="bp-channel-row"
                      tabIndex={0}
                      onClick={() => drill("income", row.isPrivate ? undefined : row.roomCode === "unassigned" ? "__unassigned__" : row.roomCode)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          drill("income", row.isPrivate ? undefined : row.roomCode === "unassigned" ? "__unassigned__" : row.roomCode);
                        }
                      }}
                    >
                      <td>
                        <strong>{row.name}</strong>
                      </td>
                      <td>{row.count}</td>
                      <td>{moneyText(row.turnover)}</td>
                      <td>{moneyText(row.materialAndAfterSale)}</td>
                      <td>{moneyText(row.adSpendCny)}</td>
                      <td className={Number(row.grossProfit) < 0 ? "is-neg" : "is-pos"}>{moneyText(row.grossProfit)}</td>
                      <td>
                        <span className={"bp-margin-pill " + (row.grossMargin < 0 ? "is-neg" : "")}>{row.grossMargin.toFixed(1)}%</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <BossDayDetailDrawer
        open={drillState.open}
        date={drillState.date}
        availableDates={availableDrillDates}
        teamId={selectedTeamId}
        scopeLabel={scopeLabel}
        initialTab={drillState.tab}
        initialOrderFilter={drillState.orderFilter}
        feeRateThreshold={alertConfig.rules.feeRate.threshold}
        minMarginThreshold={alertConfig.rules.minMargin.threshold}
        onChangeDate={(nextDate) => setDrillState((s) => ({ ...s, date: nextDate }))}
        onClose={() => setDrillState((s) => ({ ...s, open: false }))}
        onOpenOrder={
          onDrill
            ? (orderId) => {
                setDrillState((s) => ({ ...s, open: false }));
                onDrill({ page: "orders", orderId });
              }
            : undefined
        }
      />

      <BossWechatBriefModal
        open={wechatOpen}
        priorityData={priorityData}
        period={period}
        scopeLabel={scopeLabel}
        cashReceived={receivedAmount}
        cashPending={unconfirmedAmount}
        cashUnpaid={outstandingAmount}
        evaluatedAlerts={evaluatedAlerts.triggered}
        onClose={() => setWechatOpen(false)}
      />

      <BossAlertConfigDrawer
        open={alertOpen}
        config={alertConfig}
        priorityData={priorityData}
        period={period}
        scopeLabel={scopeLabel}
        cashReceived={receivedAmount}
        cashPending={unconfirmedAmount}
        cashUnpaid={outstandingAmount}
        onSaved={(next) => setAlertConfig(next)}
        onJumpDay={(date, tab, filter) => openDayDetail(date, tab, filter)}
        onClose={() => setAlertOpen(false)}
      />
    </section>
  );
}
