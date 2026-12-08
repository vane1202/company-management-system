import { CustomerOrderDrawer } from "./CustomerOrderDrawer";
import ReimbursementWorkspace from "./demo/ReimbursementWorkspace";
import { useEffect, useRef, useState } from "react";
import { api, type CsAccount, type Order, type OrderPerformanceAdjustment, type User } from "./api";
import { formatPerfDate, summarizeFormalOrders } from "./csPerformanceModel";
import { yuan } from "./dashboardDisplay";
import { csFillPageFromPath, csFillPageIds, csFillPages, type CsFillPage } from "./fillEntries";
import { DashboardIcon } from "./DashboardIcon";
import { dashboardPresetRange } from "./dates";
import { toErrorMessage } from "./errors";
import { OrderStatusTags, StatusFilterBar } from "./OrderStatusTagView";
import { apiOrderFacts, classifyOrderStatus, matchesStatusFilter, type StatusFilter } from "./orderStatusTags";
import { LeadWorkspace } from "./LeadWorkspace";
import { Field, OrderDetail } from "./OrderWorkspace";
import { CsCustomerBook } from "./CsCustomerBook";
import { CsDailyReportButton } from "./CsDailyReportDialog";
import { loadFanDailyReport, loadOrderDailyReport } from "./csDailyReportLive";
import { CsFillOverview } from "./CsFillOverview";
import { leadApi, type PersonalFillOverview, type PersonalFanPreset, type PersonalFans } from "./leadApi";
import { PeriodToolbar, type StandardPreset } from "./PeriodToolbar";
import { RequestCsBinding } from "./CsBindingControls";
import { isServiceAccount } from "./serviceAccounts";
import "./demo/customer-fill.css";
import "./fill-ui.css";
import "./demo/role-workbenches.css";

