import { useRef, useState } from "react";
import { yuan } from "./dashboardDisplay";
import type { PersonalFanPreset, PersonalFans, PersonalFillOverview } from "./leadApi";

const fanPeriods = [["day", "今日"], ["week", "本周"], ["month", "本月"]] as const;
const followupFilters = [["all", "全部"], ["pending", "待回访"], ["closed", "已成交"], ["lost", "已流失"]] as const;
type FollowupFilter = (typeof followupFilters)[number][0];

export type CsHomeFollowupItem = {
  id: string;
  name: string;
  meta: string;
  stage: "pending" | "closed" | "lost";
  badge: string;
  overdue?: boolean;
};

export function CsFillOverview({
  data,
  fans,
  preset,
  onPreset,
  fanError,
  onQuickLead,
  onQuickDeal,
  followups,
  dueCount,
  overdueCount,
  onOpenCustomer,
}: {
  data: PersonalFillOverview | null;
  fans: PersonalFans | null;
  preset: PersonalFanPreset;
  onPreset: (value: PersonalFanPreset) => void;
  fanError?: string;
  onQuickLead?: () => void;
  onQuickDeal?: () => void;
  followups?: CsHomeFollowupItem[];
  dueCount?: number;
  overdueCount?: number;
  onOpenCustomer?: (id: string) => void;
}) {
  const [followupFilter, setFollowupFilter] = useState<FollowupFilter>("all");
  const followupListRef = useRef<HTMLDivElement>(null);

  const confirmed = data?.commission;
  const estimate = data?.commissionEstimate;
  const commission = confirmed ?? estimate?.amount;
  const invalid = fans?.invalid;
  const validFans = fans && invalid != null ? Math.max(0, fans.added - invalid) : null;
  const fanRate = fans && validFans != null && fans.added > 0 ? Math.round((validFans / fans.added) * 100) : 0;

  const liveNum = data ? Number(data.liveAmount || 0) : 0;
  const privateNum = data ? Number(data.privateAmount || 0) : 0;
  const totalSalesAmount = data ? (Math.round((liveNum + privateNum) * 100) / 100).toFixed(2) : null;

  const pendingCount = estimate?.pendingCount ?? 0;
  const settlePct = !data
    ? 0
    : confirmed != null
      ? 100
      : data.orderCount > 0
        ? Math.max(0, Math.min(100, Math.round(((data.orderCount - pendingCount) / data.orderCount) * 100)))
        : 0;
  const ringLabel = !data ? "加载中" : confirmed != null ? "已核定" : data.orderCount > 0 ? "已核算" : "待开单";
  const ringR = 21;
  const ringC = 2 * Math.PI * ringR;
  const ringDash = ringC * (settlePct / 100);

  const channels = [
    { label: "直播间", count: data?.liveCount, amount: data?.liveAmount },
    { label: "私推", count: data?.privateCount, amount: data?.privateAmount },
  ];

  const commissionHint = confirmed == null && estimate?.pendingCount
    ? `${estimate.amount != null ? "另有 " : ""}${estimate.pendingCount} 笔待核算`
    : confirmed == null && estimate?.welfareCents
      ? `已扣福利品 ${yuan((estimate.welfareCents / 100).toFixed(2))}`
      : commission != null && confirmed == null
        ? "以财务核算为准"
        : "按有效开单核算";

  const visibleFollowups = (followups ?? []).filter(item => followupFilter === "all" || item.stage === followupFilter);

  function jumpToPendingFollowups() {
    setFollowupFilter("pending");
    followupListRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  return (
    <section className="cs-fill-overview cs-home-clean" aria-label="个人看板">
      {(onQuickLead || onQuickDeal) && (
        <div className="cs-clean-actions">
          <span className="cs-clean-caption">个人概览 · 人民币计价</span>
          <div className="cs-clean-action-group">
            {onQuickLead && (
              <button type="button" className="secondary cs-clean-btn-outline" onClick={onQuickLead}>
                + 客资
              </button>
            )}
            {onQuickDeal && (
              <button type="button" className="cs-clean-btn-primary" onClick={onQuickDeal}>
                + 登记成交
              </button>
            )}
          </div>
        </div>
      )}

      <div className="cs-clean-main">
        <article className="card cs-clean-card cs-clean-sales-card">
          <div className="cs-clean-sales-top">
            <div className="cs-clean-sales-head">
              <div className="cs-clean-title-line">
                <h2>本月业绩</h2>
                <span className="cs-clean-meta">{data ? `· ${data.orderCount} 单` : ""}</span>
              </div>
              <div className="cs-overview-metric">
                <strong>{totalSalesAmount != null ? yuan(totalSalesAmount) : "—"}</strong>
                <span className="cs-clean-pill is-mint">{data ? `有效 ${data.orderCount} 单` : "统计中"}</span>
              </div>
            </div>
            <div className="cs-clean-ring-box" aria-label={`${ringLabel} ${settlePct}%`}>
              <div className="cs-clean-ring">
                <svg width="54" height="54" viewBox="0 0 54 54" aria-hidden="true">
                  <circle cx="27" cy="27" r={ringR} fill="none" stroke="#E8ECEB" strokeWidth="4.5" />
                  <circle
                    cx="27"
                    cy="27"
                    r={ringR}
                    fill="none"
                    stroke="#2F6F5E"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeDasharray={`${ringDash} ${ringC}`}
                  />
                </svg>
                <span>{data ? `${settlePct}%` : "—"}</span>
              </div>
              <small>{ringLabel}</small>
            </div>
          </div>

          <dl className="cs-sales-breakdown">
            {channels.map(({ label, count, amount }) => (
              <div key={label}>
                <dt>
                  {label}
                  <span>{count != null ? `${count}单` : "—"}</span>
                </dt>
                <dd>{yuan(amount).replace("¥", "")}</dd>
              </div>
            ))}
          </dl>
        </article>

        <div className="cs-clean-kpi-pair">
          <article className="card cs-clean-card cs-clean-kpi">
            <div className="cs-clean-kpi-head">
              <h2>本月提成</h2>
              <span className="cs-clean-pill is-mint">
                {confirmed != null ? "已核定" : commission != null ? "预估" : "待定"}
              </span>
            </div>
            <div className="cs-overview-metric">
              <strong>
                {commission != null ? yuan(commission) : !data ? "—" : estimate ? "待核算" : "待财务核定"}
              </strong>
            </div>
            <small className="hint">{commissionHint}</small>
          </article>

          {dueCount != null ? (
            <button
              type="button"
              className="card cs-clean-card cs-clean-kpi cs-clean-kpi-btn"
              onClick={jumpToPendingFollowups}
            >
              <div className="cs-clean-kpi-head">
                <h2>待跟进</h2>
                <span className={`cs-clean-pill ${overdueCount ? "is-amber" : "is-mint"}`}>
                  {overdueCount ? `${overdueCount} 位待回访` : "今日清单"}
                </span>
              </div>
              <div className="cs-overview-metric">
                <strong>{dueCount}</strong>
                <span className="cs-clean-unit">位</span>
              </div>
              <small className="hint">点按下方清单回访</small>
            </button>
          ) : (
            <article className="card cs-clean-card cs-clean-kpi">
              <div className="cs-clean-kpi-head">
                <h2>有效客资</h2>
                <span className="cs-clean-pill is-mint">{fans ? `有效率 ${fanRate}%` : "统计中"}</span>
              </div>
              <div className="cs-overview-metric">
                <strong>{validFans != null ? validFans : "—"}</strong>
                {validFans != null && <span className="cs-clean-unit">人</span>}
              </div>
              <small className="hint">正常沟通 {fans ? `${fans.replied} 人` : "—"}</small>
            </article>
          )}
        </div>
      </div>

      <div className="cs-clean-side">
        <article className="card cs-clean-card cs-clean-fans-card">
          <header className="cs-fans-heading">
            <h2>加粉数据</h2>
            <div className="fill-pills cs-fans-period" role="group" aria-label="加粉数据周期">
              {fanPeriods.map(([key, label]) => (
                <button
                  type="button"
                  className="secondary"
                  key={key}
                  aria-pressed={preset === key}
                  onClick={() => onPreset(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </header>

          <div className="cs-clean-fans-summary">
            <div className="cs-overview-metric">
              <strong>{fans ? fans.added : "—"}</strong>
              <span className="cs-clean-unit">{fans ? "人 · 新增客资" : "新增客资"}</span>
            </div>
            <span className="cs-clean-rate">{fans ? `有效率 ${fanRate}%` : ""}</span>
          </div>

          <div className="cs-clean-progress" aria-hidden="true">
            <div style={{ width: `${fanRate}%` }} />
          </div>

          <dl className="cs-fans-breakdown cs-clean-fans-grid">
            <div>
              <dt>有效</dt>
              <dd>{validFans != null ? `${validFans}` : "—"}</dd>
            </div>
            <div>
              <dt>正常沟通</dt>
              <dd className="is-accent">{fans ? `${fans.replied}` : "—"}</dd>
            </div>
            <div>
              <dt>无效</dt>
              <dd className="is-muted">{invalid != null ? `${invalid}` : "—"}</dd>
            </div>
          </dl>
          {fanError && <small className="error" role="alert">{fanError}</small>}
        </article>

        {followups && (
          <article ref={followupListRef} className="card cs-clean-card cs-clean-followup-card">
            <header className="cs-clean-list-head">
              <h2>今日跟进清单</h2>
              <div className="cs-clean-list-filters" role="group" aria-label="跟进状态筛选">
                {followupFilters.map(([key, label]) => (
                  <button
                    type="button"
                    key={key}
                    className="secondary"
                    aria-pressed={followupFilter === key}
                    onClick={() => setFollowupFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </header>

            {visibleFollowups.length === 0 ? (
              <div className="cs-clean-empty">
                <strong>当前筛选下暂无待跟进客户</strong>
                <small>可切换上方状态或点击「全部」查看</small>
              </div>
            ) : (
              <div className="cs-clean-list">
                {visibleFollowups.slice(0, 6).map(item => (
                  <button
                    type="button"
                    key={item.id}
                    className="secondary cs-clean-row"
                    onClick={() => onOpenCustomer?.(item.id)}
                  >
                    <span className="cs-clean-row-main">
                      <strong>{item.name}</strong>
                      <small>{item.meta}</small>
                    </span>
                    <span className="cs-clean-row-right">
                      <span className={`cs-clean-pill is-${item.stage}`}>{item.badge}</span>
                      <span className="cs-clean-chevron" aria-hidden="true">›</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </article>
        )}
      </div>
    </section>
  );
}
