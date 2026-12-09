import { isServiceAccount } from './serviceAccounts';
import { useEffect, useState, type ReactNode } from "react";
import type { api } from "./api";
import type { Page } from "./access";
import { DashboardIcon } from "./DashboardIcon";
import { reportingOverview } from "./dashboardOverview";
import { missingReporters, yuan } from "./dashboardDisplay";
import { InfoTip } from "./InfoTip";
import { toErrorMessage } from "./errors";
import { moduleDescription } from "./moduleDescriptions";
import { loadAdminHome, loadSupervisorHome, loaded } from "./roleHomeData";
import { Skeleton } from "./Skeleton";

type Navigate = (page: Page) => void;
function HomeHeading({ title, subtitle, loading, refresh }: { title: string; subtitle: string; loading: boolean; refresh: () => void }) {
  return <header className="role-home-heading"><div><h1>{title}</h1><p>{subtitle}</p></div><button type="button" className="overview-refresh" disabled={loading} onClick={refresh}><DashboardIcon name="refresh" />{loading ? "读取中" : "刷新"}</button></header>;
}
/** 紧凑标题：标题、日期与刷新图标同一行（主管首页手机首屏用）。 */
function CompactHeading({ title, caption, loading, refresh }: { title: string; caption: string; loading: boolean; refresh: () => void }) {
  return <header className="role-home-heading role-home-heading-compact"><h1>{title}</h1><span className="role-heading-caption">{caption}</span><button type="button" className="overview-refresh boss-refresh-icon" disabled={loading} aria-label={loading ? "读取中" : "刷新数据"} title="刷新数据" onClick={refresh}><DashboardIcon name="refresh" /></button></header>;
}
/** 当日跟进汇报可含往日客户，人数独立展示，不画新增客户占比。 */
function FanStateBar({replied,readNoReply,unread,invalid}:{total:number|null;replied:number|null;readNoReply:number|null;unread:number|null;invalid:number|null}){
 return <section className="fan-state" aria-label="当日沟通汇报"><div className="fan-state-title"><strong>当日沟通汇报</strong><InfoTip label="沟通状态口径" text="当日跟进可包含往日承接客户，四项独立展示，不作为今日新线索转化率。"/></div><div className="lead-home-preview">{[['正常沟通',replied],['已读不回',readNoReply],['未读',unread],['无效粉',invalid]].map(([label,value])=><div key={String(label)}><span>{label}</span><b>{value??'—'}</b></div>)}</div></section>;
}

function HomeMetric({ label, value, note, page, onNavigate, pending = false }: { label: string; value: ReactNode; note?: string; page: Page; onNavigate: Navigate; pending?: boolean }) {
  // pending：读取中且尚无数据时显示灰色占位，读取完仍为“—”才表示无数据。
  return <button type="button" className="role-metric" onClick={() => onNavigate(page)}><span>{label}<DashboardIcon name="arrow" /></span><strong>{pending ? <Skeleton width="2.6em" height="1em" /> : value ?? "—"}</strong>{note && <small>{note}</small>}</button>;

}
function HomeAction({ page, title, detail, onNavigate }: { page: Page; title: string; detail: string; onNavigate: Navigate }) {
  return <button type="button" className="role-home-action" onClick={() => onNavigate(page)}><DashboardIcon name={page} /><span><strong>{title}</strong><small>{detail}</small></span><DashboardIcon name="arrow" /></button>;
}
function HomeErrors({ errors, retry }: { errors: string[]; retry: () => void }) {
  return errors.length ? <div className="overview-error" role="alert"><strong>部分概览暂不可用</strong>{errors.map(error => <p key={error}>{error}</p>)}<button type="button" onClick={retry}>刷新</button></div> : null;
}
function sourceErrors(sources: [string, PromiseSettledResult<unknown> | undefined][]) {
  return sources.flatMap(([label, result]) => result?.status === "rejected" ? [`${label}：${toErrorMessage(result.reason)}`] : []);
}

