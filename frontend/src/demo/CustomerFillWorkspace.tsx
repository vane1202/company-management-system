import { CustomerOrderBadge, CustomerOrderDrawer } from "../CustomerOrderDrawer";
import ReimbursementWorkspace from "./ReimbursementWorkspace";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Field } from "../OrderWorkspace";
import { toErrorMessage } from "../errors";
import { csFillPageFromPath, csFillPageIds, csFillPages, type CsFillPage } from "../fillEntries";
import { DashboardIcon } from "../DashboardIcon";
import { centsOf, commissionLine, estimateCsCommission, type WelfareDeduction } from "./commissionCalc";
import { dashboardPresetRange } from "../dates";
import { PeriodToolbar, type StandardPreset } from "../PeriodToolbar";
import type { PersonalFanPreset } from "../leadApi";
import { yuan } from "../dashboardDisplay";
import { OrderStatusTags, StatusFilterBar } from "../OrderStatusTagView";
import { classifyOrderStatus, factsFromCrm, matchesStatusFilter, type StatusFilter } from "../orderStatusTags";
import { CsFillOverview, type CsHomeFollowupItem } from "../CsFillOverview";
import { archiveChannelLabel, demoCustomerArchiveStatus } from "../csArchiveStatus";
import { formatPerfDate, summarizeFormalOrders } from "../csPerformanceModel";
import { invalidFieldOrFallback } from "../csReimbursementModel";
import { ZeroFanCheckin } from "../ZeroFanCheckin";
import DemoOrderDetail from "./DemoOrderDetail";
import OrderAfterSalesFill from "./OrderAfterSalesFill";
import { readShippingEntry } from "./shippingProofStore";
import DemoLeadForm from "./DemoLeadForm";
import { FollowupQuickPills, LeadAutoDatesBar } from "../LeadFollowupFields";
import { applyNeedSummaryChange, applyStageChange, deriveInitialStage, finalizeFollowupDates, FOLLOWUP_STAGE_OPTIONS, type FollowupStage } from "../leadFollowupModel";
import { loadServiceDirectory, type FillAccount } from "./serviceDirectory";
import { CsDailyReportButton } from "../CsDailyReportDialog";
import { demoFanDailyReport, demoOrderDailyReport } from "./csDailyReportDemo";
import { effectiveOrderCents, type CrmOrder, centsToYuan, customerPrepayBalanceMinor, customerStatus, customerTags, demoDepositAdjustments, invalidReasons, latestCustomerReview, nextDemoOrderRef, resolveOrderShippedOn, validOrderCount, useCustomerCrm, type CrmActor, type CrmCustomer, type SpendTier } from "./customerCrm";
import CrmOrderHistory from "./CrmOrderHistory";
import { MergeShipDrawer } from "../MergeShipDrawer";
import "./customer-fill.css";
import "../fill-ui.css";
import "./role-workbenches.css";

function personKey(account: FillAccount) {
  return account.registeredHolderId || (account.id==="demo-wechat-1"?"demo-cs-a":account.holderName || account.id);
}
// These costs belong only to the seeded fictional orders.
const sampleCommissionCosts = new Map([
  ["sample-o1", { material: "760.00", shipping: "28.00" }],
  ["sample-o6", { material: "400.00", shipping: "20.00" }]
]);
function demoWelfareDeductions(month: string, employeeName: string): WelfareDeduction[] {
  try {
    const raw = window.sessionStorage.getItem("cms-demo-reimbursements-v1");
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { claims?: { id: string; claimant: string; claimType?: string; welfareCustomer?: string; orderId?: string; status: string; expenseDate: string; purpose: string; amount: string }[] };
    return (parsed.claims ?? []).flatMap((c) => {
      if (c.claimType !== "welfare" || c.orderId || c.status !== "approved" || !c.expenseDate.startsWith(month) || c.claimant !== employeeName) return [];
      const amountCents = centsOf(c.amount);
      if (amountCents == null || amountCents <= 0) return [];
      return [{ id: c.id, expenseDate: c.expenseDate, operator: c.claimant, customer: c.welfareCustomer || "", purpose: c.purpose, amountCents }];
    });
  } catch {
    return [];
  }
}
function demoCommissionEstimate(orders: CrmOrder[], month: string, employeeName: string) {
  const estimate = estimateCsCommission(orders.map(row => {
    const costs = sampleCommissionCosts.get(row.id);
    return commissionLine({
      order: {id:row.id, business_date:row.businessDate, order_ref:row.id, status:"placed", material_cost_cny:costs?.material},
      details: {operatorName:row.employeeName},
      items: row.items?.map(item=>({price_cny:item.priceCny,buying_fee_cny:item.buyingFeeCny}))
        ?? [{price_cny:(row.materialCents/100).toFixed(2),buying_fee_cny:(row.feeCents/100).toFixed(2)}],
      expenses: costs ? [{category:"shipping",amount_cny:costs.shipping}] : []
    }, row.channel);
  }), demoWelfareDeductions(month, employeeName));
  return { amount: estimate.cents === null ? null : (estimate.cents/100).toFixed(2), pendingCount: estimate.pendingCount, welfareCents: estimate.welfareCents };
}

function performanceOrder(order: CrmOrder) {
  return {
    status: order.refunded ? "refunded" : "placed",
    performanceCancelled: order.cancelled && !order.depositTransferOutId,
    amount: centsToYuan(order.materialCents + (order.channel === "private" ? 0 : order.feeCents)),
    dealChannel: order.channel,
  };
}

