import { useState } from "react";
import { InfoTip } from "../InfoTip";
import type { BossPriorityData } from "./BossPriority";
import {
  buildWaterfallLayout,
  buildWaterfallSteps,
  formatCompactYuan,
  type WaterfallStep
} from "./bossPhase2";

const VIEW_STORAGE_KEY = "cms-boss-structure-view-v1";

const structureColors: Record<string, string> = {
  material: "#4e7c6f",
  afterSaleAndFee: "#8f6b32",
  ads: "#c58a2e",
  operating: "#59738c",
  netProfit: "#144e41"
};

function moneyText(v: string | number | null | undefined): string {
  if (v == null) return "—";
  const num = Number(v);
  if (!Number.isFinite(num)) return "—";
  const abs = Math.abs(num).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return num < 0 ? `-¥${abs}` : `¥${abs}`;
}

export default function BossProfitWaterfall({
  turnover,
  grossProfit,
  expenses,
  structure,
  isTeamScoped,
  onInspectStep
}: {
  turnover: string;
  grossProfit: NonNullable<BossPriorityData["grossProfit"]>;
  expenses: BossPriorityData["expenses"];
  structure: NonNullable<BossPriorityData["structure"]>;
  isTeamScoped: boolean;
  onInspectStep?: (stepKey: WaterfallStep["key"]) => void;
}) {
  const [viewMode, setViewMode] = useState<"waterfall" | "legacy">(() => {
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === "legacy" ? "legacy" : "waterfall";
    } catch {
      return "waterfall";
    }
  });
  const [selectedIdx, setSelectedIdx] = useState(6);
  const [hoverTip, setHoverTip] = useState<{ x: number; y: number; idx: number } | null>(null);

  function pickViewMode(next: "waterfall" | "legacy") {
    setViewMode(next);
    setHoverTip(null);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      /* Preference persistence is optional */
    }
  }

  const netNum = Number(structure.estimatedNetProfit) || 0;
  const steps = buildWaterfallSteps({
    turnover: Number(turnover) || 0,
    materialCost: Number(grossProfit.materialCost) || 0,
    afterSaleAndFee: (Number(grossProfit.afterSaleCost) || 0) + (Number(grossProfit.thirdPartyFee) || 0),
    adSpendCny: Number(grossProfit.adSpendCny) || 0,
    grossProfit: Number(grossProfit.amount) || 0,
    operatingCost: Number(expenses.recordedSubtotal ?? expenses.registered ?? 0) || 0,
    estimatedNetProfit: netNum,
    isTeamScoped,
    includesPayroll: structure.includesPayroll,
    missingMaterialCostCount: grossProfit.missingMaterialCostCount
  });
  const layout = buildWaterfallLayout(steps, 760, 256);
  const activeCol = layout.columns[selectedIdx] ?? layout.columns[layout.columns.length - 1];
  const tipCol = hoverTip ? layout.columns[hoverTip.idx] : null;

  const positiveItems = structure.items.filter((item) => Number(item.amount) > 0);
  const barTotal = positiveItems.reduce((sum, item) => sum + Math.max(0, Number(item.amount)), 0);

  return (
    <section className="bp-structure-card" aria-label="本期收支结构与预估净利">
      <header className="bp-structure-head">
        <h2>
          {viewMode === "waterfall" ? "本期经营利润瀑布图" : "本期收支结构与预估净利"}{" "}
          <InfoTip
            label="利润瀑布图口径"
            text="从有效开单总业绩出发，逐级扣减料子本钱、售后与第三方扣点、全公司投流成本得出「经营毛利」，再扣减已登记日常运营与已核报销（含已核定薪资）得出「预估净利」。点击任意柱子可锁定下方步骤拆解。"
          />
        </h2>
        <div className="wf-head-right">
          <div className="wf-mode-switch" role="group" aria-label="结构展示模式">
            <button
              type="button"
              aria-pressed={viewMode === "waterfall"}
              onClick={() => pickViewMode("waterfall")}
            >
              瀑布图
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "legacy"}
              onClick={() => pickViewMode("legacy")}
            >
              占比条
            </button>
          </div>
          <span className={"bp-net-summary " + (netNum < 0 ? "is-negative" : "")}>
            预估净利 <strong>{moneyText(structure.estimatedNetProfit)}</strong>
            <small>
              （净利率 {structure.netMargin.toFixed(1)}%{structure.includesPayroll ? "" : "，不含待核工资"}）
            </small>
          </span>
        </div>
      </header>

      {viewMode === "waterfall" ? (
        !layout.hasData ? (
          <div className="wf-empty">当前所选周期与范围暂无可拆解收支数据</div>
        ) : (
          <div className="wf-stage">
            <div className="wf-scroll-hint" aria-hidden="true">← 左右滑动查看完整 7 步利润拆解 →</div>
            <div className="wf-scroll">
              <svg
                className="wf-svg"
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                role="img"
                aria-label="经营利润瀑布图"
                onMouseLeave={() => setHoverTip(null)}
              >
                {layout.ticks.map((tick) => (
                  <g key={tick.value}>
                    <line
                      x1={layout.padL}
                      x2={layout.width - layout.padR}
                      y1={tick.y}
                      y2={tick.y}
                      stroke={tick.isZero ? "#64748b" : "#e5e9e8"}
                      strokeWidth={tick.isZero ? 1.4 : 1}
                      strokeDasharray={tick.isZero ? undefined : "3 4"}
                    />
                    <text
                      x={layout.padL - 8}
                      y={tick.y + 4}
                      textAnchor="end"
                      fontSize={12}
                      fill={tick.isZero ? "#334155" : "#64748b"}
                      className="wf-axis-text"
                    >
                      {tick.value === 0 ? "¥0" : formatCompactYuan(tick.value)}
                    </text>
                  </g>
                ))}

                {layout.columns.map((col) =>
                  col.connector ? (
                    <line
                      key={`conn-${col.idx}`}
                      x1={col.connector.x1}
                      x2={col.connector.x2}
                      y1={col.connector.y}
                      y2={col.connector.y}
                      stroke="#94a3b8"
                      strokeWidth={1.2}
                      strokeDasharray="3 3"
                    />
                  ) : null
                )}

                {layout.columns.map((col) => {
                  const isSelected = selectedIdx === col.idx;
                  return (
                    <g
                      key={col.step.key}
                      className="wf-col-hit"
                      tabIndex={0}
                      role="button"
                      aria-pressed={isSelected}
                      aria-label={`${col.step.label} ${moneyText(col.step.delta)}，步后结余 ${moneyText(col.step.end)}`}
                      onMouseEnter={(e) => {
                        setSelectedIdx(col.idx);
                        setHoverTip({ x: e.clientX, y: e.clientY, idx: col.idx });
                      }}
                      onMouseMove={(e) => {
                        setHoverTip({ x: e.clientX, y: e.clientY, idx: col.idx });
                      }}
                      onMouseLeave={() => setHoverTip(null)}
                      onClick={() => setSelectedIdx(col.idx)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedIdx(col.idx);
                        }
                      }}
                    >
                      {isSelected && (
                        <rect
                          x={col.colLeft}
                          y={layout.padT - 8}
                          width={col.colWidth}
                          height={layout.height - layout.padT - layout.padB + 14}
                          rx={8}
                          fill="#0f766e"
                          fillOpacity={0.06}
                        />
                      )}
                      <rect
                        x={col.x}
                        y={col.top}
                        width={col.barW}
                        height={col.barH}
                        rx={5}
                        fill={col.step.color}
                        opacity={isSelected ? 1 : 0.9}
                        stroke={isSelected ? "#0f172a" : "none"}
                        strokeWidth={isSelected ? 1.5 : 0}
                      />
                      <text
                        x={col.cx}
                        y={col.textY}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={700}
                        fill={col.isNegativeValue ? "#b91c1c" : "#0f172a"}
                        className="wf-val-text"
                      >
                        {col.valLabel}
                      </text>
                      <text
                        x={col.cx}
                        y={layout.height - 14}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={isSelected ? 700 : 500}
                        fill={isSelected ? "#0e2c27" : "#475569"}
                      >
                        {col.step.short}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {activeCol && (
              <div className="wf-inspector" aria-live="polite">
                <div className="wf-insp-left">
                  <span className="wf-swatch" style={{ background: activeCol.step.color }} aria-hidden="true" />
                  <strong>{activeCol.step.label}</strong>
                  <span className="wf-insp-note">{activeCol.step.note}</span>
                </div>
                <div className="wf-insp-metrics">
                  <div>
                    <span>本步金额</span>
                    <b className={activeCol.step.delta < 0 ? "is-neg" : ""}>{moneyText(activeCol.step.delta)}</b>
                  </div>
                  <div>
                    <span>占总业绩</span>
                    <b>{activeCol.sharePct.toFixed(1)}%</b>
                  </div>
                  <div>
                    <span>步后结余</span>
                    <b className={activeCol.step.end < 0 ? "is-neg" : ""}>{moneyText(activeCol.step.end)}</b>
                  </div>
                  {onInspectStep && (
                    <button
                      type="button"
                      className="wf-insp-drill"
                      onClick={() => onInspectStep(activeCol.step.key)}
                    >
                      下钻当日明细 →
                    </button>
                  )}
                </div>
              </div>
            )}

            {hoverTip && tipCol && (
              <div
                className="bp-float-tip"
                role="status"
                style={{
                  left: Math.max(
                    8,
                    typeof window !== "undefined" && hoverTip.x + 244 > window.innerWidth
                      ? hoverTip.x - 236
                      : hoverTip.x + 14
                  ),
                  top: Math.max(
                    10,
                    typeof window !== "undefined"
                      ? Math.min(window.innerHeight - 120, hoverTip.y - 44)
                      : hoverTip.y
                  )
                }}
              >
                <div className="bp-float-tip-title">
                  <span>{tipCol.step.label}</span>
                  <span>{tipCol.sharePct.toFixed(1)}%</span>
                </div>
                <div className="bp-float-tip-row">
                  <span>本步金额</span>
                  <b>{moneyText(tipCol.step.delta)}</b>
                </div>
                <div className="bp-float-tip-row">
                  <span>步后结余</span>
                  <b>{moneyText(tipCol.step.end)}</b>
                </div>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="wf-legacy-wrap">
          <div className="bp-stacked-bar" role="img" aria-label="收支结构占比条">
            {barTotal > 0 ? (
              positiveItems.map((item) => {
                const widthPct = (Math.max(0, Number(item.amount)) / barTotal) * 100;
                return (
                  <span
                    key={item.key}
                    className="bp-bar-seg"
                    style={{
                      width: `${Math.max(widthPct, 1.5)}%`,
                      background: structureColors[item.key] || "#7d8b85"
                    }}
                    title={`${item.label}：${moneyText(item.amount)} (${item.ratio.toFixed(1)}%)`}
                  />
                );
              })
            ) : (
              <span className="bp-bar-empty">暂无可占比收支数据</span>
            )}
          </div>
          <ul className="bp-structure-legend">
            {structure.items.map((item) => (
              <li key={item.key}>
                <i
                  style={{
                    background:
                      Number(item.amount) < 0 && item.key === "netProfit"
                        ? "#b54738"
                        : structureColors[item.key] || "#7d8b85"
                  }}
                />
                <span>{item.label}</span>
                <b>{moneyText(item.amount)}</b>
                <small>{item.ratio.toFixed(1)}%</small>
              </li>
            ))}
          </ul>
          {netNum < 0 && (
            <div className="wf-legacy-warn">
              <span>
                当前预估净利为负，单条占比图仅显示正数费用项而无法体现负向穿零亏损；
              </span>
              <button type="button" className="text-action" onClick={() => pickViewMode("waterfall")}>
                切换瀑布图查看亏损拆解 →
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
