import { useEffect, useRef, useState, type RefObject } from "react";
import { CreateOrder, type OrderPracticeDraft } from "./OrderWorkspace";
import { leadApi } from "./leadApi";
import { toErrorMessage } from "./errors";
import "./customer-order-drawer.css";

export type OrderCustomer = { id: string; name: string; date: string; personaName?: string; personaCode?: string; meta?: string };

export function CustomerOrderBadge({ count }: { count: number }) {
  return <span className="cs-order-count-wrap"><span className="cs-order-count" data-count={count >= 2 ? "repeat" : count > 0 ? "one" : "empty"}>
    {count ? `${count} 单` : "暂无订单"}
  </span><span aria-hidden="true">›</span></span>;
}

type Props = {
  today: string;
  operator: string;
  customer?: OrderCustomer;
  demoCustomers?: readonly OrderCustomer[];
  practice?: (customerId: string, draft: OrderPracticeDraft) => void;
  practiceTeams?: readonly { id: string; name: string }[];
  room?: { name: string; host: string };
  onSaved?: (id: string) => void;
  onCustomerBook?: () => void;
  triggerRef?: RefObject<HTMLButtonElement>;
  hideTrigger?: boolean;
};

export function CustomerOrderDrawer({ today, operator, customer, demoCustomers, practice, practiceTeams, room, onSaved, onCustomerBook, triggerRef, hideTrigger = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [opened, setOpened] = useState(false);
  const [selected, setSelected] = useState<OrderCustomer | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [remote, setRemote] = useState<{ rows: OrderCustomer[]; hasMore: boolean } | null>(null);
  const [error, setError] = useState("");
  const picked = customer ?? selected;
  useEffect(() => {
    if (!opened || picked || practice) return;
    let active = true;
    const timer = window.setTimeout(() => {
      leadApi.customerBook(search, page, false).then(result => {
        if (active) setRemote({ hasMore: result.hasMore, rows: result.rows.map(row => ({
          id: row.id, name: row.customerLabel, date: row.receivedOn, personaName: row.pageName || "", personaCode: row.personaCode || ""
        })) });
      }).catch(cause => { if (active) setError(toErrorMessage(cause)); });
    }, search.trim() ? 180 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [opened, picked, practice, search, page]);
  const term = search.trim().toLowerCase();
  const local = demoCustomers?.filter(row => row.name.toLowerCase().includes(term)) ?? [];
  const rows = practice ? local.slice(page * 30, (page + 1) * 30) : remote?.rows ?? [];
  const hasMore = practice ? local.length > (page + 1) * 30 : remote?.hasMore;
  function changePage(next: number) { setRemote(null); setError(""); setPage(next); }
  function open() {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(null); setSearch(""); changePage(0); setOpened(true);
    dialog.current?.showModal();
  }
  function closeDrawer() {
    dialog.current?.close();
  }
  function handleClose() {
    setOpened(false);
    const opener = openerRef.current;
    if (opener && opener.isConnected) {
      window.requestAnimationFrame(() => opener.focus());
    }
  }
  function finish(id?: string) {
    closeDrawer();
    if (id) onSaved?.(id);
  }
  return <>
    <button ref={triggerRef} type="button" hidden={hideTrigger} onClick={open}>＋ 登记一笔成交</button>
    <dialog className="fill-drawer fill-order-drawer deal-drawer-root" ref={dialog} aria-label="登记一笔成交" onClose={handleClose}>
      {opened && <div className="fill-drawer-body">
        <header className="commerce-line">
          <div className="cs-drawer-title-wrap">
            <h2>登记一笔成交</h2>
            <small className="cs-drawer-sub">
              {picked && customer
                ? `成交客户 · ${picked.name}${picked.personaName ? ` · 人设 ${picked.personaName}` : ""}`
                : picked
                  ? `已选客户 · ${picked.name}${picked.personaName ? ` · 人设 ${picked.personaName}` : ""}`
                  : "先选择客户，再填写开单与商品明细"}
            </small>
          </div>
          <div className="cs-drawer-head-actions">
            <button type="button" className="secondary" onClick={closeDrawer}>关闭</button>
          </div>
        </header>
        {!picked && (
          <section className="cs-order-customer cs-drawer-card">
            <h3 className="cs-drawer-card-title">选择成交客户</h3>
            <div className="cs-order-search-wrap">
              <input type="search" aria-label="查找成交客户" placeholder="输入客户称呼查找…" value={search}
                onChange={event => { setSearch(event.target.value); changePage(0); }} />
              {search && (
                <button type="button" className="secondary cs-order-search-clear" aria-label="清空客户搜索" onClick={() => { setSearch(""); changePage(0); }}>
                  ×
                </button>
              )}
            </div>
            {error && <p role="alert" className="error">{error}</p>}
            {!practice && !remote && !error && <p className="hint" role="status">正在查找客户…</p>}
            {(practice || remote) && !rows.length && (
              <div className="cs-order-empty-pick">
                <strong>{search.trim() ? "没有找到匹配客户" : "暂无可开单的有效客户"}</strong>
                <button type="button" className="secondary cs-order-create-lead-btn" onClick={() => { finish(); onCustomerBook?.(); }}>
                  前往客户档案新建
                </button>
              </div>
            )}
            {rows.length > 0 && !search.trim() && <small className="cs-order-picker-label">最近客户</small>}
            {rows.length > 0 && (
              <div className="cs-order-customer-list">{rows.map(row => <button className="secondary" type="button" key={row.id}
                onClick={() => { setSelected(row); setError(""); }}>
                <span className="cs-order-cust-info">
                  <strong>{row.name}</strong>
                  <small>{row.meta || row.date}</small>
                </span>
                <span className="cs-order-pick-cta">选择 <span aria-hidden="true">›</span></span>
              </button>)}</div>
            )}
            {(page > 0 || hasMore) && <div className="actions">
              <button type="button" className="secondary" disabled={!page} onClick={() => changePage(page - 1)}>上一页</button>
              <button type="button" className="secondary" disabled={!hasMore} onClick={() => changePage(page + 1)}>下一页</button>
            </div>}
            {rows.length > 0 && (
              <button type="button" className="text-action" onClick={() => { finish(); onCustomerBook?.(); }}>没找到该客户？前往客户档案新建 ›</button>
            )}
          </section>
        )}
        {picked && !customer && (
          <div className="cs-picked-customer-bar">
            <span>
              <small>成交客户</small>
              <strong>{picked.name}</strong>
            </span>
            <button type="button" className="secondary" onClick={() => { setSelected(null); setError(""); }}>更换</button>
          </div>
        )}
        {picked ? <CreateOrder key={picked.id} customerLayout today={today} operator={operator} registeredRoom={room}
          customerName={picked.name.slice(0, 64)} customerPersonaName={picked.personaName} customerPersonaCode={picked.personaCode} customerLeadId={picked.id} previewOnly={!!practice} practiceTeams={practiceTeams}
          onSaved={finish} onPractice={practice ? draft => { practice(picked.id, draft); finish(); } : undefined} /> :
          <div className="order-submit-bar"><div className="order-submit-row"><div className="order-submit-total"><span>成交总额</span><strong>—</strong></div>
            <button type="button" disabled>确认登记成交</button></div><small>请先选择客户</small></div>}
      </div>}
    </dialog>
  </>;
}