export function CsWorkbench({
  today,
  user,
  dailyReportEnabled,
  onLogout,
  onDeviceActivated
}: {
  today: string;
  user: User;
  dailyReportEnabled: boolean;
  onLogout: () => void;
  onDeviceActivated: (user: User) => void | Promise<void>;
}) {
  const isEmployeeAccount = !isServiceAccount(user.accountKind);
  const [page, setPage] = useState<CsFillPage>(() => csFillPageFromPath(window.location.pathname, isEmployeeAccount));
  const [accounts, setAccounts] = useState<CsAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [detail,setDetail]=useState<{id:string;tab?:"cost"|"payment";from:"performance"|"leads";customerLeadId?:string|null}|null>(null);
  const [archiveDetailOpen,setArchiveDetailOpen]=useState(false);
  const [pendingLeadId,setPendingLeadId]=useState("");
  const [orderRevision,setOrderRevision]=useState(0);
  const [leadCreateTick,setLeadCreateTick]=useState(0);
  const [homeRevision,setHomeRevision]=useState(0);
  const homeDealBtnRef=useRef<HTMLButtonElement>(null);
  const returnFromCreateRef=useRef<{page:CsFillPage;scrollY:number}|null>(null);
  const orderReturnScrollRef=useRef(0);
  const orderOpenerRef=useRef<HTMLElement|null>(null);

  useEffect(() => {
    let active = true;
    setLoadingAccounts(isEmployeeAccount);
    setAccounts([]);
    setAccountId("");
    setAccountError("");
    if (isEmployeeAccount) api
      .csAccounts()
      .then(data => {
        if (!active) return;
        setAccounts(data.accounts.filter(item => item.isActive));
        setAccountError("");
      })
      .catch(cause => {
        if (active) setAccountError(toErrorMessage(cause));
      })
      .finally(() => {
        if (active) setLoadingAccounts(false);
      });
    const onPop = () => {
      setPage(csFillPageFromPath(window.location.pathname, isEmployeeAccount));
      setArchiveDetailOpen(false);
      setDetail(null);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      active = false;
      window.removeEventListener("popstate", onPop);
    };
  }, [today, user.id, isEmployeeAccount]);

  const selectedAccount = accounts.find(item => item.id === accountId) ?? null;

  function navigate(next: CsFillPage) {
    returnFromCreateRef.current = null;
    setDetail(null);
    setArchiveDetailOpen(false);
    setPendingLeadId("");
    const path = csFillPages[next].path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setPage(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openOrderDetail(id: string, tab?: "cost" | "payment", from: "performance" | "leads" = "leads", customerLeadId?: string | null) {
    orderReturnScrollRef.current = window.scrollY;
    orderOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDetail({ id, tab, from, customerLeadId });
    if (from !== "performance") {
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function closeOrderDetail() {
    setDetail(null);
    setOrderRevision(value => value + 1);
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: orderReturnScrollRef.current, behavior: "instant" });
      const opener = orderOpenerRef.current;
      if (opener && opener.isConnected) opener.focus();
    });
  }

  function openCustomerFromOrder(leadId: string) {
    setDetail(null);
    setPendingLeadId(leadId);
    const path = csFillPages.leads.path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setPage("leads");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  useEffect(() => {
    if (detail?.from !== "performance") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (
        document.querySelector(".cs-proof-lightbox") ||
        document.querySelector("dialog[open]") ||
        document.querySelector(".cs-cancel-sheet")
      ) {
        return;
      }
      event.preventDefault();
      closeOrderDetail();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail]);

  function openQuickLeadFromHome() {
    returnFromCreateRef.current = { page: "home", scrollY: window.scrollY };
    const path = csFillPages.leads.path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setDetail(null);
    setArchiveDetailOpen(false);
    setPage("leads");
    setLeadCreateTick(value => value + 1);
  }

  function handleLeadFormClosed() {
    const ret = returnFromCreateRef.current;
    if (!ret) return;
    returnFromCreateRef.current = null;
    const path = csFillPages[ret.page].path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setPage(ret.page);
    setHomeRevision(value => value + 1);
    window.requestAnimationFrame(() => window.scrollTo({ top: ret.scrollY, behavior: "instant" }));
  }

  const inlineDetail = Boolean(detail && detail.from !== "performance");
  const mainClass = [
    "customer-fill role-desk cs-home-v2 cs-sec-v2",
    page === "leads" && !detail && !archiveDetailOpen ? "cs-archive-v2" : "",
    page === "performance" && (!detail || detail.from === "performance") ? "cs-perf-v2" : "",
    page === "reimbursements" && !detail ? "cs-reim-v2" : "",
    page === "invalid" && !detail ? "cs-invalid-v2" : "",
    inlineDetail || archiveDetailOpen ? "cs-detail-v2" : ""
  ].filter(Boolean).join(" ");

  return (
    <main className={mainClass}>
      <header className="desk-heading cs-mobile-hide-head">
        <div>
          <p className="eyebrow">日常填报</p>
          <h1>{csFillPages[page].title}</h1>
        </div>
        <div className="actions">
          <button type="button" className="secondary" onClick={onLogout}>
            退出
          </button>
        </div>
      </header>

      <section className="card fill-account fill-account-bar" aria-label="填报身份">
        <div className="fill-identity-fields">
          <div className="fill-identity-summary">
            <div>
              <span className="fill-avatar" aria-hidden="true">
                {(user.displayName || "客").slice(0, 1)}
              </span>
              <span className="fill-identity-text">
                <strong>{user.displayName}</strong>
                <span>
                  {isEmployeeAccount ? "已登录客服账号" : "已绑定接待账号"}
                  {isEmployeeAccount && (selectedAccount
                    ? ` · ${selectedAccount.wechatId}`
                    : accounts.length
                      ? ` · 本组可用接待账号 ${accounts.length} 个`
                      : " · 暂未绑定接待账号")}
                </span>
              </span>
            </div>
            <button type="button" className="secondary fill-mobile-logout" onClick={onLogout}>
              退出
            </button>
          </div>
          {isEmployeeAccount && accounts.length > 0 && <Field label="接待账号">
            <select
              aria-label="选择接待账号"
              value={accountId}
              disabled={loadingAccounts}
              onChange={event => setAccountId(event.target.value)}
            >
              <option value="">
                {loadingAccounts
                  ? "正在读取接待账号…"
                  : accounts.length
                    ? "全部接待账号"
                    : "暂无已登记接待账号"}
              </option>
              {accounts.map(account => (
                <option key={account.id} value={account.id}>
                  {account.wechatId}
                  {account.phoneLabel ? ` · ${account.phoneLabel}` : ""}
                </option>
              ))}
            </select>
          </Field>}
        </div>
        {page === "leads" && isEmployeeAccount && selectedAccount &&
          <RequestCsBinding key={selectedAccount.id} accountId={selectedAccount.id} onActivate={onDeviceActivated} />}
        {accountError && (
          <p className="error" role="alert">
            {accountError}
          </p>
        )}
      </section>

      <nav className="fill-nav" aria-label="客服工作台导航">
        {csFillPageIds.filter(id => isEmployeeAccount || id !== "reimbursements").map(id => {
          const item = csFillPages[id];
          return <button key={id} type="button" className="secondary" aria-pressed={page === id} aria-label={item.title} onClick={() => navigate(id)}>
            <span className="fill-nav-icon" aria-hidden="true"><DashboardIcon name={item.icon} /></span>
            <span className="fill-nav-full">{item.title}</span><span className="fill-nav-short">{item.shortTitle}</span>
          </button>;
        })}
      </nav>

      <div hidden={inlineDetail}>
        {page==="home"&&<PersonalHome today={today} revision={orderRevision + homeRevision} onQuickLead={openQuickLeadFromHome} onQuickDeal={() => homeDealBtnRef.current?.click()}/>}
        {page==="leads"&&<LeadWorkspace today={today} editable hideHeader={archiveDetailOpen} autoOpenCreate={leadCreateTick} onFormClosed={handleLeadFormClosed}
          platform={selectedAccount?.platform ?? user.servicePlatform} defaultOperatorName={user.displayName}
          dailyReportAction={dailyReportEnabled && <CsDailyReportButton kind="fans" today={today} generate={date =>
            loadFanDailyReport(date, user.displayName, selectedAccount?.platform ?? user.servicePlatform, selectedAccount?.wechatId ?? user.serviceAccountLabel ?? user.wechatId)} />}
          directory={(onEdit,revision,onRefresh)=><CsCustomerBook today={today} user={user} revision={revision}
            orderRevision={orderRevision} initialCustomerId={pendingLeadId} onInitialCustomerHandled={() => setPendingLeadId("")}
            onEdit={onEdit} onRefresh={onRefresh} onDetailChange={setArchiveDetailOpen} onOrder={(id,tab)=>openOrderDetail(id,tab,"leads")}/>}/>}
        {page==="invalid"&&<CsCustomerBook invalid today={today} user={user}/>}
        {isEmployeeAccount&&page==="reimbursements"&&<ReimbursementWorkspace today={today} mode="staff"/>}
        {page==="performance"&&<CsPersonalPerformance today={today} operator={user.displayName} dailyReportEnabled={dailyReportEnabled} orderRevision={orderRevision} onCustomerBook={()=>navigate("leads")} onOpenOrder={order=>openOrderDetail(order.id,undefined,"performance",order.customerLeadId)}/>}
      </div>
      <CustomerOrderDrawer hideTrigger triggerRef={homeDealBtnRef} today={today} operator={user.displayName} onCustomerBook={() => navigate("leads")} onSaved={() => { setOrderRevision(value => value + 1); setHomeRevision(value => value + 1); }} />
      {detail&&detail.from==="performance"&&(
        <div className="cs-perf-detail-layer">
          <div className="cs-perf-detail-backdrop" aria-hidden="true" onClick={closeOrderDetail} />
          <div className="cs-perf-detail-panel" role="dialog" aria-modal="true" aria-label="订单详情">
            <OrderDetail
              perfMode
              key={detail.id}
              id={detail.id}
              today={today}
              canFill
              canCancel
              canDelete={false}
              canCorrectRoom={false}
              initialPayment={detail.tab==="payment"}
              initialAfterSales={detail.tab==="cost"}
              backLabel="返回个人业绩"
              customerLeadId={detail.customerLeadId}
              onOpenCustomer={openCustomerFromOrder}
              onChanged={() => setOrderRevision(value => value + 1)}
              onBack={closeOrderDetail}
              onDeleted={() => { setDetail(null); setOrderRevision(value => value + 1); }}
            />
          </div>
        </div>
      )}
      {detail&&detail.from!=="performance"&&<OrderDetail key={detail.id} id={detail.id} today={today} canFill canCancel canDelete={false} canCorrectRoom={false}
        initialPayment={detail.tab==="payment"} initialAfterSales={detail.tab==="cost"}
        backLabel="返回客户档案"
        onChanged={() => setOrderRevision(value => value + 1)}
        onBack={closeOrderDetail} onDeleted={()=>setDetail(null)}/>}
    </main>
  );
}

function PersonalHome({today, revision, onQuickLead, onQuickDeal}:{today:string; revision:number; onQuickLead:() => void; onQuickDeal:() => void}) {
  const [data,setData]=useState<PersonalFillOverview|null>(null);
  const [error,setError]=useState("");
  const [preset,setPreset]=useState<PersonalFanPreset>("day");
  const [fans,setFans]=useState<PersonalFans|null>(null);
  const [fanError,setFanError]=useState("");
  useEffect(()=>{
    let active=true;
    leadApi.personalOverview().then(result=>{if(active)setData(result);}).catch(cause=>{if(active)setError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[today, revision]);
  useEffect(()=>{
    let active=true;
    setFans(null);setFanError("");
    leadApi.personalFans(preset).then(result=>{if(active)setFans(result);}).catch(cause=>{if(active)setFanError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[today, preset, revision]);
  return <div>
    {error&&<p className="error" role="alert">{error}</p>}
    <CsFillOverview data={data} fans={fans} preset={preset} onPreset={setPreset} fanError={fanError} onQuickLead={onQuickLead} onQuickDeal={onQuickDeal}/>
  </div>;
}

function CsPersonalPerformance({
  today,
  operator,
  dailyReportEnabled,
  orderRevision,
  onCustomerBook,
  onOpenOrder
}: {
  today: string;
  operator: string;
  dailyReportEnabled: boolean;
  orderRevision: number;
  onCustomerBook: () => void;
  onOpenOrder: (order: Order) => void;
}) {
  const [preset, setPreset] = useState<StandardPreset>("month");
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const range = customRange ?? dashboardPresetRange(today, preset);
  const [orders, setOrders] = useState<Order[]>([]);
  const [adjustments, setAdjustments] = useState<OrderPerformanceAdjustment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [dealNotice, setDealNotice] = useState("");
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const customDateBtnRef = useRef<HTMLButtonElement>(null);
  const reqSeq = useRef(0);

  async function load() {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError("");
    try {
      const data = await api.orders("", { from: range.from, to: range.to });
      if (seq === reqSeq.current) {
        setOrders(data.orders);
        setAdjustments(data.adjustments ?? []);
      }
    } catch (cause) {
      if (seq === reqSeq.current) setError(toErrorMessage(cause));
    } finally {
      if (seq === reqSeq.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [range.from, range.to, orderRevision]);

  const summary = summarizeFormalOrders(orders, adjustments);
  const hideNumbers = loading || Boolean(error);
  const visibleOrders = orders.filter(order => matchesStatusFilter(classifyOrderStatus(apiOrderFacts(order)), statusFilter));

  return (
    <section className="cs-performance cs-perf-shell" aria-label="个人业绩">
      <div className="cs-perf-head-bar">
        <h1 className="cs-perf-title">个人业绩</h1>
        <div className="cs-perf-head-actions">
          <button type="button" className="secondary cs-perf-refresh-desktop" disabled={loading} onClick={() => void load()}>
            <span aria-hidden="true">↻</span> 刷新
          </button>
          {dailyReportEnabled && <CsDailyReportButton kind="orders" today={today} generate={(date, includeCosts) =>
            loadOrderDailyReport(date, includeCosts, operator)} />}
          <div className="cs-perf-create">
            <CustomerOrderDrawer
              triggerRef={createBtnRef}
              today={today}
              operator={operator}
              onCustomerBook={onCustomerBook}
              onSaved={() => {
                setDealNotice("已登记成交，当前日期与状态筛选已保留；若列表未显示新单，可切换日期或点「查看全部」查看。");
                void load();
              }}
            />
          </div>
        </div>
      </div>

      <div className="cs-perf-toolbar" data-custom={customRange ? "true" : "false"}>
        <PeriodToolbar
          today={today}
          preset={preset}
          custom={customRange}
          customLabel="自定义 ▾"
          sheetMode
          customTriggerRef={customDateBtnRef}
          caption={`${range.from} 至 ${range.to}`}
          onPreset={next => {
            setPreset(next);
            setCustomRange(null);
            setDealNotice("");
          }}
          onCustom={next => {
            setCustomRange(next);
            setDealNotice("");
          }}
        />
      </div>

      {dealNotice && (
        <div className="cs-perf-deal-notice" role="status">
          <span>{dealNotice}</span>
          <button type="button" className="secondary cs-notice-close" aria-label="关闭提示" onClick={() => setDealNotice("")}>×</button>
        </div>
      )}

      <section className="cs-perf-summary-card" aria-label="业绩汇总">
        <div className="cs-perf-hero">
          <div className="cs-perf-hero-top">
            <span className="cs-perf-hero-label">有效成交额</span>
            <span className="cs-perf-valid-pill" role="status">有效 <strong>{hideNumbers ? "—" : summary.validCount}</strong> 单</span>
          </div>
          <strong className="cs-perf-hero-amount">{hideNumbers ? "—" : yuan(summary.effectiveAmount)}</strong>
        </div>
        <div className="cs-perf-breakdown">
          <div className="cs-perf-metric">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">直播间成交</span>
              <span className="cs-perf-metric-count">{hideNumbers ? "—" : `${summary.liveCount} 单`}</span>
            </div>
            <strong className="cs-perf-metric-val">{hideNumbers ? "—" : yuan(summary.liveAmount)}</strong>
          </div>
          <div className="cs-perf-metric">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">客服私推</span>
              <span className="cs-perf-metric-count">{hideNumbers ? "—" : `${summary.privateCount} 单`}</span>
            </div>
            <strong className="cs-perf-metric-val">{hideNumbers ? "—" : yuan(summary.privateAmount)}</strong>
          </div>
          <div className="cs-perf-metric is-offset">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">跑单／退款冲抵</span>
              <span className="cs-perf-metric-count">{hideNumbers ? "—" : `${summary.excludedCount} 单`}</span>
            </div>
            <strong className="cs-perf-metric-val">{hideNumbers ? "—" : yuan(summary.excludedAmount)}</strong>
          </div>
        </div>
        {!hideNumbers && adjustments.length > 0 && (
          <div className="cs-perf-breakdown" aria-label="定金转单业绩调整">
            {adjustments.map(entry => (
              <div className="cs-perf-metric is-offset" key={`${entry.id}:${entry.kind}`}>
                <div className="cs-perf-metric-top">
                  <span className="cs-perf-metric-label">{entry.kind === "transfer" ? "取消冲抵" : "撤销转单补回"} · {entry.orderRef}</span>
                </div>
                <span className="cs-perf-meta">{entry.date} · {entry.kind === "transfer" ? "转单" : "冲回抵扣"} {entry.currency === "CNY" ? yuan(entry.transferredAmount) : `${entry.transferredAmount} ${entry.currency}`}</span>
                <strong className="cs-perf-metric-val">{yuan(entry.amountCny)}</strong>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="cs-perf-orders-card" aria-label="订单记录">
        <div className="cs-perf-orders-head">
          <h2>订单记录</h2>
          <button type="button" className="secondary cs-perf-refresh-mobile" disabled={loading} onClick={() => void load()}>
            <span aria-hidden="true">↻</span> 刷新
          </button>
        </div>
        <StatusFilterBar value={statusFilter} onChange={next => { setStatusFilter(next); setDealNotice(""); }} />
        {!loading && !error && visibleOrders.length > 0 && (
          <div className="cs-perf-cols" aria-hidden="true">
            <span>客户 / 订单</span>
            <span>订单状态</span>
            <span>成交金额</span>
          </div>
        )}
        {loading && (
          <div className="cs-perf-state" role="status">
            <strong>正在加载订单记录…</strong>
          </div>
        )}
        {!loading && error && (
          <div className="cs-perf-state is-error" role="alert">
            <strong>{error}</strong>
            <button type="button" className="secondary cs-perf-empty-btn" onClick={() => void load()}>重新加载</button>
          </div>
        )}
        {!loading && !error && !orders.length && (
          <div className="cs-perf-state">
            <strong>当前区间暂无订单</strong>
            <p>可切换日期区间，或直接登记一笔新成交。</p>
            <div className="cs-perf-empty-actions">
              <button type="button" className="secondary cs-perf-empty-btn" onClick={() => customDateBtnRef.current?.click()}>切换日期</button>
              <button type="button" className="cs-perf-empty-cta" onClick={() => createBtnRef.current?.click()}>＋ 登记一笔成交</button>
            </div>
          </div>
        )}
        {!loading && !error && !!orders.length && !visibleOrders.length && (
          <div className="cs-perf-state">
            <strong>当前筛选下暂无匹配订单</strong>
            <p>换一个状态标签，或查看当前区间的全部订单。</p>
            <button type="button" className="secondary cs-perf-empty-btn" onClick={() => setStatusFilter("all")}>查看全部</button>
          </div>
        )}
        {!loading && !error && visibleOrders.length > 0 && (
          <div className="cs-perf-list">
            {visibleOrders.map(o => {
              const facts = apiOrderFacts(o);
              const view = classifyOrderStatus(facts);
              const customerName = o.customerLabel || "未登记称呼";
              const dateParts = formatPerfDate(o.businessDate, today);
              return (
                <button key={o.id} type="button" className="secondary cs-perf-row" onClick={() => onOpenOrder(o)}>
                  <span className="cs-perf-order-info">
                    <span className="cs-perf-customer" title={customerName}>{customerName}</span>
                    <span className="cs-perf-meta">
                      {dateParts.yearPrefix && <span className="cs-perf-year">{dateParts.yearPrefix}</span>}
                      {dateParts.rest} · {o.orderRef} · {o.dealChannel === "private" ? "客服私推" : "直播间开单"}
                      {o.projectLine ? ` · ${o.projectLine}` : ""}
                    </span>
                  </span>
                  <span className="cs-perf-status-cell">
                    <OrderStatusTags facts={facts} />
                    {view.balanceText && (
                      <span className="cs-perf-balance-due" title={view.followup ?? undefined}>
                        <span className="cs-perf-balance-full">待补尾款 </span>
                        <span className="cs-perf-balance-short">待补 </span>
                        {view.balanceText}
                      </span>
                    )}
                  </span>
                  <span className="cs-perf-amount-cell">
                    <b className={view.voided ? "is-void" : ""}>{yuan(o.bookingAmount ?? o.amount)}</b>
                    <span className="cs-perf-chevron" aria-hidden="true">›</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}
