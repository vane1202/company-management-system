import { useEffect, useState } from "react";
import { toast } from "../Toast";
import {
  bossDayDetailApi,
  copyToClipboard,
  formatBossDayReview,
  type BossDayDetailData
} from "./bossPhase3";

export type DayDetailTab = "orders" | "ads" | "ops";
export type DayOrderFilter = "all" | "anomaly" | "live" | "private";

function moneyText(v: string | number | null | undefined): string {
  if (v == null || v === "") return "—";
  const num = Number(v);
  if (!Number.isFinite(num)) return "—";
  const abs = Math.abs(num).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return num < 0 ? `-¥${abs}` : `¥${abs}`;
}

export function BossDayDetailDrawer({
  open,
  date,
  availableDates,
  teamId,
  scopeLabel,
  initialTab,
  initialOrderFilter,
  feeRateThreshold,
  minMarginThreshold,
  onChangeDate,
  onClose,
  onOpenOrder
}: {
  open: boolean;
  date: string;
  availableDates: string[];
  teamId: string;
  scopeLabel: string;
  initialTab: DayDetailTab;
  initialOrderFilter: DayOrderFilter;
  feeRateThreshold: number;
  minMarginThreshold: number;
  onChangeDate: (nextDate: string) => void;
  onClose: () => void;
  onOpenOrder?: (orderId: string) => void;
}) {
  const [tab, setTab] = useState<DayDetailTab>(initialTab);
  const [orderFilter, setOrderFilter] = useState<DayOrderFilter>(initialOrderFilter);
  const [detail, setDetail] = useState<BossDayDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setOrderFilter(initialOrderFilter);
    }
  }, [open, initialTab, initialOrderFilter]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !date) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ date });
    if (teamId) params.set("teamId", teamId);

    fetch(bossDayDetailApi + "?" + params.toString(), {
      signal: controller.signal,
      cache: "no-store",
      credentials: "include"
    })
      .then(async (res) => {
        const payload = await res.json();
        if (!res.ok || payload.version !== "boss-day-detail/v1") {
          throw new Error(payload.error || "当日明细加载失败");
        }
        if (!controller.signal.aborted) {
          setDetail(payload as BossDayDetailData);
          setLoading(false);
        }
      })
      .catch((cause) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "当日明细加载失败");
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, date, teamId]);

  if (!open) return null;

  const sortedDates = availableDates.length > 0 ? availableDates : [date];
  const dateIdx = sortedDates.indexOf(date);
  const prevDate = dateIdx > 0 ? sortedDates[dateIdx - 1] : null;
  const nextDate = dateIdx >= 0 && dateIdx < sortedDates.length - 1 ? sortedDates[dateIdx + 1] : null;

  const s = detail?.summary;
  const anomalyReasons: string[] = [];
  if (s) {
    if (s.feeRate > feeRateThreshold) {
      anomalyReasons.push(`投流费比 ${s.feeRate.toFixed(1)}% 高于阈值 (${feeRateThreshold}%)`);
    }
    if (s.missingMaterialCostCount > 0) {
      anomalyReasons.push(`存在 ${s.missingMaterialCostCount} 单待补本价`);
    }
    if (s.orderCount > 0 && s.grossMargin < minMarginThreshold) {
      anomalyReasons.push(`日经营毛利率 ${s.grossMargin.toFixed(1)}% 低于阈值 (${minMarginThreshold}%)`);
    }
    if (Number(s.grossProfit) < 0) {
      anomalyReasons.push(`当日经营毛利为负 (${moneyText(s.grossProfit)})`);
    }
  }

  const allOrders = detail?.orders ?? [];
  const filteredOrders = allOrders.filter((o) => {
    if (orderFilter === "anomaly") {
      return o.missingMaterialCost || (o.grossMargin !== null && o.grossMargin < 20);
    }
    if (orderFilter === "live") return o.channel === "live";
    if (orderFilter === "private") return o.channel === "private";
    return true;
  });

  async function handleCopyReview() {
    if (!detail) return;
    const ok = await copyToClipboard(formatBossDayReview(detail));
    if (ok) toast.success("已复制当天复盘，可直接粘贴到微信");
    else toast.error("复制失败，请手动复制");
  }

  return (
    <div
      className="bp-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`${date} 经营明细`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bp-sheet">
        <div className="bp-sheet-handle" aria-hidden="true" />
        <header className="bp-sheet-head">
          <div className="bp-sheet-title-wrap">
            <div className="bp-sheet-title-row">
              <h3>{date} 经营明细</h3>
              <span className={"bp-scope-badge " + (teamId ? "is-team" : "is-company")}>
                {scopeLabel}
              </span>
            </div>
            <div className="bp-day-stepper">
              <button
                type="button"
                className="secondary"
                disabled={!prevDate}
                onClick={() => prevDate && onChangeDate(prevDate)}
              >
                ‹ 前一天
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!nextDate}
                onClick={() => nextDate && onChangeDate(nextDate)}
              >
                后一天 ›
              </button>
            </div>
          </div>
          <button
            type="button"
            className="bp-sheet-close"
            aria-label="关闭当日明细"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="bp-sheet-body">
          {error ? (
            <p className="error" role="alert">{error}</p>
          ) : loading && !detail ? (
            <p className="bp-sheet-loading" role="status">正在加载 {date} 明细…</p>
          ) : detail && s ? (
            <>
              {anomalyReasons.length > 0 && (
                <div className="bp-day-anomaly-banner" role="status">
                  <strong>当日异常关注：</strong>
                  <span>{anomalyReasons.join("；")}</span>
                </div>
              )}

              <div className="bp-day-kpis">
                <div className="bp-day-kpi">
                  <span>有效业绩</span>
                  <strong>{moneyText(s.total)}</strong>
                  <small>{s.orderCount} 单</small>
                </div>
                <div className="bp-day-kpi">
                  <span>经营毛利</span>
                  <strong className={Number(s.grossProfit) < 0 ? "is-neg" : ""}>
                    {moneyText(s.grossProfit)}
                  </strong>
                  <small>毛利率 {s.grossMargin.toFixed(1)}%</small>
                </div>
                <div className="bp-day-kpi">
                  <span>投流消耗</span>
                  <strong>{moneyText(s.adSpendCny)}</strong>
                  <small>
                    费比 {s.feeRate.toFixed(1)}% · ROI {s.roi != null ? s.roi.toFixed(2) : "—"}
                  </small>
                </div>
                <div className="bp-day-kpi">
                  <span>运营 + 报销</span>
                  <strong>{moneyText(s.operatingCost)}</strong>
                  <small>{detail.isTeamScoped ? "运营全公司 + 本组报销" : "全公司已登记"}</small>
                </div>
              </div>

              <div className="bp-drawer-tabs" role="tablist" aria-label="当日明细分类">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "orders"}
                  onClick={() => setTab("orders")}
                >
                  成交订单 ({allOrders.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "ads"}
                  onClick={() => setTab("ads")}
                >
                  投流消耗 ({detail.ads.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "ops"}
                  onClick={() => setTab("ops")}
                >
                  运营与报销 ({detail.opsRecords.length})
                </button>
              </div>

              {tab === "orders" && (
                <>
                  <div className="bp-filter-pills" role="group" aria-label="订单状态过滤">
                    {(
                      [
                        ["all", "全部"],
                        ["anomaly", "仅看异常"],
                        ["live", "直播间"],
                        ["private", "客服私推"]
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        aria-pressed={orderFilter === key}
                        onClick={() => setOrderFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {filteredOrders.length === 0 ? (
                    <p className="empty-state">当前筛选条件下暂无订单记录</p>
                  ) : (
                    <div className="bp-detail-list">
                      {filteredOrders.map((o) => {
                        const isThin = o.grossMargin !== null && o.grossMargin < 20;
                        return (
                          <article className="bp-detail-card" key={o.id}>
                            <div className="bp-detail-card-top">
                              <div className="bp-detail-card-title">
                                <strong>{o.orderRef}</strong>
                                <span className={"bp-badge " + (o.channel === "private" ? "is-muted" : "is-ok")}>
                                  {o.channel === "private" ? "私推" : "直播间"}
                                </span>
                                {o.missingMaterialCost ? (
                                  <span className="bp-badge is-warn">待补本价</span>
                                ) : isThin ? (
                                  <span className="bp-badge is-danger">
                                    薄利 {o.grossMargin!.toFixed(1)}%
                                  </span>
                                ) : (
                                  <span className="bp-badge is-ok">
                                    毛利 {moneyText(o.grossProfit)} ({o.grossMargin?.toFixed(1)}%)
                                  </span>
                                )}
                              </div>
                              <b className="bp-detail-card-amount">{moneyText(o.amount)}</b>
                            </div>
                            <div className="bp-detail-card-meta">
                              <span>
                                客户：{o.customerLabel} · {o.roomName} · {o.teamName} ({o.operatorName})
                              </span>
                              <span>
                                料本：{o.materialCost != null ? moneyText(o.materialCost) : "待补录"}
                                {Number(o.afterSaleCost) > 0 ? ` ｜ 售后：${moneyText(o.afterSaleCost)}` : ""}
                              </span>
                            </div>
                            {onOpenOrder && (
                              <div className="bp-detail-card-actions">
                                <button
                                  type="button"
                                  className="bp-card-action-btn"
                                  onClick={() => onOpenOrder(o.id)}
                                >
                                  查看订单档案 ›
                                </button>
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {tab === "ads" && (
                <>
                  {detail.isTeamScoped && (
                    <p className="bp-scope-hint">注：投流账户消耗按全公司人设/账户口径核算，不拆分单个客服小组。</p>
                  )}
                  {detail.ads.length === 0 ? (
                    <p className="empty-state">当日暂无已登记投流消耗</p>
                  ) : (
                    <div className="bp-detail-list">
                      {detail.ads.map((a) => {
                        const highCpl = a.cplUsd != null && Number(a.cplUsd) > 12;
                        const lowBal = a.balanceUsd != null && Number(a.balanceUsd) < 30;
                        return (
                          <article className="bp-detail-card" key={a.id}>
                            <div className="bp-detail-card-top">
                              <div className="bp-detail-card-title">
                                <strong>{a.adAccountRef}</strong>
                                <span className="bp-badge is-muted">{a.platform}</span>
                                <span className="bp-badge is-ok">{a.personaName}</span>
                              </div>
                              <b className="bp-detail-card-amount">${a.spendUsd}</b>
                            </div>
                            <div className="bp-detail-card-meta">
                              <span>折合人民币：约 {moneyText(a.spendCny)}</span>
                              <span>
                                咨询进粉：{a.consultCount ?? "—"} ｜ 单粉成本：
                                <em className={highCpl ? "bp-inline-flag is-danger" : ""}>
                                  {a.cplUsd != null ? `$${a.cplUsd}` : "—"}
                                </em>
                                {a.balanceUsd != null && (
                                  <>
                                    {" "}｜ 余额：
                                    <em className={lowBal ? "bp-inline-flag is-warn" : ""}>
                                      ${a.balanceUsd}{lowBal ? " (偏低)" : ""}
                                    </em>
                                  </>
                                )}
                              </span>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {tab === "ops" && (
                <>
                  {detail.opsRecords.length === 0 ? (
                    <p className="empty-state">当日暂无已登记运营开销或已核报销</p>
                  ) : (
                    <div className="bp-detail-list">
                      {detail.opsRecords.map((r) => (
                        <article className="bp-detail-card" key={r.id}>
                          <div className="bp-detail-card-top">
                            <div className="bp-detail-card-title">
                              <strong>{r.categoryLabel}</strong>
                              <span className={"bp-scope-badge " + (r.scope === "team" ? "is-team" : "is-company")}>
                                {r.scope === "team" ? "本组" : "全公司"}
                              </span>
                            </div>
                            <b className="bp-detail-card-amount">{moneyText(r.amount)}</b>
                          </div>
                          <div className="bp-detail-card-meta">
                            <span>用途：{r.purpose}</span>
                            <span>经办：{r.operator} ｜ 凭证：{r.proof}</span>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>

        <footer className="bp-sheet-foot">
          <div className="bp-sheet-foot-actions">
            <button
              type="button"
              className="primary"
              disabled={!detail}
              onClick={() => void handleCopyReview()}
            >
              复制当天复盘发微信
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              关闭
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
