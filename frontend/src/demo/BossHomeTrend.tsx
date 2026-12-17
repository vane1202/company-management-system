import { useEffect, useId, useRef, useState } from "react";
import type { LiveBusinessData } from "../api";
import { InfoTip } from "../InfoTip";
import { buildAccountTrends } from "./opsAccountTrendData";
import { useReferenceQuotes } from "./useReferenceQuotes";
import { type TrendSeries } from "./bossTrendData";
import type { BossPriorityData, BossTrendRow } from "./BossPriority";
import { bossPriorityApi } from "./BossPriority";
import {
  buildDualAxisScales,
  buildGapLineSegments,
  computeDayDerivedBadge,
  formatCompactYuan,
  type TrendChartStyle,
  type TrendMode
} from "./bossPhase2";

const STYLE_STORAGE_KEY = "cms-boss-trend-style-v2";

const MODE_OPTIONS: { key: TrendMode; label: string }[] = [
  { key: "perf-ads", label: "业绩 vs 投流（双轴）" },
  { key: "perf-gp", label: "业绩 vs 毛利（同轴）" },
  { key: "cost-dual", label: "投流 vs 运营成本" }
];

type SeriesKey = "perf" | "gp" | "ads" | "ops";

type SeriesSpec = {
  key: SeriesKey;
  label: string;
  shortLabel: string;
  color: string;
  axis: "left" | "right";
  type: "bar" | "line";
  data: (number | null)[];
};

function moneyText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return n < 0 ? `-¥${abs}` : `¥${abs}`;
}