export default function CustomerFillWorkspace({ today, dailyReportEnabled }: { today: string; dailyReportEnabled: boolean }) {
  const crm = useCustomerCrm(today);
  const [page, setPage] = useState<CsFillPage>(() => csFillPageFromPath(window.location.pathname));
  const [accounts, setAccounts] = useState<FillAccount[]>([]);
  const [activeTeams, setActiveTeams] = useState<{ id: string; name: string }[]>(fallbackDemoPerformanceTeams);
  const [personId, setPersonId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [draftAccountId, setDraftAccountId] = useState("");
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [leadModalOpen, setLeadModalOpen] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [perfOrderId, setPerfOrderId] = useState("");
  const [shippingTick, setShippingTick] = useState(0);
  const [checkins, setCheckins] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("cms-demo-zero-checkins") ?? "[]");
      return Array.isArray(saved) ? saved.filter((key): key is string => typeof key === "string") : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { sessionStorage.setItem("cms-demo-zero-checkins", JSON.stringify(checkins)); } catch { /* keep the current demo state */ }
  }, [checkins]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([api.csAccounts(), loadServiceDirectory(), api.orderPerformanceTeams(today).catch(() => fallbackDemoPerformanceTeams)]).then(([data, directory, teams]) => {
      if (!live) return;
      if (Array.isArray(teams) && teams.length) setActiveTeams(teams);
      const rows: FillAccount[] = (directory.enabled ? directory.accounts : data.accounts).filter(item => item.isActive);
      setAccounts(rows);
      const firstPerson = rows[0] ? personKey(rows[0]) : "";
      setPersonId(current => current || firstPerson);
      setError("");
    }).catch(cause => { if (live) setError(toErrorMessage(cause)); }).finally(() => { if (live) setLoading(false); });
    const onPop = () => { detailReturnRef.current = null; setPage(csFillPageFromPath(window.location.pathname)); setCustomerId(""); setPerfOrderId(""); };
    window.addEventListener("popstate", onPop);
    return () => { live = false; window.removeEventListener("popstate", onPop); };
  }, [today]);
  const people = [...new Map(accounts.map(account => {
    const id = personKey(account);
    return [id, { id, name: account.holderName || account.wechatId }];
  })).values()];
  const selectedPerson = people.find(person => person.id === personId);
  const personAccounts = accounts.filter(account => personKey(account) === personId);
  const selected = personAccounts.find(account => account.id === accountId);
  const actor: CrmActor | null = selectedPerson ? { role: "cs", employeeId: selectedPerson.id, employeeName: selectedPerson.name, teamIds: [selected?.teamId || personAccounts[0]?.teamId || ""] } : null;
  const mine = actor ? crm.state.customers.filter(customer => customer.employeeId === actor.employeeId) : [];
  const confirmed = new Map(mine.flatMap(item => {
    const review=latestCustomerReview(crm.state,item.id);
    return review?.status==="approved"&&review.reviewedAt&&review.reviewer&&review.reviewer!=="预设规则自动确认"
      ?[[item.id,review] as const]:[];
  }));
  const customer = mine.find(item => item.id === customerId);
  const monthOrders=crm.state.orders.filter(order=>order.employeeId===actor?.employeeId&&order.businessDate<=today&&order.businessDate.startsWith(today.slice(0,7)));
  const monthSummary = summarizeFormalOrders(
    monthOrders.map(performanceOrder),
    actor ? demoDepositAdjustments(crm.state, actor.employeeId, today.slice(0, 7) + "-01", today) : [],
  );
  const [fanPreset,setFanPreset]=useState<PersonalFanPreset>("day");
  const fanRange=dashboardPresetRange(today,fanPreset);
  const fanCohort=mine.filter(row=>row.createdOn>=fanRange.from&&row.createdOn<=fanRange.to);
  const invalidFans=fanCohort.filter(row=>customerStatus(crm.state,row)==="invalid");
  const invalidIds=new Set(invalidFans.map(row=>row.id));
  const fanCounts={...fanRange,added:fanCohort.length,invalid:invalidFans.length,
    replied:fanCohort.filter(row=>row.contact==="replied"&&!invalidIds.has(row.id)).length};
  const leadDrawer = useRef<HTMLDialogElement>(null);
  const leadOpenerRef = useRef<HTMLElement | null>(null);
  const accountDialogRef = useRef<HTMLDialogElement>(null);
  const accountOpenerRef = useRef<HTMLElement | null>(null);
  const pendingQuickLeadRef = useRef(false);
  const homeDealBtnRef = useRef<HTMLButtonElement>(null);
  const detailReturnRef = useRef<{ page: CsFillPage; scrollY: number; opener?: HTMLElement | null } | null>(null);
  const perfOrderOpenerRef = useRef<HTMLElement | null>(null);
  const perfOrderScrollRef = useRef(0);
  const leadCount = mine.filter(row => row.createdOn === today).length;
  const perfOrder = actor && (page === "performance" || page === "leads") && perfOrderId
    ? crm.state.orders.find(order => order.id === perfOrderId && order.employeeId === actor.employeeId)
    : undefined;
  const checkinKey = `${today}:${actor?.employeeId ?? ""}`;
  const checked = checkins.includes(checkinKey);
  const homeFollowups: CsHomeFollowupItem[] = mine
    .filter(row => !confirmed.has(row.id))
    .map(row => {
      const ordersForCustomer = validOrderCount(crm.state, row.id);
      const stage: CsHomeFollowupItem["stage"] = row.lossReason
        ? "lost"
        : ordersForCustomer > 0
          ? "closed"
          : "pending";
      const badge = row.lossReason
        ? "已流失"
        : ordersForCustomer > 0
          ? "已成交"
          : row.qualifiedOn || row.need
            ? "高意向"
            : "待回访";
      const overdue = stage === "pending" && Boolean(
        (row.nextFollowup && row.nextFollowup < today) ||
        (!row.nextFollowup && row.createdOn < today && row.contact !== "replied" && !row.repliedOn)
      );
      const channelName = row.channel === "ws" ? "WhatsApp" : row.channel === "ms" ? "Messenger" : row.source;
      const dateLabel = row.nextFollowup ? (row.nextFollowup === today ? "今天待回访" : `下次 ${row.nextFollowup}`) : row.createdOn;
      return {
        id: row.id,
        name: row.name,
        meta: [dateLabel, channelName].filter(Boolean).join(" · "),
        stage,
        badge,
        overdue,
      };
    })
    .sort((a, b) => {
      const rank = (s: CsHomeFollowupItem["stage"], overdue?: boolean) => (s === "pending" ? (overdue ? 0 : 1) : s === "closed" ? 2 : 3);
      return rank(a.stage, a.overdue) - rank(b.stage, b.overdue);
    });
  const homeDueCount = homeFollowups.filter(item => item.stage === "pending").length;
  const homeOverdueCount = homeFollowups.filter(item => item.stage === "pending" && item.overdue).length;
  function navigate(next: CsFillPage) {
    const path = csFillPages[next].path;
    if (window.location.pathname !== path) window.history.pushState({}, "", path + "?role=cs");
    detailReturnRef.current = null;
    setPage(next);
    setCustomerId("");
    setPerfOrderId("");
    setError("");
    setNotice("");
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function openPerfOrder(orderId: string) {
    perfOrderScrollRef.current = window.scrollY;
    perfOrderOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError("");
    setPerfOrderId(orderId);
  }
  function closePerfOrder() {
    setPerfOrderId("");
    requestAnimationFrame(() => {
      window.scrollTo({ top: perfOrderScrollRef.current, behavior: "instant" });
      const opener = perfOrderOpenerRef.current;
      if (opener && opener.isConnected) opener.focus();
    });
  }
  useEffect(() => {
    if (!perfOrderId || (page !== "performance" && page !== "leads")) return;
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
      closePerfOrder();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [perfOrderId, page]);
  function openAccountSheet(afterLead = false) {
    accountOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pendingQuickLeadRef.current = afterLead;
    setDraftAccountId(accountId || personAccounts[0]?.id || "");
    setAccountModalOpen(true);
    accountDialogRef.current?.showModal();
  }
  function closeAccountSheet(restoreFocus = true) {
    accountDialogRef.current?.close();
    setAccountModalOpen(false);
    if (restoreFocus) {
      const opener = accountOpenerRef.current;
      if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
    }
  }
  function confirmAccountChoice() {
    const nextId = draftAccountId || personAccounts[0]?.id || "";
    if (!nextId) {
      closeAccountSheet(true);
      return;
    }
    setAccountId(nextId);
    setCustomerId("");
    const shouldOpenLead = pendingQuickLeadRef.current;
    pendingQuickLeadRef.current = false;
    closeAccountSheet(!shouldOpenLead);
    if (shouldOpenLead) {
      requestAnimationFrame(() => openLeadSheet());
    }
  }
  function openLeadSheet() {
    leadOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setError("");
    setLeadModalOpen(true);
    leadDrawer.current?.showModal();
  }
  function openDemoCustomerDetail(id: string, fromPage: CsFillPage) {
    detailReturnRef.current = {
      page: fromPage,
      scrollY: window.scrollY,
      opener: document.activeElement instanceof HTMLElement ? document.activeElement : null
    };
    setError("");
    setNotice("");
    if (page !== "leads") {
      const path = csFillPages.leads.path;
      if (window.location.pathname !== path) window.history.pushState({}, "", path + "?role=cs");
      setPage("leads");
    }
    setCustomerId(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  function closeDemoCustomerDetail() {
    const ret = detailReturnRef.current;
    detailReturnRef.current = null;
    setCustomerId("");
    if (ret && ret.page !== "leads") {
      const path = csFillPages[ret.page].path;
      if (window.location.pathname !== path) window.history.pushState({}, "", path + "?role=cs");
      setPage(ret.page);
    }
    if (ret) {
      requestAnimationFrame(() => {
        window.scrollTo({ top: ret.scrollY, behavior: "instant" });
        if (ret.opener && ret.opener.isConnected) ret.opener.focus();
      });
    }
  }
  const homeSelectableCustomers = actor
    ? mine
        .filter(row => customerStatus(crm.state, row) !== "invalid")
        .sort((a, b) => b.createdOn.localeCompare(a.createdOn))
        .map(row => ({ id: row.id, name: row.name, date: row.createdOn, personaName: row.source || "" }))
    : [];
  function refreshArchive() {
    void Promise.all([api.csAccounts(), loadServiceDirectory()]).then(([data, directory]) => {
      const rows: FillAccount[] = (directory.enabled ? directory.accounts : data.accounts).filter(item => item.isActive);
      setAccounts(rows);
      setError("");
      setNotice("已刷新客户档案列表。");
    }).catch(cause => setError(toErrorMessage(cause)));
  }
  async function refreshPerformance() {
    const [data, directory] = await Promise.all([api.csAccounts(), loadServiceDirectory()]);
    const rows: FillAccount[] = (directory.enabled ? directory.accounts : data.accounts).filter(item => item.isActive);
    setAccounts(rows);
    setError("");
    setNotice("已刷新个人业绩数据。");
  }
  async function refreshInvalid() {
    const [data, directory] = await Promise.all([api.csAccounts(), loadServiceDirectory()]);
    const rows: FillAccount[] = (directory.enabled ? directory.accounts : data.accounts).filter(item => item.isActive);
    setAccounts(rows);
    setError("");
    setNotice("已刷新无效粉库。");
  }
  return <main className={`customer-fill role-desk cs-home-v2 cs-sec-v2${page === "leads" && !customer ? " cs-archive-v2" : ""}${customer ? " cs-detail-v2" : ""}${page === "performance" ? " cs-perf-v2" : ""}${page === "reimbursements" ? " cs-reim-v2" : ""}${page === "invalid" ? " cs-invalid-v2" : ""}`}>
    <header className="desk-heading cs-mobile-hide-head"><div><p className="eyebrow">日常填报</p><h1>{customer ? customer.name : csFillPages[page].title}</h1></div></header>
    <section className="card fill-account fill-account-bar" aria-label="填报身份">
      <div className="fill-identity-summary">
        <div><span className="fill-avatar" aria-hidden="true">{(selectedPerson?.name || "客").slice(0, 1)}</span>
          <span className="fill-identity-text"><strong>{selectedPerson?.name || "客服填报"}</strong>
            <span>{selected ? (selected.platform === "whatsapp" ? "WhatsApp" : selected.platform === "messenger" ? "Messenger" : "接待账号") + " · 尾号" + (selected.accountIdentifier || selected.wechatId).slice(-4) : loading ? "正在读取接待账号…" : "待选择接待账号"}</span>
          </span>
        </div>
        <button type="button" className="secondary" aria-haspopup="dialog" disabled={loading || !personId} onClick={() => openAccountSheet(false)}>
          {selected ? "换接待号" : "选择接待账号"}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
    </section>
    <dialog className="fill-drawer cs-account-sheet" ref={accountDialogRef} aria-label="选择接待账号" onClose={() => {
      setAccountModalOpen(false);
      if (!pendingQuickLeadRef.current) {
        const opener = accountOpenerRef.current;
        if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
      }
    }}>
      {accountModalOpen && <div className="fill-drawer-body">
        <header className="commerce-line">
          <div className="cs-drawer-title-wrap">
            <h2>选择接待账号</h2>
            <small className="cs-drawer-sub">{selectedPerson?.name || "客服填报"} · 演示阶段按所选客服区分数据</small>
          </div>
          <button type="button" className="secondary" onClick={() => { pendingQuickLeadRef.current = false; closeAccountSheet(true); }}>关闭</button>
        </header>
        <section className="cs-drawer-card cs-account-sheet-card">
          {personAccounts.length === 0 ? <p className="hint">暂无可用接待账号。</p> : <div className="cs-account-options">
            {personAccounts.map(acc => {
              const plat = acc.platform === "whatsapp" ? "WhatsApp" : acc.platform === "messenger" ? "Messenger" : "微信接待号";
              const tail = (acc.accountIdentifier || acc.wechatId).slice(-4);
              const isSelected = draftAccountId === acc.id;
              return <button type="button" key={acc.id} className={`secondary cs-account-option${isSelected ? " is-selected" : ""}`} aria-pressed={isSelected} onClick={() => setDraftAccountId(acc.id)}>
                <span className="cs-account-option-main">
                  <strong>{acc.wechatId}</strong>
                  <small>{plat} · 尾号 {tail}{acc.registeredRoomName ? ` · ${acc.registeredRoomName}` : ""}</small>
                </span>
                {accountId === acc.id && <span className="cs-account-badge">当前</span>}
              </button>;
            })}
          </div>}
        </section>
        <div className="cs-drawer-foot">
          <button type="button" className="secondary" onClick={() => { pendingQuickLeadRef.current = false; closeAccountSheet(true); }}>取消</button>
          <button type="button" disabled={!personAccounts.length} onClick={confirmAccountChoice}>使用此接待账号</button>
        </div>
      </div>}
    </dialog>
    <nav className="fill-nav" aria-label="客服工作台导航">
      {csFillPageIds.map(id => {
        const item = csFillPages[id];
        return <button className="secondary" type="button" key={id} aria-pressed={page === id} aria-label={item.title} onClick={() => navigate(id)}>
          <span className="fill-nav-icon" aria-hidden="true"><DashboardIcon name={item.icon} /></span>
          <span className="fill-nav-full">{item.title}</span><span className="fill-nav-short">{item.shortTitle}</span>
        </button>;
      })}
    </nav>

    {actor && <CustomerOrderDrawer
      hideTrigger
      triggerRef={homeDealBtnRef}
      today={today}
      operator={actor.employeeName}
      demoCustomers={homeSelectableCustomers}
      onCustomerBook={() => navigate("leads")}
      room={selected?.registeredRoomName ? { name: selected.registeredRoomName, host: selected.registeredHostName || "" } : undefined}
      practiceTeams={activeTeams}
      practice={(cid, values) => {
        const createdOrderNo = nextDemoOrderRef(crm.state, values.channel, values.businessDate, today);
        crm.dispatch({ type: "addOrder", actor, customerId: cid, ...values });
        setNotice(values.channel === "private"
          ? `已按私推商品记录记入本次演练业绩（${createdOrderNo}）。正式收款仍由财务登记。`
          : `已按开单卡记入本次演练业绩（${createdOrderNo}）。正式收款仍由财务登记。`);
      }}
    />}
    {actor && selected && <dialog className="fill-drawer cs-lead-create-drawer" ref={leadDrawer} aria-label="登记新客资" onClose={() => {
      setLeadModalOpen(false);
      const opener = leadOpenerRef.current;
      if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
    }}>
      {leadModalOpen && <div className="fill-drawer-body">
        <header className="commerce-line">
          <div className="cs-drawer-title-wrap">
            <h2>登记新客资</h2>
            <small className="cs-drawer-sub">{selected.wechatId} · {actor.employeeName}</small>
          </div>
          <button type="button" className="secondary" onClick={() => leadDrawer.current?.close()}>关闭</button>
        </header>
        <DemoLeadForm key={selected.id} today={today} account={selected} operator={actor.employeeName} onSave={lead => {
          crm.dispatch({ type: "registerLeads", leads: [{
            ...lead, accountId: selected.id, employeeId: actor.employeeId, employeeName: actor.employeeName,
            teamId: selected.teamId || actor.teamIds[0], teamName: selected.teamName || ""
          }] });
          if (lead.createdOn === today) setCheckins(values => values.filter(key => key !== checkinKey));
          setNotice(lead.invalidReason === "custom"
            ? "已登记客资，无效原因待主管复核。"
            : lead.invalidReason ? "已登记并计入无效客资。" : "已登记到本次客资库。");
          leadDrawer.current?.close();
        }} />
      </div>}
    </dialog>}
    {page === "home" && !customer && <CsFillOverview
      data={actor ? { orderCount: monthSummary.validCount, liveCount: monthSummary.liveCount, privateCount: monthSummary.privateCount, liveAmount: monthSummary.liveAmount, privateAmount: monthSummary.privateAmount, commission: null, commissionEstimate: demoCommissionEstimate(monthOrders.filter(order => !order.cancelled && !order.refunded), today.slice(0, 7), actor.employeeName) } : null}
      fans={actor ? fanCounts : null} preset={fanPreset} onPreset={setFanPreset}
      onQuickLead={() => {
        setError("");
        setNotice("");
        leadOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (selected) openLeadSheet();
        else openAccountSheet(true);
      }}
      onQuickDeal={() => {
        setError("");
        setNotice("");
        if (homeDealBtnRef.current) homeDealBtnRef.current.click();
        else navigate("performance");
      }}
      followups={actor ? homeFollowups : undefined}
      dueCount={actor ? homeDueCount : undefined}
      overdueCount={actor ? homeOverdueCount : undefined}
      onOpenCustomer={id => openDemoCustomerDetail(id, "home")}
    />}
    {!actor && page !== "reimbursements" && page !== "home" && <section className="card"><h2>{loading ? "正在读取客服" : "暂无可用客服"}</h2><p>请选择可用的接待账号。</p></section>}
    {actor && page === "leads" && <section className="cs-leads-page cs-archive-shell" hidden={Boolean(customer)}>
      <div className="cs-archive-head-bar">
        <div className="cs-archive-title-wrap">
          <h1 className="cs-archive-title">客户档案</h1>
          <span className="cs-count-pill" role="status">今日新增 <strong>{leadCount}</strong> 条</span>
        </div>
        <div className="cs-archive-head-right">
          <ZeroFanCheckin key={checkinKey} available={leadCount === 0} checked={checked} onChange={next => {
            setCheckins(values => next ? [...new Set([...values, checkinKey])] : values.filter(key => key !== checkinKey));
            return next;
          }}>
            <button type="button" className="secondary cs-archive-refresh-desktop" onClick={refreshArchive}>
              <span aria-hidden="true">↻</span> 刷新
            </button>
            <div className="cs-archive-action-pair">
              {dailyReportEnabled && <CsDailyReportButton kind="fans" today={today} generate={date =>
                demoFanDailyReport(date, actor, crm.state, selected, checkins.includes(date + ":" + actor.employeeId))} />}
              <button type="button" className="cs-archive-primary-btn" disabled={!selected} onClick={openLeadSheet}>＋ 登记新客资</button>
            </div>
          </ZeroFanCheckin>
        </div>
      </div>
      {!selected && <div className="cs-archive-account-hint" role="status">
        <span>请先选择接待号，再登记新客资</span>
        <button type="button" className="secondary cs-archive-hint-btn" onClick={() => openAccountSheet(false)}>去选择接待号</button>
      </div>}
      <DemoCustomerRows plain people={mine.filter(row => !confirmed.has(row.id))} state={crm.state} employeeId={actor.employeeId} onOpen={id => openDemoCustomerDetail(id, "leads")} onRefresh={refreshArchive} onOpenUnlinkedOrder={() => navigate("performance")} />
    </section>}
    {actor && page === "leads" && customer && <CustomerDetail key={customer.id} today={today} customer={customer} actor={actor} crm={crm} account={selected} activeTeams={activeTeams} backLabel={detailReturnRef.current?.page === "home" ? "首页" : detailReturnRef.current?.page === "performance" ? "个人业绩" : "客户档案"} onBack={closeDemoCustomerDetail} onMessage={setNotice} onOpenOrder={openPerfOrder} />}
    {actor && page === "invalid" && <DemoCustomerRows people={mine.filter(row => confirmed.has(row.id))} state={crm.state} today={today} onRefresh={refreshInvalid} invalid />}
    {page === "reimbursements" && <ReimbursementWorkspace today={today} mode="staff" />}
    {actor && page === "performance" && <Performance today={today} actor={actor} crm={crm} account={selected} customers={mine} activeTeams={activeTeams} dailyReportEnabled={dailyReportEnabled} shippingTick={shippingTick} onCustomerBook={() => navigate("leads")} onOpenOrder={openPerfOrder} onRefresh={refreshPerformance} />}
    {actor && perfOrder && (
      <div className="cs-perf-detail-layer">
        <div className="cs-perf-detail-backdrop" aria-hidden="true" onClick={closePerfOrder} />
        <div className="cs-perf-detail-panel" role="dialog" aria-modal="true" aria-label="订单详情">
          <DemoOrderDetail
            key={perfOrder.id}
            state={crm.state}
            order={perfOrder}
            customer={crm.state.customers.find(c => c.id === perfOrder.customerId)}
            today={today}
            actor={actor}
            dispatch={crm.dispatch}
            account={selected}
            activeTeams={activeTeams}
            backLabel={page === "leads" ? "返回客户档案" : "返回个人业绩"}
            onBack={closePerfOrder}
            onOpenOrder={setPerfOrderId}
            onOpenCustomer={cid => {
              if (page === "leads" && cid === customer?.id) {
                closePerfOrder();
                return;
              }
              setPerfOrderId("");
              openDemoCustomerDetail(cid, "performance");
            }}
            onMessage={setNotice}
            onShippingChanged={() => setShippingTick(value => value + 1)}
          />
        </div>
      </div>
    )}
  </main>;
}

function DemoCustomerRows({people,state,today="",employeeId,onOpen,onRefresh,onOpenUnlinkedOrder,invalid=false,plain=false}:{people:CrmCustomer[];state:ReturnType<typeof useCustomerCrm>["state"];today?:string;employeeId?:string;onOpen?:(id:string)=>void;onRefresh?:()=>Promise<void>|void;onOpenUnlinkedOrder?:()=>void;invalid?:boolean;plain?:boolean}) {
  const [search,setSearch]=useState("");
  const [unlinkedSearch,setUnlinkedSearch]=useState("");
  const [openUnlinked,setOpenUnlinked]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [refreshError,setRefreshError]=useState("");
  const [selectedInvalid,setSelectedInvalid]=useState<CrmCustomer|null>(null);
  const invalidScrollRef=useRef(0);
  const invalidOpenerRef=useRef<HTMLElement|null>(null);

  function openInvalidRecord(row:CrmCustomer,triggerEl?:HTMLElement|null){
    invalidScrollRef.current=window.scrollY;
    invalidOpenerRef.current=triggerEl??(document.activeElement instanceof HTMLElement?document.activeElement:null);
    setSelectedInvalid(row);
  }
  function closeInvalidRecord(){
    setSelectedInvalid(null);
    window.requestAnimationFrame(()=>{
      window.scrollTo({top:invalidScrollRef.current,behavior:"instant"});
      const op=invalidOpenerRef.current;
      if(op&&op.isConnected)op.focus();
    });
  }
  useEffect(()=>{
    if(!invalid||!selectedInvalid)return;
    const onKey=(event:KeyboardEvent)=>{
      if(event.key!=="Escape")return;
      event.preventDefault();
      closeInvalidRecord();
    };
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[invalid,selectedInvalid]);
  const rows=people.filter(row=>row.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>b.createdOn.localeCompare(a.createdOn)||a.name.localeCompare(b.name,"zh"));
  const unlinkedOrders=employeeId ? state.orders.filter(order=>order.employeeId===employeeId&&!order.customerId&&!order.cancelled) : [];
  const unlinkedRows=unlinkedOrders.filter(order=>{const term=unlinkedSearch.trim().toLowerCase();return !term||order.id.toLowerCase().includes(term)||(order.channel==="private"?"私推":"直播间").includes(term);});
  async function handleRefresh() {
    if (!onRefresh) return;
    setRefreshing(true);
    setRefreshError("");
    try {
      await onRefresh();
    } catch (cause) {
      setRefreshError(toErrorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  }
  if (invalid) {
    return <section className="cs-invalid-shell" aria-label="无效粉库">
      <div className="cs-invalid-head-bar">
        <h1 className="cs-invalid-title">无效粉库</h1>
        <button type="button" className="secondary cs-invalid-refresh-btn" disabled={refreshing} onClick={() => void handleRefresh()}>
          <span aria-hidden="true">↻</span> 刷新
        </button>
      </div>
      <div className="cs-customer-book cs-invalid-card">
        <div className="cs-invalid-toolbar">
          <div className="cs-invalid-search">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input type="search" aria-label="搜索客户称呼" placeholder="搜索客户称呼" value={search} onChange={e => setSearch(e.target.value)} />
            {search && (
              <button type="button" className="secondary cs-invalid-search-clear" aria-label="清空客户搜索" onClick={() => setSearch("")}>×</button>
            )}
          </div>
        </div>
        {refreshError && <div className="cs-invalid-state is-error" role="alert"><strong>{refreshError}</strong><button type="button" className="secondary cs-invalid-empty-btn" onClick={() => void handleRefresh()}>重试</button></div>}
        {!refreshError && rows.length > 0 && (
          <div className="cs-invalid-cols" aria-hidden="true">
            <span>客户称呼</span>
            <span>无效原因</span>
            <span>登记日期 / 渠道</span>
            <span>复核日期</span>
            <span className="cs-invalid-action-col" />
          </div>
        )}
        {!refreshError && !rows.length && search.trim() && (
          <div className="cs-invalid-state">
            <strong>未找到匹配客户</strong>
            <p>试试其他客户称呼。</p>
            <button type="button" className="secondary cs-invalid-clear-btn" onClick={() => setSearch("")}>清除搜索</button>
          </div>
        )}
        {!refreshError && !rows.length && !search.trim() && (
          <div className="cs-invalid-state">
            <strong>暂无已复核无效粉</strong>
            <p>主管确认无效后，记录会显示在这里。</p>
            <button type="button" className="secondary cs-invalid-empty-btn" disabled={refreshing} onClick={() => void handleRefresh()}>刷新</button>
          </div>
        )}
        {!refreshError && rows.length > 0 && (
          <div className="cs-invalid-list">
            {rows.map(row => {
              const review = latestCustomerReview(state, row.id);
              const reasonText = invalidFieldOrFallback(review?.note || (review && invalidReasons[review.reason]));
              const reviewDate = review?.reviewedAt?.slice(0, 10) ?? "";
              const reviewParts = reviewDate ? formatPerfDate(reviewDate, today) : { yearPrefix: "", rest: "" };
              return (
                <button type="button" className="secondary cs-invalid-row cs-invalid-row-btn" key={row.id} onClick={e => openInvalidRecord(row, e.currentTarget)}>
                  <span className="cs-invalid-name">{invalidFieldOrFallback(row.name)}</span>
                  <span className="cs-invalid-reason">{reasonText}</span>
                  <span className="cs-invalid-reg">
                    {row.createdOn ? `${row.createdOn} · ${archiveChannelLabel(row.channel, row.source)}` : "未记录"}
                  </span>
                  <span className="cs-invalid-review">
                    {reviewDate ? (
                      <>
                        {reviewParts.yearPrefix && <span className="cs-invalid-year">{reviewParts.yearPrefix}</span>}
                        {reviewParts.rest}
                        <span className="cs-invalid-review-suffix"> 复核</span>
                      </>
                    ) : "未记录"}
                  </span>
                  <span className="cs-invalid-view-cue">查看记录 <span aria-hidden="true">›</span></span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      {selectedInvalid && (() => {
        const review = latestCustomerReview(state, selectedInvalid.id);
        const fullReason = invalidFieldOrFallback(review?.note || (review && invalidReasons[review.reason]));
        const regText = selectedInvalid.createdOn
          ? `${selectedInvalid.createdOn} · ${archiveChannelLabel(selectedInvalid.channel, selectedInvalid.source)}`
          : "未记录";
        const revDate = invalidFieldOrFallback(review?.reviewedAt?.slice(0, 10));
        return (
          <div className="cs-invalid-detail-layer">
            <div className="cs-invalid-detail-backdrop" aria-hidden="true" onClick={closeInvalidRecord} />
            <div className="cs-invalid-detail-panel" role="dialog" aria-modal="true" aria-label="无效粉记录">
              <span className="cs-invalid-sheet-handle" aria-hidden="true" />
              <header className="cs-invalid-detail-head">
                <h2>无效粉记录</h2>
                <button type="button" className="secondary cs-invalid-detail-close" onClick={closeInvalidRecord}>关闭</button>
              </header>
              <div className="cs-invalid-detail-body">
                <article className="cs-invalid-detail-card">
                  <div className="cs-invalid-detail-top">
                    <strong>{invalidFieldOrFallback(selectedInvalid.name)}</strong>
                    <span className="cs-invalid-reviewed-pill">已复核</span>
                  </div>
                  <div className="cs-invalid-detail-reason">
                    <small>无效原因</small>
                    <p>{fullReason}</p>
                  </div>
                  <dl className="cs-invalid-detail-meta">
                    <div>
                      <dt>登记日期 / 渠道</dt>
                      <dd className="fin-num">{regText}</dd>
                    </div>
                    <div>
                      <dt>复核日期</dt>
                      <dd className="fin-num">{revDate}</dd>
                    </div>
                  </dl>
                </article>
              </div>
            </div>
          </div>
        );
      })()}
    </section>;
  }
  if (!plain) {
    return <section className="card cs-customer-book">
      <div className="cs-search-line"><input type="search" aria-label="查找客户" placeholder="输入客户称呼查找..." value={search} onChange={e=>setSearch(e.target.value)} /></div>
      {!rows.length&&<p className="notice">没有符合条件的客户。</p>}
      <div className="commerce-list cs-customer-rows">{rows.map(row=>{
        const subtitle=[row.createdOn,archiveChannelLabel(row.channel,row.source)].filter(Boolean).join(" · ");
        return <button type="button" className="secondary commerce-record" key={row.id} onClick={()=>onOpen?.(row.id)}>
          <span><strong>{row.name}</strong><small>{subtitle} · {customerTags(state,row).join(" · ")}</small></span>
          <CustomerOrderBadge count={validOrderCount(state,row.id)} />
        </button>;
      })}</div>
    </section>;
  }
  return <div className="cs-customer-book cs-archive-card">
    <div className="cs-archive-toolbar">
      <label className="cs-archive-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input type="search" aria-label="搜索客户称呼" placeholder="搜索客户称呼" value={search} onChange={e=>setSearch(e.target.value)} />
      </label>
      <button type="button" className="secondary cs-archive-unlinked-btn" aria-pressed={openUnlinked} onClick={()=>setOpenUnlinked(v=>!v)}>待关联旧单</button>
    </div>
    {openUnlinked && <div className="cs-unlinked">
      <header className="cs-unlinked-head">
        <div>
          <h3>待关联旧单</h3>
          <p className="hint">可先核对旧单，再前往对应订单或客户档案补录。</p>
        </div>
        <button type="button" className="secondary" onClick={() => setOpenUnlinked(false)}>收起</button>
      </header>
      {unlinkedOrders.length > 0 && <label className="cs-archive-search cs-unlinked-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input type="search" aria-label="搜索订单号或客户称呼" placeholder="搜索订单号或客户称呼" value={unlinkedSearch} onChange={e => setUnlinkedSearch(e.target.value)} />
      </label>}
      {unlinkedOrders.length === 0 && <p>暂无待关联旧订单。</p>}
      {unlinkedOrders.length > 0 && unlinkedRows.length === 0 && <p className="hint">未找到匹配的待关联旧单。</p>}
      {unlinkedRows.length > 0 && <div className="commerce-list">{unlinkedRows.map(order => <button type="button" className="secondary commerce-record cs-unlinked-row" key={order.id} onClick={() => onOpenUnlinkedOrder?.()}>
        <span className="cs-unlinked-row-main">
          <strong>{order.id}</strong>
          <b>{yuan(centsToYuan(effectiveOrderCents(order)))} <span aria-hidden="true">›</span></b>
        </span>
        <small>{order.businessDate} · {order.channel === "private" ? "私推" : "直播间"}</small>
      </button>)}</div>}
    </div>}
    <div className="cs-archive-mobile-bar">
      <span>按登记日期排序</span>
      <button type="button" className="secondary cs-archive-refresh-mobile" onClick={()=>onRefresh?.()}>
        <span aria-hidden="true">↻</span> 刷新
      </button>
    </div>
    <div className="cs-archive-cols" aria-hidden="true">
      <span>客户称呼</span>
      <span>客户状态</span>
      <span>接待渠道</span>
      <span>登记日期</span>
      <span>有效订单</span>
    </div>
    {!rows.length&&<div className="cs-archive-state">
      <p className="notice">{search.trim()?`未找到匹配「${search.trim()}」的客户。`:"暂无客户档案，选择接待号后点击「＋ 登记新客资」即可录入。"}</p>
      {search.trim()&&<button type="button" className="secondary" onClick={()=>setSearch("")}>清除搜索</button>}
    </div>}
    {rows.length>0&&<div className="cs-archive-list">{rows.map(row=>{
      const status=demoCustomerArchiveStatus(customerTags(state,row),row);
      const count=validOrderCount(state,row.id);
      const prepayMinor=customerPrepayBalanceMinor(state,row.id);
      const channel=archiveChannelLabel(row.channel,row.source);
      return <button type="button" className="secondary cs-archive-row" key={row.id} onClick={()=>{setOpenUnlinked(false);onOpen?.(row.id);}}>
        <span className="cs-archive-name" title={row.name}><span>{row.name}</span>{prepayMinor>0&&<span className="cs-prepay-pill pay-num">预存 ¥{centsToYuan(prepayMinor)}</span>}</span>
        <span className="cs-archive-meta">
          <span className="cs-archive-status"><span className={`cs-status-pill is-${status.tone}`}>{status.label}</span></span>
          <span className="cs-archive-channel">{channel}</span>
          <span className="cs-archive-date">{row.createdOn}</span>
        </span>
        <span className="cs-archive-orders"><CustomerOrderBadge count={count} /></span>
      </button>;
    })}</div>}
  </div>;
}

function CustomerDetail({ today, customer, actor, crm, account, activeTeams = [], backLabel = "客户档案", onBack, onMessage, onOpenOrder }: { today: string; customer: CrmCustomer; actor: CrmActor; crm: ReturnType<typeof useCustomerCrm>; account?: FillAccount; activeTeams?: { id: string; name: string }[]; backLabel?: string; onBack: () => void; onMessage: (value: string) => void; onOpenOrder: (id: string) => void }) {
  const tags = customerTags(crm.state, customer);
  const pending = crm.state.reviews.some(review => review.customerId === customer.id && review.status === "pending");
  const prepayMinor = customerPrepayBalanceMinor(crm.state, customer.id);
  const prepayEntries = (crm.state.prepayLedger ?? []).filter(entry => entry.customerId === customer.id);
  const customerOrders = crm.state.orders.filter(o => o.customerId === customer.id && !o.cancelled && !o.replacedById);
  const unshippedEligible = customerOrders.filter(o => !resolveOrderShippedOn(o) && !o.shipmentBatchId);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const followupDrawer = useRef<HTMLDialogElement>(null);
  const followupOpenerRef = useRef<HTMLElement | null>(null);
  const [followupOpen, setFollowupOpen] = useState(false);
  const [stage, setStage] = useState<FollowupStage>("unread");
  const [draft, setDraft] = useState({
    contactStatus: "unread",
    repliedOn: "",
    qualifiedOn: "",
    needSummary: "",
    invalidReasonCode: "",
    invalidReason: "",
    lossReason: "",
    nextFollowup: "",
    note: ""
  });
  function openFollowup() {
    const hasDeal = customerStatus(crm.state, customer) === "dealt";
    const initialStage = deriveInitialStage({
      contactStatus: customer.contact,
      qualifiedOn: customer.qualifiedOn ?? (customer.need.trim() ? customer.createdOn : null),
      needSummary: customer.need,
      lossReason: customer.lossReason,
      invalidReason: tags.includes("无效") ? "invalid" : "",
      hasDeal
    });
    setStage(initialStage);
    setDraft({
      contactStatus: customer.contact || "unread",
      repliedOn: customer.repliedOn ?? (customer.contact === "replied" || customer.need.trim() ? customer.createdOn : ""),
      qualifiedOn: customer.qualifiedOn ?? (customer.need.trim() ? customer.createdOn : ""),
      needSummary: customer.need || "",
      invalidReasonCode: "",
      invalidReason: "",
      lossReason: customer.lossReason || "",
      nextFollowup: customer.nextFollowup || "",
      note: customer.note || ""
    });
    followupOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFollowupOpen(true);
    followupDrawer.current?.showModal();
  }
  const progressText = customerStatus(crm.state, customer) === "dealt" ? "已成交" : customer.qualifiedOn ? "已明确需求" : customer.contact === "replied" ? "已回复" : "待沟通";
  return <div className="cs-customer-detail-wrap">
    <header className="cs-detail-topbar">
      <button type="button" className="secondary cs-detail-back" aria-label={`返回${backLabel}`} onClick={onBack}>
        <span aria-hidden="true">‹</span>
        <span>{customer.name}</span>
      </button>
      <div className="cs-detail-topbar-meta">
        <span className="cs-detail-subtitle">客户档案 / {progressText}</span>
      </div>
    </header>
    <details className="card customer-profile" open><summary><span>客户档案</span><span className="crm-tags">{tags.map(tag => <em key={tag} data-tag={tag} className={tag === "无效" ? "is-invalid" : tag === "待复核" ? "is-pending" : ""}>{tag}</em>)}{prepayMinor > 0 && <em className="cs-prepay-pill pay-num">预存 ¥{centsToYuan(prepayMinor)}</em>}</span></summary>
      {(prepayMinor > 0 || prepayEntries.length > 0) && (
        <div className="cs-prepay-banner">
          <div className="cs-prepay-banner-main">
            <div>
              <small>客户可用预存余额</small>
              <strong className="pay-num">{yuan(centsToYuan(prepayMinor))}</strong>
            </div>
            {prepayEntries.length > 0 && (
              <button type="button" className="secondary" onClick={() => setShowLedger(v => !v)}>
                {showLedger ? "收起预存流水" : `预存流水（${prepayEntries.length}）`}
              </button>
            )}
          </div>
          {showLedger && prepayEntries.length > 0 && (
            <div className="cs-prepay-table-wrap">
              <table className="cs-prepay-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>关联订单</th>
                    <th>类型</th>
                    <th>金额</th>
                    <th>状态</th>
                    <th>说明</th>
                  </tr>
                </thead>
                <tbody>
                  {prepayEntries.slice().reverse().map(entry => (
                    <tr key={entry.id}>
                      <td className="pay-num">{entry.createdAt.slice(0, 10)}</td>
                      <td className="pay-num">{entry.orderId || "—"}</td>
                      <td>{entry.direction === "credit" ? "溢缴转入" : "余额抵扣"}</td>
                      <td className="pay-num">{entry.direction === "credit" ? "+" : "-"}{yuan(centsToYuan(entry.amountMinor))}</td>
                      <td>{entry.status === "reversed" ? "已冲回" : "有效"}</td>
                      <td>{entry.note || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <dl className="profile-grid">
        <div><dt>归属客服 / 接待号</dt><dd>{customer.employeeName} · {account ? "尾号" + (account.accountIdentifier || account.wechatId).slice(-4) : "接待号待补"}</dd></div>
        <div><dt>来源 / 广告户</dt><dd>{customer.channel === "ws" ? "WhatsApp" : "Messenger"} · {customer.adAccountId || "来源待补"}</dd></div>
        <div><dt>沟通进度 / 下次跟进</dt><dd>{progressText} · {customer.nextFollowup ? customer.nextFollowup.slice(5) + "回访" : "无待跟进"}</dd></div>
        <div><dt>登记日期</dt><dd>{customer.createdOn}</dd></div>
        <div className="profile-need"><dt>需求摘要</dt><dd>{customer.need || "未填写"}{customer.lossReason ? " · 流失原因：" + customer.lossReason : ""}</dd></div>
      </dl>
      <div className="profile-actions">
        {!pending && !tags.includes("无效") && <InvalidRequest hasDeal={customerStatus(crm.state, customer) === "dealt"} onSubmit={(reason, note) => { crm.dispatch({ type: "requestInvalid", actor, customerId: customer.id, reason, note }); onMessage(reason === "custom" ? "已提交主管复核。确认前客户仍不是无效客资；若驳回会自动打上「尝试沟通」标识。" : "已按预设规则标记为无效客资。"); }} />}
        <button type="button" className="secondary cs-followup-trigger" onClick={openFollowup}>跟进 / 修正</button>
        <Field label="消费能力"><select aria-label="消费能力" value={customer.spendTier} onChange={event => { try { crm.dispatch({ type: "setTier", actor, customerId: customer.id, tier: event.target.value as SpendTier }); } catch (cause) { onMessage(toErrorMessage(cause)); } }}><option value="">未分档</option><option value="A">A档</option><option value="B">B档</option><option value="C">C档</option></select></Field>
      </div>
      <div className="profile-foot"><small>状态与复购随订单自动更新</small></div>
    </details>
    <dialog className="lead-form fill-drawer cs-followup-drawer" ref={followupDrawer} aria-label="客户跟进／修正" onClose={() => {
      setFollowupOpen(false);
      const opener = followupOpenerRef.current;
      if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
    }}>
      {followupOpen && <div className="fill-drawer-body">
        <div className="lead-title">
          <div className="cs-drawer-title-wrap">
            <h3>客户跟进 / 修正</h3>
            <small className="cs-drawer-sub">{customer.name} · {customer.source || "人设待补"}</small>
          </div>
          <button type="button" className="secondary" onClick={() => followupDrawer.current?.close()}>关闭</button>
        </div>
        <form onSubmit={event => {
          event.preventDefault();
          const payload = finalizeFollowupDates(draft, stage, today);
          if (stage === "invalid" && payload.invalidReasonCode) {
            crm.dispatch({ type: "requestInvalid", actor, customerId: customer.id, reason: payload.invalidReasonCode as keyof typeof invalidReasons, note: payload.invalidReason || "" });
            onMessage(payload.invalidReasonCode === "custom" ? "已提交主管复核。" : "已按预设规则标记为无效客资。");
          } else {
            crm.dispatch({
              type: "updateFollowup",
              actor,
              customerId: customer.id,
              contact: payload.contactStatus as NonNullable<CrmCustomer["contact"]>,
              repliedOn: payload.repliedOn || null,
              qualifiedOn: payload.qualifiedOn || null,
              need: payload.needSummary,
              lossReason: payload.lossReason,
              nextFollowup: payload.nextFollowup || null,
              note: payload.note
            });
            onMessage("客户跟进信息已更新（演示暂存）。");
          }
          followupDrawer.current?.close();
        }}>
          <section className="cs-drawer-card cs-drawer-section">
            <h4 className="cs-drawer-section-title">沟通进度</h4>
            <div className="lead-filter-grid">
            <label className="row">承接日期<input disabled type="date" className="lead-num lead-locked-input" value={customer.createdOn} /></label>
            <label className="row">经办客服<input disabled className="lead-locked-input" value={actor.employeeName} /></label>
            <label className="row">人设<input disabled className="lead-locked-input" value={customer.source || "无"} /></label>
            <label className="row">当前沟通情况
              <select value={stage} onChange={event => {
                const nextStage = event.target.value as FollowupStage;
                setStage(nextStage);
                setDraft(prev => applyStageChange(prev, nextStage, today));
              }}>
                {FOLLOWUP_STAGE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
            </label>
          </div>
          <LeadAutoDatesBar
            receivedOn={customer.createdOn}
            today={today}
            repliedOn={draft.repliedOn}
            qualifiedOn={draft.qualifiedOn}
            onChangeRepliedOn={value => setDraft(prev => ({ ...prev, repliedOn: value }))}
            onChangeQualifiedOn={value => setDraft(prev => ({ ...prev, qualifiedOn: value }))}
          />
          <FollowupQuickPills
            today={today}
            minDate={customer.createdOn}
            stage={stage}
            value={draft.nextFollowup}
            onChange={value => setDraft(prev => ({ ...prev, nextFollowup: value }))}
          />
          </section>
          <section className="cs-drawer-card cs-drawer-section">
            <h4 className="cs-drawer-section-title">需求与修正</h4>
            {(stage === "qualified" || Boolean(customer.need.trim()) || Boolean(draft.needSummary.trim())) && (
            <label className="row">具体需求摘要（明确需求时必填）
              <textarea required={stage === "qualified" || Boolean(draft.qualifiedOn)} maxLength={1000} placeholder="例如：白冰手镯，预算4000台币，需确认圈口" value={draft.needSummary} onChange={event => setDraft(prev => applyNeedSummaryChange(prev, event.target.value, stage, today))} />
            </label>
          )}
          {(stage === "invalid" || Boolean(draft.invalidReasonCode)) && (
            <>
              <label className="row">无效原因（已读不回不自动判无效）
                <select required={stage === "invalid"} value={draft.invalidReasonCode} onChange={event => setDraft(prev => ({ ...prev, invalidReasonCode: event.target.value, invalidReason: event.target.value === "custom" ? prev.invalidReason : "" }))}>
                  <option value="">请选择无效原因</option>
                  {Object.entries(invalidReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {draft.invalidReasonCode === "custom" && (
                <label className="row">补充判定原因（必填，提交客服主管复核）
                  <textarea required maxLength={500} placeholder="请说明为何判定无效，提交后由客服主管复核确认" value={draft.invalidReason} onChange={event => setDraft(prev => ({ ...prev, invalidReason: event.target.value }))} />
                </label>
              )}
            </>
          )}
          {(stage === "lost" || Boolean(draft.lossReason.trim())) && (
            <label className="row">流失原因（明确需求后流失仍保留转化记录）
              <textarea maxLength={500} placeholder="例如：预算不匹配或改购其他款式" value={draft.lossReason} onChange={event => setDraft(prev => ({ ...prev, lossReason: event.target.value }))} />
            </label>
          )}
          <label className="row">其他备注<textarea maxLength={1000} value={draft.note} onChange={event => setDraft(prev => ({ ...prev, note: event.target.value }))} /></label>
          </section>
          <div className="cs-drawer-foot">
            <button type="button" className="secondary" onClick={() => followupDrawer.current?.close()}>取消</button>
            <button type="submit">保存客户明细</button>
          </div>
        </form>
      </div>}
    </dialog>
    <section className="card cs-detail-orders-card">
      <div className="customer-order-heading">
        <h2>开单记录</h2>
        {unshippedEligible.length >= 2 && (
          <button type="button" className="secondary cs-merge-ship-trigger" onClick={() => setMergeOpen(true)}>
            合并发货（{unshippedEligible.length}单可选）
          </button>
        )}
      </div>
      <CrmOrderHistory state={crm.state} customerId={customer.id} today={today} actor={actor} dispatch={crm.dispatch} onOpenOrder={onOpenOrder} onMessage={onMessage} onAfterSales={order=><details className="as-fold"><summary>办理售后</summary><OrderAfterSalesFill today={today} operator={actor.employeeName} customerName={customer.name} customerCode={customer.customerRef||customer.id} orderRef={order.id} orderDate={order.businessDate} currency={order.customerCurrency||"CNY"} room={account?.registeredRoomName?{name:account.registeredRoomName,host:account.registeredHostName||""}:undefined} state={crm.state} order={order} actor={actor} dispatch={crm.dispatch} onMessage={onMessage} /></details>}/>
      <CustomerOrderDrawer customer={{id:customer.id,name:customer.name,date:customer.createdOn,personaName:customer.source||""}} today={today} operator={actor.employeeName} room={account?.registeredRoomName ? { name: account.registeredRoomName, host: account.registeredHostName || "" } : undefined} practiceTeams={activeTeams} practice={(id,values) => { const createdOrderNo = nextDemoOrderRef(crm.state, values.channel, values.businessDate, today); crm.dispatch({ type: "addOrder", actor, customerId: id, ...values }); onMessage(values.channel === "private" ? `已按私推商品记录记入本次演练业绩（${createdOrderNo}）。正式收款仍由财务登记。` : `已按开单卡记入本次演练业绩（${createdOrderNo}）。正式收款仍由财务登记。`); }} />
      <MergeShipDrawer
        open={mergeOpen}
        customerName={customer.name}
        orders={unshippedEligible.map(o => ({
          id: o.id,
          orderRef: o.id,
          businessDate: o.businessDate,
          amount: centsToYuan(effectiveOrderCents(o)),
          customerCurrency: o.customerCurrency
        }))}
        today={today}
        onClose={() => setMergeOpen(false)}
        onSubmit={payload => {
          crm.dispatch({
            type: "mergeShip",
            actor,
            customerId: customer.id,
            orderIds: payload.orderIds,
            shipDate: payload.shipDate,
            freightAmount: payload.freightAmount,
            proofs: payload.proofs
          });
          setMergeOpen(false);
          onMessage(`已完成 ${payload.orderIds.length} 单合并发货：运费仅计入最新主单并归属 ${payload.shipDate.slice(0, 7)} 月。`);
        }}
      />
    </section>
    
  </div>;
}

const fallbackDemoPerformanceTeams = [
  { id: "demo-team-a", name: "演示一组" },
  { id: "demo-team-b", name: "演示二组" },
  { id: "demo-team-zw", name: "志伟组" }
];

function InvalidRequest({ hasDeal, onSubmit }: { hasDeal: boolean; onSubmit: (reason: keyof typeof invalidReasons, note: string) => void }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [reason, setReason] = useState<keyof typeof invalidReasons | "">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const isCustom = reason === "custom";
  return <>
    <button type="button" className="text-action invalid-entry" onClick={() => {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      drawer.current?.showModal();
    }}>标记无效客资 ›</button>
    <dialog className="fill-drawer invalid-lead-drawer cs-invalid-sheet" ref={drawer} aria-label="标记无效客资" onClose={() => {
      setError("");
      const opener = openerRef.current;
      if (opener && opener.isConnected) requestAnimationFrame(() => opener.focus());
    }}><div className="fill-drawer-body">
      <header className="commerce-line"><h2>标记无效客资</h2><button type="button" className="secondary" onClick={() => drawer.current?.close()}>关闭</button></header>
      <form onSubmit={event => { event.preventDefault(); if (!reason) return; try { onSubmit(reason, note); setNote(""); setError(""); drawer.current?.close(); } catch (cause) { setError(toErrorMessage(cause)); } }}>
        {hasDeal && <p className="cs-warn-box" role="status">该客户已有成交记录，仅在整单跑单或误建档时标记无效</p>}
        <p className="hint">预设三类直接计入无效，其他提交主管复核。</p>
        <Field label="无效原因"><select required aria-label="无效原因" value={reason} onChange={event => setReason(event.target.value as keyof typeof invalidReasons)}><option value="">请选择</option>{Object.entries(invalidReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label={isCustom ? "判定原因（必填）" : "补充说明（可选）"}><textarea required={isCustom} maxLength={1000} value={note} onChange={event => setNote(event.target.value)} placeholder={isCustom ? "请填写具体无效判定原因，提交给客服主管复核" : "补充具体情况，可选"} /></Field>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="cs-drawer-foot">
          <button type="button" className="secondary" onClick={() => drawer.current?.close()}>取消</button>
          <button type="submit">{isCustom ? "提交主管复核" : "确认标记无效"}</button>
        </div>
      </form>
    </div></dialog>
  </>;
}

function Performance({ today, actor, crm, account, customers, activeTeams, dailyReportEnabled, shippingTick = 0, onCustomerBook, onOpenOrder, onRefresh }: { today: string; actor: CrmActor; crm: ReturnType<typeof useCustomerCrm>; account?: FillAccount; customers: CrmCustomer[]; activeTeams: { id: string; name: string }[]; dailyReportEnabled: boolean; shippingTick?: number; onCustomerBook: () => void; onOpenOrder: (orderId: string) => void; onRefresh?: () => Promise<void> }) {
  const { state } = crm;
  const employeeId = actor.employeeId;
  const selectable = customers
    .filter(row => customerStatus(state, row) !== "invalid")
    .sort((a, b) => b.createdOn.localeCompare(a.createdOn))
    .map(row => ({
      id: row.id,
      name: row.name,
      date: row.createdOn,
      personaName: row.source || "",
      meta: `${row.createdOn.slice(5)} · ${archiveChannelLabel(row.channel, row.source)} · ${demoCustomerArchiveStatus(customerTags(state, row), row).label}`
    }));
  const [preset, setPreset] = useState<StandardPreset>("month");
  const [customRange, setCustomRange] = useState<{ from: string; to: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [dealNotice, setDealNotice] = useState("");
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const customDateBtnRef = useRef<HTMLButtonElement>(null);
  const range = customRange ?? dashboardPresetRange(today, preset);

  async function handleRefresh() {
    if (!onRefresh) return;
    setRefreshing(true);
    setRefreshError("");
    try {
      await onRefresh();
    } catch (cause) {
      setRefreshError(toErrorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  }

  const rows = state.orders
    .filter(order => order.employeeId === employeeId && order.businessDate >= range.from && order.businessDate <= range.to)
    .slice()
    .reverse()
    .sort((a, b) => b.businessDate.localeCompare(a.businessDate));
  void shippingTick;
  const adjustments = demoDepositAdjustments(state, employeeId, range.from, range.to);
  const summary = summarizeFormalOrders(rows.map(performanceOrder), adjustments);
  const visible = rows.filter(order => matchesStatusFilter(classifyOrderStatus(factsFromCrm({ ...order, shippedOn: readShippingEntry(order.id)?.shippedOn ?? null })), statusFilter));

  return (
    <section className="cs-performance cs-perf-shell" aria-label="个人业绩">
      <div className="cs-perf-head-bar">
        <h1 className="cs-perf-title">个人业绩</h1>
        <div className="cs-perf-head-actions">
          <button type="button" className="secondary cs-perf-refresh-desktop" disabled={refreshing} onClick={() => void handleRefresh()}>
            <span aria-hidden="true">↻</span> 刷新
          </button>
          {dailyReportEnabled && <CsDailyReportButton kind="orders" today={today} generate={(date, includeCosts) =>
            demoOrderDailyReport(date, includeCosts, actor, crm.state)} />}
          <div className="cs-perf-create">
            <CustomerOrderDrawer
              triggerRef={createBtnRef}
              today={today}
              operator={actor.employeeName}
              demoCustomers={selectable}
              onCustomerBook={onCustomerBook}
              room={account?.registeredRoomName ? { name: account.registeredRoomName, host: account.registeredHostName || "" } : undefined}
              practiceTeams={activeTeams}
              practice={(customerId, values) => {
                const createdOrderNo = nextDemoOrderRef(crm.state, values.channel, values.businessDate, today);
                crm.dispatch({ type: "addOrder", actor, customerId, ...values });
                if (values.businessDate < range.from || values.businessDate > range.to) {
                  setDealNotice(`已登记成交（${createdOrderNo}，演练），新单日期不在当前统计区间内；当前筛选已保留，可切换日期查看。`);
                } else if (statusFilter !== "all" && statusFilter !== "unshipped") {
                  setDealNotice(`已登记成交（${createdOrderNo}，演练），新单当前为「待付款」未匹配当前状态筛选；筛选已保留，可点「查看全部」查看。`);
                } else {
                  setDealNotice(`已登记成交（${createdOrderNo}，演练），业绩统计与订单记录已刷新。`);
                }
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
            <span className="cs-perf-valid-pill" role="status">有效 <strong>{summary.validCount}</strong> 单</span>
          </div>
          <strong className="cs-perf-hero-amount">{yuan(summary.effectiveAmount)}</strong>
        </div>
        <div className="cs-perf-breakdown">
          <div className="cs-perf-metric">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">直播间成交</span>
              <span className="cs-perf-metric-count">{summary.liveCount} 单</span>
            </div>
            <strong className="cs-perf-metric-val">{yuan(summary.liveAmount)}</strong>
          </div>
          <div className="cs-perf-metric">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">客服私推</span>
              <span className="cs-perf-metric-count">{summary.privateCount} 单</span>
            </div>
            <strong className="cs-perf-metric-val">{yuan(summary.privateAmount)}</strong>
          </div>
          <div className="cs-perf-metric is-offset">
            <div className="cs-perf-metric-top">
              <span className="cs-perf-metric-label">跑单冲抵</span>
              <span className="cs-perf-metric-count">{summary.excludedCount} 单</span>
            </div>
            <strong className="cs-perf-metric-val">{yuan(summary.excludedAmount)}</strong>
          </div>
        </div>
      </section>

      {adjustments.length > 0 && <section className="card demo-deposit-history" aria-label="定金转单业绩调整">
        <h2>定金转单业绩调整</h2>
        {adjustments.map(row => <div className="demo-deposit-event" key={row.id}>
          <button type="button" className="text-action" onClick={() => onOpenOrder(row.orderId)}>{row.orderRef} ›</button>
          <p>{row.date} · {row.kind === "transfer" ? "取消冲抵" : "撤销转单补回"} {yuan(row.amountCny)} · {row.kind === "transfer" ? "定金转单" : "冲回抵扣"} {row.currency === "CNY" ? yuan(row.transferredAmount) : row.transferredAmount + " " + row.currency}</p>
        </div>)}
      </section>}

      <section className="cs-perf-orders-card" aria-label="订单记录">
        <div className="cs-perf-orders-head">
          <h2>订单记录</h2>
          <button type="button" className="secondary cs-perf-refresh-mobile" disabled={refreshing} onClick={() => void handleRefresh()}>
            <span aria-hidden="true">↻</span> 刷新
          </button>
        </div>
        <StatusFilterBar value={statusFilter} onChange={next => { setStatusFilter(next); setDealNotice(""); }} />
        {refreshError && (
          <div className="cs-perf-state is-error" role="alert">
            <strong>{refreshError}</strong>
            <button type="button" className="secondary cs-perf-empty-btn" onClick={() => void handleRefresh()}>重新加载</button>
          </div>
        )}
        {!refreshError && visible.length > 0 && (
          <div className="cs-perf-cols" aria-hidden="true">
            <span>客户 / 订单</span>
            <span>订单状态</span>
            <span>成交金额</span>
          </div>
        )}
        {!refreshError && !rows.length && (
          <div className="cs-perf-state">
            <strong>当前区间暂无订单</strong>
            <p>可切换日期区间，或直接登记一笔新成交。</p>
            <div className="cs-perf-empty-actions">
              <button type="button" className="secondary cs-perf-empty-btn" onClick={() => customDateBtnRef.current?.click()}>切换日期</button>
              <button type="button" className="cs-perf-empty-cta" onClick={() => createBtnRef.current?.click()}>＋ 登记一笔成交</button>
            </div>
          </div>
        )}
        {!refreshError && !!rows.length && !visible.length && (
          <div className="cs-perf-state">
            <strong>当前筛选下暂无匹配订单</strong>
            <p>换一个状态标签，或查看当前区间的全部订单。</p>
            <button type="button" className="secondary cs-perf-empty-btn" onClick={() => setStatusFilter("all")}>查看全部</button>
          </div>
        )}
        {!refreshError && visible.length > 0 && (
          <div className="cs-perf-list">
            {visible.map(order => {
              const customer = state.customers.find(item => item.id === order.customerId);
              const customerName = customer?.name || "客户";
              const facts = factsFromCrm({ ...order, shippedOn: readShippingEntry(order.id)?.shippedOn ?? null });
              const view = classifyOrderStatus(facts);
              const shown = order.materialCents + (order.channel === "private" ? 0 : order.feeCents);
              const dateParts = formatPerfDate(order.businessDate, today);
              return (
                <button type="button" key={order.id} className="secondary cs-perf-row" onClick={() => onOpenOrder(order.id)}>
                  <span className="cs-perf-order-info">
                    <span className="cs-perf-customer" title={customerName}>{customerName}</span>
                    <span className="cs-perf-meta">
                      {dateParts.yearPrefix && <span className="cs-perf-year">{dateParts.yearPrefix}</span>}
                      {dateParts.rest} · {order.id} · {order.channel === "private" ? "客服私推" : "直播间开单"}
                      {order.performanceTeamName ? ` · ${order.performanceTeamName}${order.performanceTeamIsActive === false ? "（已停用）" : ""}` : ""}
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
                    <b className={view.voided ? "is-void" : ""}>{yuan(centsToYuan(shown))}</b>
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
