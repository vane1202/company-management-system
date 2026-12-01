import { CustomerOrderDrawer } from "./CustomerOrderDrawer";
import ReimbursementWorkspace from "./demo/ReimbursementWorkspace";
import { useEffect, useState } from "react";
import { api, type CsAccount, type Order, type User } from "./api";
import { cents, money } from "./commerceUi";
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
  onLogout,
  onDeviceActivated
}: {
  today: string;
  user: User;
  onLogout: () => void;
  onDeviceActivated: (user: User) => void | Promise<void>;
}) {
  const isEmployeeAccount = !isServiceAccount(user.accountKind);
  const [page, setPage] = useState<CsFillPage>(() => csFillPageFromPath(window.location.pathname, isEmployeeAccount));
  const [accounts, setAccounts] = useState<CsAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountError, setAccountError] = useState("");
  const [detail,setDetail]=useState<{id:string;tab?:"cost"|"payment"}|null>(null);
  const [orderRevision,setOrderRevision]=useState(0);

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
    setDetail(null);
    const path = csFillPages[next].path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path);
    setPage(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  return (
    <main className="customer-fill role-desk">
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

      <div hidden={Boolean(detail)}>
        {page==="home"&&<PersonalHome today={today}/>}
        {page==="leads"&&<LeadWorkspace today={today} editable
          platform={selectedAccount?.platform ?? user.servicePlatform} defaultOperatorName={user.displayName}
          directory={(onEdit,revision)=><CsCustomerBook today={today} user={user} revision={revision}
            orderRevision={orderRevision} onEdit={onEdit} onOrder={(id,tab)=>setDetail({id,tab})}/>}/>}
        {page==="invalid"&&<section className="card"><CsCustomerBook invalid today={today} user={user}/></section>}
        {isEmployeeAccount&&page==="reimbursements"&&<ReimbursementWorkspace today={today} mode="staff"/>}
        {page==="performance"&&<CsPersonalPerformance today={today} operator={user.displayName} onCustomerBook={()=>navigate("leads")} onOpenOrder={id=>setDetail({id})}/>}
      </div>
      {detail&&<OrderDetail key={detail.id} id={detail.id} today={today} canFill canCancel canDelete={false} canCorrectRoom={false}
        initialPayment={detail.tab==="payment"} initialAfterSales={detail.tab==="cost"}
        backLabel={page==="performance"?"返回个人业绩":"返回客户档案"}
        onBack={()=>{setDetail(null);setOrderRevision(value=>value+1);}} onDeleted={()=>setDetail(null)}/>}
    </main>
  );
}

function PersonalHome({today}:{today:string}) {
  const [data,setData]=useState<PersonalFillOverview|null>(null);
  const [error,setError]=useState("");
  const [preset,setPreset]=useState<PersonalFanPreset>("day");
  const [fans,setFans]=useState<PersonalFans|null>(null);
  const [fanError,setFanError]=useState("");
  useEffect(()=>{
    let active=true;
    leadApi.personalOverview().then(result=>{if(active)setData(result);}).catch(cause=>{if(active)setError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[today]);
  useEffect(()=>{
    let active=true;
    setFans(null);setFanError("");
    leadApi.personalFans(preset).then(result=>{if(active)setFans(result);}).catch(cause=>{if(active)setFanError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[today,preset]);
  return <div>
    {error&&<p className="error" role="alert">{error}</p>}
    <CsFillOverview data={data} fans={fans} preset={preset} onPreset={setPreset} fanError={fanError}/>
  </div>;
}

function CsPersonalPerformance({
  today,
  operator,
  onCustomerBook,
  onOpenOrder
}: {
  today: string;
  operator: string;
  onCustomerBook: () => void;
  onOpenOrder: (id: string) => void;
}) {
  const [preset, setPreset] = useState<StandardPreset>("month");
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const range = customRange ?? dashboardPresetRange(today, preset);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await api.orders("", { from: range.from, to: range.to });
      setOrders(data.orders);
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [range.from, range.to]);

  const validOrders = orders.filter(o => !o.cancelled && o.status !== "refunded");
  const liveOrders = validOrders.filter(o => o.dealChannel !== "private");
  const privateOrders = validOrders.filter(o => o.dealChannel === "private");
  const excludedOrders = orders.filter(o => o.cancelled || o.status === "refunded");
  const visibleOrders = orders.filter(order => matchesStatusFilter(classifyOrderStatus(apiOrderFacts(order)), statusFilter));

  const sumAmount = (list: Order[]) =>
    money(list.reduce((total, o) => total + (cents(o.bookingAmount ?? o.amount) ?? 0n), 0n));

  return (
    <section className="card cs-performance">
      <div className="cs-page-row">
        <h2>个人业绩</h2>
        <span className="cs-count-pill" role="status">有效 <strong>{loading || error ? "—" : validOrders.length}</strong> 单</span>
        <button type="button" className="secondary cs-icon-btn" disabled={loading} onClick={() => void load()}>刷新</button>
        <div className="cs-perf-create"><CustomerOrderDrawer today={today} operator={operator} onCustomerBook={onCustomerBook} onSaved={()=>{ void load(); }} /></div>
      </div>
      <div className="cs-perf-toolbar">
        <PeriodToolbar
          today={today}
          preset={preset}
          custom={customRange}
          customLabel="自定义 ▾"
          onPreset={next => {
            setPreset(next);
            setCustomRange(null);
          }}
          onCustom={next => setCustomRange(next)}
        />
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="commerce-kpis fill-performance-kpis">
        <div className="fill-hero"><small>直播间成交（{liveOrders.length} 单）</small><strong>{yuan(sumAmount(liveOrders))}</strong></div>
        <div><small>客服私推</small><small>{privateOrders.length} 单</small><strong>{yuan(sumAmount(privateOrders))}</strong></div>
        <div><small>跑单／退款冲抵</small><small>{excludedOrders.length} 单</small><strong>{yuan(sumAmount(excludedOrders))}</strong></div>
      </div>
            <StatusFilterBar value={statusFilter} onChange={setStatusFilter} />
      <div className="commerce-list">
        {!loading && !orders.length && (
          <div className="empty-state">
            <strong>当前区间暂无订单</strong>
            <p>可切换日期区间，或返回「开单与售后」登记成交。</p>
          </div>
        )}
        {!loading && !!orders.length && !visibleOrders.length && (
          <div className="empty-state">
            <strong>这个筛选下没有订单</strong>
            <p>换一个状态，或切回「全部」。</p>
          </div>
        )}
        {visibleOrders.map(o => {
          const facts = apiOrderFacts(o);
          const view = classifyOrderStatus(facts);
          return (
          <button key={o.id} type="button" className="commerce-record secondary order-history-card" onClick={() => onOpenOrder(o.id)}>
            <span className="order-card-main">
              <span className="order-card-title"><strong>{o.customerLabel || "未登记称呼"}</strong><OrderStatusTags facts={facts} /></span>
              <small>{o.orderRef} · {o.businessDate}{o.projectLine ? " · " + o.projectLine : ""} · {o.dealChannel === "private" ? "客服私推" : "直播间开单"}</small>
              {view.followup && <small className="order-followup">{view.followup}</small>}
            </span>
            <span className="commerce-amount"><b className={view.voided ? "is-void" : ""}>{yuan(o.bookingAmount ?? o.amount)}</b><small>查看档案 ›</small></span>
          </button>
          );
        })}
      </div>
    </section>
  );
}