function toNum(v: string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function usePlotWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const next = Math.max(280, Math.round(node.getBoundingClientRect().width));
      setWidth((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  return [ref, width] as const;
}

export default function BossHomeTrend({
  today,
  from,
  to,
  tick,
  live,
  priorityData,
  isTeamScoped = false,
  compareLabel = "较上期",
  onDrillDay,
  alertDates
}: {
  today: string;
  from: string;
  to: string;
  tick: number;
  live: LiveBusinessData | null;
  priorityData?: BossPriorityData | null;
  isTeamScoped?: boolean;
  compareLabel?: string;
  onDrillDay?: (date: string) => void;
  alertDates?: Set<string>;
}) {
  const managed = priorityData !== undefined;
  const svgTitleId = useId();
  const [plotRef, plotWidth] = usePlotWidth();
  const [mode, setMode] = useState<TrendMode>("perf-ads");
  const [chartStyle, setChartStyle] = useState<TrendChartStyle>(() => {
    try {
      return localStorage.getItem(STYLE_STORAGE_KEY) === "line" ? "line" : "combo";
    } catch {
      return "combo";
    }
  });
  const [showGhost, setShowGhost] = useState(true);
  const [hiddenSeries, setHiddenSeries] = useState<Partial<Record<SeriesKey, boolean>>>({});
  const [activeIdx, setActiveIdx] = useState(0);
  const [tipPos, setTipPos] = useState<{ x: number; y: number } | null>(null);
  const [localTrend, setLocalTrend] = useState<BossTrendRow[] | null>(null);
  const [localPrevTrend, setLocalPrevTrend] = useState<BossTrendRow[] | null>(null);
  const [adsFallback, setAdsFallback] = useState<TrendSeries | null>(null);
  const [error, setError] = useState("");
  const pointerDownXRef = useRef<number | null>(null);
  const revision = useReferenceQuotes();

  function pickStyle(next: TrendChartStyle) {
    setChartStyle(next);
    try {
      localStorage.setItem(STYLE_STORAGE_KEY, next);
    } catch {
      /* Style preference is optional */
    }
  }

  useEffect(() => {
    if (managed) return;
    const controller = new AbortController();
    setLocalTrend(null);
    setLocalPrevTrend(null);
    setError("");
    fetch(bossPriorityApi + "?" + new URLSearchParams({ from, to }), {
      signal: controller.signal,
      cache: "no-store",
      credentials: "include"
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "趋势读取失败");
        if (!controller.signal.aborted) {
          setLocalTrend(data.trend || data.days);
          setLocalPrevTrend(data.prevTrend || null);
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "趋势读取失败");
      });
    return () => controller.abort();
  }, [managed, from, to, tick]);

  const rows: BossTrendRow[] | null = managed
    ? (priorityData ? (priorityData.trend ?? priorityData.days) : null)
    : localTrend;

  const prevRows: BossTrendRow[] = managed
    ? (priorityData?.prevTrend ?? [])
    : (localPrevTrend ?? []);

  useEffect(() => {
    let active = true;
    setAdsFallback(null);
    if (rows && live) {
      void buildAccountTrends(
        live.ads.records.map((row) => ({
          adAccountRef: "ads",
          businessDate: row.date,
          spendUsd: row.amount,
          consultCount: null
        })),
        rows.map((day) => day.date),
        ["ads"],
        "spendCny"
      ).then((series) => {
        if (active) setAdsFallback(series[0]);
      });
    }
    return () => {
      active = false;
    };
  }, [rows, live, revision]);

  const dateKey = rows?.map((r) => r.date).join("|") ?? "";
  useEffect(() => {
    if (rows && rows.length > 0) {
      setActiveIdx(rows.length - 1);
    }
    setTipPos(null);
  }, [from, to, tick, dateKey]);

  const isSingleDayExpand = from === to && (rows?.length ?? 0) > 1;
  const effectiveRows = rows ?? [];

  const perfArr = effectiveRows.map((d) => toNum(d.total));
  const gpArr = effectiveRows.map((d) => toNum(d.grossProfit));
  const opsArr = effectiveRows.map((d) => toNum(d.operatingCost));
  const adsArr = effectiveRows.map((d) => {
    if (d.adSpendCny != null && d.adSpendCny !== "") return toNum(d.adSpendCny);
    if (live?.ads.unknownCount) return null;
    const fb = adsFallback?.points.find((p) => p.date === d.date);
    return fb ? toNum(fb.value) : null;
  });

  const prevPerfArr = effectiveRows.map((_, i) => toNum(prevRows[i]?.total));
  const prevAdsArr = effectiveRows.map((_, i) => toNum(prevRows[i]?.adSpendCny));

  const seriesSpecs: SeriesSpec[] =
    mode === "perf-ads"
      ? [
          {
            key: "perf",
            label: "总业绩（左轴）",
            shortLabel: "总业绩",
            color: "#0f766e",
            axis: "left",
            type: chartStyle === "combo" ? "bar" : "line",
            data: perfArr
          },
          {
            key: "ads",
            label: isTeamScoped ? "投流成本（全公司·右轴）" : "投流成本（右轴）",
            shortLabel: "投流成本",
            color: "#b45309",
            axis: "right",
            type: "line",
            data: adsArr
          }
        ]
      : mode === "perf-gp"
        ? [
            {
              key: "perf",
              label: "总业绩",
              shortLabel: "总业绩",
              color: "#0f766e",
              axis: "left",
              type: chartStyle === "combo" ? "bar" : "line",
              data: perfArr
            },
            {
              key: "gp",
              label: "经营毛利",
              shortLabel: "经营毛利",
              color: "#2563eb",
              axis: "left",
              type: "line",
              data: gpArr
            }
          ]
        : [
            {
              key: "ads",
              label: isTeamScoped ? "投流成本（全公司）" : "投流成本",
              shortLabel: "投流成本",
              color: "#b45309",
              axis: "left",
              type: chartStyle === "combo" ? "bar" : "line",
              data: adsArr
            },
            {
              key: "ops",
              label: "运营成本",
              shortLabel: "运营成本",
              color: "#475569",
              axis: "left",
              type: "line",
              data: opsArr
            }
          ];

  const primaryKey: SeriesKey = mode === "cost-dual" ? "ads" : "perf";
  const ghostData = mode === "cost-dual" ? prevAdsArr : prevPerfArr;
  const ghostLabel = mode === "cost-dual" ? `${compareLabel} · 投流` : `${compareLabel} · 总业绩`;
  const hasGhostData = ghostData.some((v) => v != null);

  const visibleSeries = seriesSpecs.filter((s) => !hiddenSeries[s.key]);
  const dualAxis = mode === "perf-ads" && visibleSeries.some((s) => s.axis === "right");
  const showGhostLine = showGhost && hasGhostData && !hiddenSeries[primaryKey];

  // Layout geometry
  const W = plotWidth;
  const H = 248;
  const padL = 56;
  const padR = dualAxis ? 54 : 14;
  const padT = 18;
  const padB = 34;
  const innerW = Math.max(40, W - padL - padR);
  const innerH = H - padT - padB;
  const count = effectiveRows.length;
  const stepX = innerW / Math.max(1, count);
  const xAt = (i: number) => padL + (i + 0.5) * stepX;

  const leftSeries = visibleSeries.filter((s) => s.axis === "left");
  const rightSeries = visibleSeries.filter((s) => s.axis === "right");
  const leftValues = [
    ...leftSeries.flatMap((s) => s.data.filter((v): v is number => v != null)),
    ...(showGhostLine ? ghostData.filter((v): v is number => v != null) : [])
  ];
  const rightValues = rightSeries.flatMap((s) => s.data.filter((v): v is number => v != null));

  const scales = buildDualAxisScales(leftValues, rightValues, dualAxis, padT, innerH);
  const yZero = scales.yLeft(0);
  const hasPlotData =
    visibleSeries.some((s) => s.data.some((v) => v != null)) || (showGhostLine && hasGhostData);

  const clampedIdx = count > 0 ? Math.max(0, Math.min(count - 1, activeIdx)) : 0;
  const activeDate = effectiveRows[clampedIdx]?.date ?? "";
  const activeUnfinished = activeDate === today;
  const activeHasGap = visibleSeries.some((s) => s.data[clampedIdx] == null);
  const derivedBadge = computeDayDerivedBadge(mode, {
    perf: perfArr[clampedIdx] ?? null,
    gp: gpArr[clampedIdx] ?? null,
    ads: adsArr[clampedIdx] ?? null,
    ops: opsArr[clampedIdx] ?? null
  });

  const primaryCurVal = mode === "cost-dual" ? adsArr[clampedIdx] : perfArr[clampedIdx];
  const primaryPrevVal = ghostData[clampedIdx] ?? null;
  const prevCompareDate = prevRows[clampedIdx]?.date ?? "";
  const ghostDeltaPct =
    showGhostLine && primaryCurVal != null && primaryPrevVal != null && Math.abs(primaryPrevVal) > 0.005
      ? ((primaryCurVal - primaryPrevVal) / Math.abs(primaryPrevVal)) * 100
      : null;

  const labelEvery = Math.max(1, Math.ceil(count / Math.max(2, Math.floor(innerW / 56))));
  const barWidth = Math.min(26, Math.max(2, stepX * 0.56));

  function idxFromClientX(clientX: number, svgEl: SVGSVGElement): number {
    const rect = svgEl.getBoundingClientRect();
    const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    return Math.max(0, Math.min(count - 1, Math.floor((relX - padL) / stepX)));
  }

  function updateIdxFromClientX(clientX: number, svgEl: SVGSVGElement) {
    if (!count) return;
    setActiveIdx(idxFromClientX(clientX, svgEl));
  }

  return (
    <section className="bh-trend" aria-label="首页经营趋势">
      <header>
        <h2>
          经营趋势
          {count > 0 && <small className="bh-trend-sub">{isSingleDayExpand ? "近 7 日" : `${count} 日`}</small>}
          <InfoTip
            label="首页趋势口径"
            text="支持总业绩、投流成本（双轴）、经营毛利与运营成本多维对照。缺失填报日期真实断线不作零；「今日」以虚线与半透柱提示今日未结束。在图表上移动鼠标或手指拖动即可实时追踪每日明细。"
          />
        </h2>
        <div className="bh-style-switch" role="group" aria-label="趋势图形样式">
          <button
            type="button"
            aria-pressed={chartStyle === "combo"}
            onClick={() => pickStyle("combo")}
          >
            柱+线混合
          </button>
          <button
            type="button"
            aria-pressed={chartStyle === "line"}
            onClick={() => pickStyle("line")}
          >
            纯折线
          </button>
        </div>
      </header>

      <div className="bh-trend-controls">
        <div className="bh-mode-pills" role="group" aria-label="多指标组合">
          {MODE_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.key}
              aria-pressed={mode === opt.key}
              onClick={() => {
                setMode(opt.key);
                setHiddenSeries({});
                setTipPos(null);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="bh-ghost-toggle"
          aria-pressed={showGhost}
          onClick={() => setShowGhost((v) => !v)}
        >
          叠加：上期同期虚线
        </button>
      </div>

      {error ? (
        <p className="error" role="alert">{error}</p>
      ) : !rows ? (
        <p role="status">正在读取趋势…</p>
      ) : (
        <>
          <div className="bh-legend-bar" role="group" aria-label="图例显隐切换">
            {seriesSpecs.map((s) => {
              const isOff = Boolean(hiddenSeries[s.key]);
              return (
                <button
                  type="button"
                  key={s.key}
                  className={"bh-legend-pill" + (isOff ? " is-off" : "")}
                  aria-pressed={!isOff}
                  onClick={() => {
                    if (!isOff && visibleSeries.length <= 1) return;
                    setHiddenSeries((prev) => ({ ...prev, [s.key]: !prev[s.key] }));
                  }}
                >
                  <span className="bh-legend-dot" style={{ background: s.color }} aria-hidden="true" />
                  <span>{s.label}</span>
                </button>
              );
            })}
            {showGhost && (
              <span className="bh-legend-ghost">
                <span className="bh-legend-dash" aria-hidden="true" />
                {hasGhostData ? `${ghostLabel}（虚线）` : "暂无上期日序列"}
              </span>
            )}
          </div>

          {count > 0 && (
            <div className="bh-crosshair-bar" aria-live="polite">
              <div className="bh-ch-date" title={activeDate}>
                <span>{activeDate === today ? `今日 (${activeDate.slice(5)})` : activeDate.slice(5)}</span>
                {activeUnfinished && <span className="bh-ch-tag">今日未结束</span>}
                {activeHasGap && <span className="bh-ch-tag is-gap">含未填报断点</span>}
              </div>
              <div className="bh-ch-metrics">
                {visibleSeries.map((s) => {
                  const v = s.data[clampedIdx] ?? null;
                  const isNeg = v != null && v < 0;
                  return (
                    <span className="bh-ch-item" key={s.key}>
                      {s.shortLabel}{" "}
                      <b className={isNeg ? "is-neg" : ""}>{v == null ? "未填报" : moneyText(v)}</b>
                    </span>
                  );
                })}
                {ghostDeltaPct != null && (
                  <span className="bh-ch-item">
                    {compareLabel}
                    {prevCompareDate ? `(${prevCompareDate.slice(5)})` : ""}{" "}
                    <b>
                      {ghostDeltaPct >= 0 ? "+" : ""}
                      {ghostDeltaPct.toFixed(1)}%
                    </b>
                  </span>
                )}
                {derivedBadge && <span className="bh-ch-derived">{derivedBadge}</span>}
              </div>
              {onDrillDay && activeDate && (
                <button
                  type="button"
                  className="bh-ch-drill-btn"
                  onClick={() => onDrillDay(activeDate)}
                >
                  查看 {activeDate === today ? "今日" : activeDate.slice(5)} 明细 →
                </button>
              )}
            </div>
          )}

          <div className="bh-trend-svg-wrap" ref={plotRef}>
            <svg
              className="bh-trend-svg"
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              tabIndex={count > 0 ? 0 : undefined}
              aria-labelledby={svgTitleId}
              onKeyDown={(e) => {
                if (!count) return;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(count - 1, i + 1));
                }
              }}
            >
              <title id={svgTitleId}>
                经营趋势，{MODE_OPTIONS.find((m) => m.key === mode)?.label}；无记录断线，今日未结束。
              </title>

              {/* Left Y-Axis gridlines and ticks */}
              {scales.leftTicks.map((tick, idx) => (
                <g key={`l-${idx}`}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={tick.y}
                    y2={tick.y}
                    stroke={tick.isZero ? "#94a3b8" : "#e5e9e8"}
                    strokeWidth={tick.isZero ? 1.3 : 1}
                    strokeDasharray={tick.isZero ? undefined : "3 4"}
                  />
                  <text
                    x={padL - 8}
                    y={tick.y + 4}
                    textAnchor="end"
                    fontSize={12}
                    fill="#64748b"
                    className="bh-axis-text"
                  >
                    {formatCompactYuan(tick.value)}
                  </text>
                </g>
              ))}

              {/* Right Y-Axis ticks in dual-axis mode */}
              {dualAxis &&
                scales.rightTicks.map((tick, idx) => (
                  <text
                    key={`r-${idx}`}
                    x={W - padR + 8}
                    y={tick.y + 4}
                    textAnchor="start"
                    fontSize={12}
                    fill="#b45309"
                    className="bh-axis-text"
                  >
                    {formatCompactYuan(tick.value)}
                  </text>
                ))}

              {!hasPlotData ? (
                <text x={W / 2 + 12} y={H / 2 - 8} textAnchor="middle" fontSize={13} fill="#64748b">
                  该区间暂无可绘制的已登记数据
                </text>
              ) : (
                <>
                  {/* 1. Bar series */}
                  {visibleSeries
                    .filter((s) => s.type === "bar")
                    .map((s) => {
                      const yFn = s.axis === "right" ? scales.yRight : scales.yLeft;
                      return (
                        <g key={`bars-${s.key}`}>
                          {s.data.map((v, i) => {
                            if (v == null) return null;
                            const yVal = yFn(v);
                            const yTop = Math.min(yVal, yZero);
                            const barH = Math.max(2, Math.abs(yZero - yVal));
                            const isToday = effectiveRows[i]?.date === today;
                            const isHover = i === clampedIdx;
                            return (
                              <rect
                                key={`bar-${s.key}-${i}`}
                                x={xAt(i) - barWidth / 2}
                                y={yTop}
                                width={barWidth}
                                height={barH}
                                rx={3}
                                fill={v < 0 ? "#b91c1c" : s.color}
                                fillOpacity={isToday ? 0.42 : isHover ? 0.96 : 0.78}
                                stroke={isToday ? s.color : undefined}
                                strokeWidth={isToday ? 1.5 : undefined}
                                strokeDasharray={isToday ? "3 2" : undefined}
                              />
                            );
                          })}
                        </g>
                      );
                    })}

                  {/* 2. Prior-period dashed ghost line */}
                  {showGhostLine &&
                    buildGapLineSegments(ghostData).map((seg, sIdx) => (
                      <g key={`ghost-seg-${sIdx}`}>
                        {seg.slice(1).map((pt, j) => {
                          const prevPt = seg[j];
                          return (
                            <line
                              key={`gl-${pt.idx}`}
                              x1={xAt(prevPt.idx)}
                              y1={scales.yLeft(prevPt.value)}
                              x2={xAt(pt.idx)}
                              y2={scales.yLeft(pt.value)}
                              stroke="#64748b"
                              strokeWidth={1.7}
                              strokeDasharray="5 4"
                              opacity={0.62}
                              strokeLinecap="round"
                            />
                          );
                        })}
                      </g>
                    ))}

                  {/* 3. Foreground line series */}
                  {visibleSeries
                    .filter((s) => s.type === "line")
                    .map((s) => {
                      const yFn = s.axis === "right" ? scales.yRight : scales.yLeft;
                      const segs = buildGapLineSegments(s.data);
                      return (
                        <g key={`line-${s.key}`}>
                          {segs.map((seg, sIdx) => (
                            <g key={`seg-${sIdx}`}>
                              {seg.slice(1).map((pt, j) => {
                                const prevPt = seg[j];
                                const isTodayTail = effectiveRows[pt.idx]?.date === today;
                                return (
                                  <line
                                    key={`ln-${pt.idx}`}
                                    x1={xAt(prevPt.idx)}
                                    y1={yFn(prevPt.value)}
                                    x2={xAt(pt.idx)}
                                    y2={yFn(pt.value)}
                                    stroke={s.color}
                                    strokeWidth={2.2}
                                    strokeDasharray={isTodayTail ? "5 4" : undefined}
                                    strokeLinecap="round"
                                  />
                                );
                              })}
                              {seg.map((pt) => {
                                const ptDate = effectiveRows[pt.idx]?.date ?? "";
                                const isToday = ptDate === today;
                                const isAlert = Boolean(ptDate && alertDates?.has(ptDate));
                                const isHover = pt.idx === clampedIdx;
                                const dotColor = pt.value < 0 ? "#b91c1c" : s.color;
                                const r = isHover ? 5.2 : isToday ? 4.4 : 3;
                                const cx = xAt(pt.idx);
                                const cy = yFn(pt.value);
                                return (
                                  <g key={`dot-${pt.idx}`}>
                                    {isAlert && (
                                      <circle
                                        cx={cx}
                                        cy={cy}
                                        r={r + 3.5}
                                        fill="none"
                                        stroke="#dc2626"
                                        strokeWidth={1.6}
                                        opacity={0.85}
                                      />
                                    )}
                                    <circle
                                      cx={cx}
                                      cy={cy}
                                      r={r}
                                      fill={isToday ? "#ffffff" : dotColor}
                                      stroke={isToday ? dotColor : "#ffffff"}
                                      strokeWidth={isToday ? 2.2 : 1.5}
                                    />
                                  </g>
                                );
                              })}
                            </g>
                          ))}
                        </g>
                      );
                    })}

                  {/* 4. Crosshair vertical line */}
                  {count > 0 && (
                    <line
                      x1={xAt(clampedIdx)}
                      x2={xAt(clampedIdx)}
                      y1={padT}
                      y2={H - padB}
                      stroke="#0e2c27"
                      strokeWidth={1.2}
                      strokeDasharray="3 3"
                      opacity={0.7}
                    />
                  )}
                </>
              )}

              {/* X-axis date labels & missing markers */}
              {effectiveRows.map((day, i) => {
                const isToday = day.date === today;
                const isAlert = Boolean(alertDates?.has(day.date));
                const showTick = i === 0 || i === count - 1 || (i % labelEvery === 0 && count - 1 - i >= 2);
                const missingAny = visibleSeries.some((s) => s.data[i] == null);
                return (
                  <g key={day.date}>
                    {isAlert && (
                      <circle
                        cx={xAt(i)}
                        cy={padT - 6}
                        r={3}
                        fill="#dc2626"
                        opacity={0.9}
                      />
                    )}
                    {missingAny && (
                      <text
                        x={xAt(i)}
                        y={yZero - 4}
                        textAnchor="middle"
                        fontSize={12}
                        fill="#94a3b8"
                      >
                        —
                      </text>
                    )}
                    {showTick && (
                      <text
                        x={xAt(i)}
                        y={H - 10}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={isToday || isAlert ? 700 : 500}
                        fill={isAlert ? "#b91c1c" : isToday ? "#0f766e" : "#64748b"}
                      >
                        {isToday ? "今日" : day.date.slice(5)}
                        {isAlert ? "!" : ""}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Interactive pointer & touch drag overlay */}
              {count > 0 && (
                <rect
                  className="bh-trend-capture"
                  x={padL}
                  y={0}
                  width={innerW}
                  height={H - padB + 4}
                  fill="transparent"
                  onPointerDown={(e) => {
                    const svgEl = e.currentTarget.ownerSVGElement;
                    if (!svgEl) return;
                    pointerDownXRef.current = e.clientX;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      /* Optional capture */
                    }
                    updateIdxFromClientX(e.clientX, svgEl);
                    if (e.pointerType !== "touch") {
                      setTipPos({ x: e.clientX, y: e.clientY });
                    } else {
                      setTipPos(null);
                    }
                  }}
                  onPointerMove={(e) => {
                    const svgEl = e.currentTarget.ownerSVGElement;
                    if (!svgEl) return;
                    updateIdxFromClientX(e.clientX, svgEl);
                    if (e.pointerType !== "touch") {
                      setTipPos({ x: e.clientX, y: e.clientY });
                    }
                  }}
                  onPointerUp={(e) => {
                    const downX = pointerDownXRef.current;
                    pointerDownXRef.current = null;
                    if (e.pointerType === "touch" || !onDrillDay || downX == null) return;
                    if (Math.abs(e.clientX - downX) < 6) {
                      const svgEl = e.currentTarget.ownerSVGElement;
                      if (!svgEl) return;
                      const clickedDate = effectiveRows[idxFromClientX(e.clientX, svgEl)]?.date;
                      if (clickedDate) onDrillDay(clickedDate);
                    }
                  }}
                  onPointerLeave={() => {
                    pointerDownXRef.current = null;
                    setTipPos(null);
                  }}
                />
              )}
            </svg>

            {tipPos && count > 0 && (
              <div
                className="bp-float-tip"
                role="status"
                style={{
                  left: Math.max(
                    8,
                    typeof window !== "undefined" && tipPos.x + 250 > window.innerWidth
                      ? tipPos.x - 242
                      : tipPos.x + 16
                  ),
                  top: Math.max(
                    10,
                    typeof window !== "undefined"
                      ? Math.min(window.innerHeight - 140, tipPos.y - 48)
                      : tipPos.y
                  )
                }}
              >
                <div className="bp-float-tip-title">
                  <span>{activeDate}</span>
                  <span>{activeUnfinished ? "今日未结束" : "已结束"}</span>
                </div>
                {visibleSeries.map((s) => (
                  <div className="bp-float-tip-row" key={s.key}>
                    <span>{s.shortLabel}</span>
                    <b>{s.data[clampedIdx] == null ? "未填报" : moneyText(s.data[clampedIdx])}</b>
                  </div>
                ))}
                {showGhostLine && primaryPrevVal != null && (
                  <div className="bp-float-tip-row">
                    <span>
                      {ghostLabel}
                      {prevCompareDate ? ` (${prevCompareDate.slice(5)})` : ""}
                    </span>
                    <b>{moneyText(primaryPrevVal)}</b>
                  </div>
                )}
                {derivedBadge && (
                  <div className="bp-float-tip-row">
                    <span>日度指标</span>
                    <b>{derivedBadge}</b>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