export function AdminHome({ onNavigate }: { onNavigate: Navigate }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadAdminHome>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick(value => value + 1);
  useEffect(() => {
    function updateModules(event: Event) {
      const value = (event as CustomEvent<Awaited<ReturnType<typeof api.modules>>>).detail;
      setData(current => current ? { ...current, modules: { status: "fulfilled", value } } : current);
    }
    window.addEventListener("cms:modules-saved", updateModules);
    return () => window.removeEventListener("cms:modules-saved", updateModules);
  }, []);
  useEffect(() => {
    let active = true; setLoading(true);
    loadAdminHome().then(result => { if (active) setData(result); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tick]);
  const users = loaded(data?.users)?.users;
  const employees = users?.filter(user => !isServiceAccount(user.accountKind));
  const teams = loaded(data?.teams)?.teams;
  const activeTeamsCount = teams?.filter(team => team.isActive !== false).length;
  const inactiveTeamsCount = teams ? teams.length - (activeTeamsCount ?? 0) : 0;
  const modules = loaded(data?.modules);
  const moduleEntries = modules ? Object.entries(modules.modules) : null;
  const enabled = moduleEntries?.filter(([, value]) => value).length;
  const unassignedSupervisors = employees?.filter(user => user.role === "cs_supervisor" && user.isActive && !user.managedTeamIds?.length);
  const inactiveEmployees = employees?.filter(user => !user.isActive).length;
  const errors = sourceErrors([["员工账号", data?.users], ["小组", data?.teams], ["模块设置", data?.modules]]);
  return <div className="management-dashboard role-home admin-overview" aria-busy={loading}>
    <HomeHeading title="系统管理概览" subtitle="账号、编制与系统配置" loading={loading} refresh={refresh} />
    {!!unassignedSupervisors?.length && <aside className="admin-warning"><strong>配置待完善</strong><button type="button" className="secondary" onClick={() => onNavigate("people")}>待分配主管 {unassignedSupervisors.length} 人 →</button></aside>}
    <div className="role-kpis" data-attention={!!unassignedSupervisors?.length} aria-label="系统配置概况">
      <HomeMetric label="员工登录账号" value={employees?.length} note={employees ? `启用 ${employees.filter(user => user.isActive).length} · 停用 ${inactiveEmployees}` : undefined} page="people" onNavigate={onNavigate} pending={loading && !data} />
      <HomeMetric label="启用小组" value={activeTeamsCount} note={teams ? (inactiveTeamsCount > 0 ? `已停用 ${inactiveTeamsCount} 组 · 历史留存` : "维护归属与主管权限") : undefined} page="people" onNavigate={onNavigate} pending={loading && !data} />
      <HomeMetric label="待分配主管" value={unassignedSupervisors?.length} note="设置主管负责的小组" page="people" onNavigate={onNavigate} pending={loading && !data} />
      <HomeMetric label="启用模块" value={enabled} note={moduleEntries ? `共 ${moduleEntries.length} 个业务模块` : undefined} page="modules" onNavigate={onNavigate} pending={loading && !data} />
    </div>
    <HomeErrors errors={errors} retry={refresh} />
    <div className="role-detail-grid admin-columns">
      <section className="role-home-panel"><div className="role-panel-title"><h2>模块状态</h2><button type="button" className="text-action" onClick={() => onNavigate("modules")}>管理<DashboardIcon name="arrow" /></button></div>
        {moduleEntries?.map(([key, value]) => <div className="role-status-row" key={key}><div className="admin-module-status-copy"><strong>{modules?.labels[key] ?? key}</strong><small>{moduleDescription(key)}</small></div><span className={`role-status ${value ? "is-on" : "is-off"}`}>{value ? "已启用" : "已停用"}</span></div>)}
        {!moduleEntries && <p className="panel-note">{loading ? "正在读取模块状态…" : "模块状态暂不可用。"}</p>}
      </section>
    <section className="role-home-panel"><div className="role-panel-title"><h2>职责与快捷设置</h2></div><p className="notice">管理员维护系统配置。客服接待账号由本组主管管理。</p><div className="role-action-list admin-quick-actions">
      <HomeAction page="people" title="账号与小组管理" detail="开通或停用员工账号、调整角色权限与主管负责小组" onNavigate={onNavigate} />
      <HomeAction page="modules" title="模块与系统设置" detail="控制业务模块启停，配置加粉补报业务日窗口" onNavigate={onNavigate} />
    </div></section>
    </div>
    <p className="role-home-scope">本账号管理系统配置，无业务数据查看或修改权限。员工账号数不含公司客服接待账号。</p>
  </div>;
}

export function SupervisorHome({ today, onNavigate }: { today: string; onNavigate: Navigate }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadSupervisorHome>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const refresh = () => setTick(value => value + 1);
  useEffect(() => {
    let active = true; setLoading(true);
    loadSupervisorHome(today).then(result => { if (active) setData(result); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [today, tick]);
  const teams = loaded(data?.fans)?.teams;
  const orders = loaded(data?.orders);
  const accounts = loaded(data?.accounts)?.accounts;
  const reporting = teams ? reportingOverview(teams) : null;
  const noScope = teams?.length === 0;
  const total = (key: "totalAdded" | "validToday" | "commReplied" | "commReadNoReply" | "commUnread" | "commInvalid") => teams && !noScope && teams.every(team => team[key] != null) ? teams.reduce((sum, team) => sum + (team[key] ?? 0), 0) : null;
  const missingList = missingReporters(teams);
  // 与 BOSS 首页“直播间营业额”同口径：后端按开单卡料价＋代购费汇总，不含追加收费，排除跑单与历史退款标记源单。
  const turnover = orders?.totals.turnover ?? null;
  const turnoverCount = orders ? orders.totals.turnoverCount ?? orders.orders.filter(order => order.status !== "refunded" && !order.cancelled).length : null;
  const errors = sourceErrors([["本组加粉", data?.fans], ["本组订单", data?.orders], ["本组接待账号", data?.accounts]]);
  return <div className="management-dashboard role-home supervisor-home" aria-busy={loading}>
    <CompactHeading title="本组工作台" caption={`${today} · 今日`} loading={loading} refresh={refresh} />
    {noScope ? <section className="role-home-panel role-empty"><h2>尚未分配负责小组</h2><p>请联系后台管理员设置负责小组，设置后可查看组内数据并登记客服接待账号。</p></section> : <>
      <div className="role-kpis" aria-label="本组今日加粉概况">
        <HomeMetric label="加粉总数" value={total("totalAdded")} page="summary" onNavigate={onNavigate} pending={loading && !data} />
        <HomeMetric label="今日有效" value={total("validToday")} page="summary" onNavigate={onNavigate} pending={loading && !data} />
        <HomeMetric label="取得沟通" value={total("commReplied")} page="summary" onNavigate={onNavigate} pending={loading && !data} />
        <HomeMetric label="无效客源" value={total("commInvalid")} page="summary" onNavigate={onNavigate} pending={loading && !data} />
      </div>
      <section className="role-home-panel role-order-preview"><div className="role-panel-title"><h2>今日订单概况<InfoTip label="营业额口径" text="与 BOSS 首页营业额同一口径：只计开单卡的料价和代购费，按开单卡日期统计；设计雕刻等追加收费另列，不计入；已登记跑单和历史退款标记的订单不计入。人民币。" /></h2><button type="button" className="text-action" onClick={() => onNavigate("orders")}>全部消费<DashboardIcon name="arrow" /></button></div><div className="role-order-values"><div><span>营业额</span><strong>{yuan(turnover)}</strong></div><div><span>有效开单</span><strong>{turnoverCount ?? "—"}<small>笔</small></strong></div></div></section>

      {missingList.length > 0 && <section className="role-missing" aria-label="今日未报账号"><strong>今日未报 {missingList.length}</strong><div className="missing-chips">{missingList.map(item => <button type="button" key={item.userId} className="missing-chip" title={`${item.teamName} · 今日未报，点击查看加粉明细`} onClick={() => onNavigate("summary")}>{item.displayName}</button>)}</div><button type="button" className="text-action" onClick={() => onNavigate("summary")}>明细<DashboardIcon name="arrow" /></button></section>}
      <details className="role-home-panel role-communication"><summary>当日沟通详情</summary><FanStateBar total={total("totalAdded")} replied={total("commReplied")} readNoReply={total("commReadNoReply")} unread={total("commUnread")} invalid={total("commInvalid")} /></details>

    </>}
    <HomeErrors errors={errors} retry={refresh} />
    {!noScope && <section className="role-home-panel"><div className="role-panel-title"><h2>本组加粉日报填报进度<InfoTip label="填报口径" text="按接待账号及原员工账号计数，多主页不重复计数。填报 0 仍计为已报。" /></h2><button type="button" className="text-action" onClick={() => onNavigate("summary")}>查看明细<DashboardIcon name="arrow" /></button></div>
      <div className="role-reporting-line"><strong>{reporting?.reported ?? "—"}<small> / {reporting?.expected ?? "—"} 账号</small></strong><span>{reporting?.percentage == null ? reporting ? "暂无应报账号" : "暂不可用" : `完成 ${reporting.percentage}%`}</span></div>
      <progress className="reporting-progress" aria-label="本组今日加粉填报完成度" max={reporting?.expected || 1} value={reporting?.reported ?? 0} />
      {teams?.map(team => <div className="role-team-row" key={team.teamId}><div><strong>{team.teamName}</strong><small>已报 {team.reportedCount} / 应报 {team.expectedCount}</small></div><span>未报 {team.missingCount}</span></div>)}
      {!!teams?.some(team => team.statsIncomplete) && <p className="data-flag">含未分类旧记录 · 状态统计不完整</p>}
    </section>}
    <section className="role-home-panel"><div className="role-panel-title"><h2>客服账号管理</h2><span>{accounts ? `${accounts.length} 个已登记` : "—"}</span></div><p className="role-account-split">{accounts ? <>启用 <b>{accounts.filter(account => account.isActive).length}</b> · 停用 <b>{accounts.filter(account => !account.isActive).length}</b></> : loading ? "正在读取接待账号列表…" : "接待账号列表暂不可用"}</p><div className="role-action-list"><HomeAction page="csAccounts" title="登记与维护接待账号" detail="发放一次性登记码、更新本组接待账号" onNavigate={onNavigate} /></div></section>
    <p className="role-home-scope">数据范围<InfoTip label="数据范围说明" text="仅汇总已授权小组。加粉与订单按业务日的小组归属读取；历史筛选请进入对应明细。" /></p>
  </div>;
}
