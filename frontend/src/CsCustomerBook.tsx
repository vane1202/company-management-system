import { useEffect, useRef, useState } from "react";
import { api, type Order, type OrderRecord, type User } from "./api";
import { leadApi, type CustomerLead, type Lead } from "./leadApi";
import { CustomerOrderBadge, CustomerOrderDrawer } from "./CustomerOrderDrawer";
import { yuan } from "./dashboardDisplay";
import { OrderStatusTags } from "./OrderStatusTagView";
import { apiOrderFacts, classifyOrderStatus } from "./orderStatusTags";
import { toErrorMessage } from "./errors";
import { Field, OrderDetail } from "./OrderWorkspace";
import "./customer-detail.css";

export function CsCustomerBook({invalid=false,today,user,revision=0,orderRevision=0,onEdit,onOrder}:{
  invalid?:boolean;today:string;user:User;revision?:number;orderRevision?:number;onEdit?:(lead:Lead)=>void;
  onOrder?:(id:string,tab?:"cost"|"payment")=>void;
}) {
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(0);
  const [result,setResult]=useState<{rows:CustomerLead[];hasMore:boolean}|null>(null);
  const [customer,setCustomer]=useState<CustomerLead|null>(null);
  const [openUnlinked,setOpenUnlinked]=useState(false);
  const [orders,setOrders]=useState<Order[]|null>(null);
  const [records,setRecords]=useState<Record<string,OrderRecord>>({});
  const [expandedOrders,setExpandedOrders]=useState<Set<string>>(new Set());
  const [refresh,setRefresh]=useState(0);
  const [error,setError]=useState("");
  const [orderError,setOrderError]=useState("");
  const [saving,setSaving]=useState(false);
  const [orderId,setOrderId]=useState("");
  const [reason,setReason]=useState("");
  const linkDrawer=useRef<HTMLDialogElement>(null);
  const needsOrders=Boolean(customer || openUnlinked);

  useEffect(()=>{
    let active=true;
    setResult(null);setError("");
    leadApi.customerBook(search,page,invalid).then(next=>{
      if(!active)return;
      setResult(next);
      setCustomer(current=>current ? next.rows.find(row=>row.id===current.id)??null : null);
    })
      .catch(cause=>{if(active)setError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[search,page,invalid,revision,refresh,orderRevision]);

  useEffect(()=>{
    if(!needsOrders)return;
    let active=true;
    setOrders(null);setOrderError("");
    api.orders("",{}).then(next=>{if(active)setOrders(next.orders);})
      .catch(cause=>{if(active)setOrderError(toErrorMessage(cause));});
    return ()=>{active=false;};
  },[needsOrders,refresh,orderRevision]);

  const linked=orders?.filter(row=>row.customerLeadId===customer?.id)??[];
  useEffect(()=>{
    if(!customer||!orders)return;
    let active=true;
    void Promise.allSettled(orders.filter(row=>row.customerLeadId===customer.id&&row.workflowEnabled).map(async row=>{
      const record=await api.orderRecord(row.id);
      if(active)setRecords(current=>({...current,[row.id]:record}));
    }));
    return()=>{active=false;};
  },[customer?.id,orders]);
  const unlinked=orders?.filter(row=>!row.customerLeadId)??[];
  function update() { setRefresh(value=>value+1); }
  async function linkOrder() {
    if(!customer||!orderId||!reason.trim()||saving)return;
    setSaving(true);setOrderError("");
    try {
      await api.orderAction(orderId,"customer",{customerLeadId:customer.id,reason});
      linkDrawer.current?.close();
      update();
    } catch(cause) {
      setOrderError(toErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  if(customer) return <div className="cs-customer-book">
    <header className="commerce-line"><button type="button" className="secondary" onClick={()=>setCustomer(null)}>← 返回客户档案</button>
      <div className="actions">
        <button type="button" className="secondary" onClick={()=>{setOrderId("");setReason("");setOrderError("");linkDrawer.current?.showModal();}}>关联旧订单</button>
      </div>
    </header>
    <details className="card customer-profile" key={customer.id}>
      <summary><span>客户档案</span><span className="crm-tags"><em>{linked.some(row=>!row.cancelled&&row.status!=='refunded')?'已成交':'有效'}</em>{linked.filter(row=>!row.cancelled&&row.status!=='refunded').length>=2&&<em data-tag="复购">复购</em>}</span></summary>
      <dl className="profile-grid">
        <div><dt>归属客服 / 接待号</dt><dd>{customer.operatorName||user.displayName} · 尾号{customer.wechatId?.slice(-4)||'待补'}</dd></div>
        <div><dt>来源 / 广告户</dt><dd>{customer.channel==='ms'?'Messenger':'WhatsApp'} · {customer.sourceAdAccountId||'来源待补'}</dd></div>
        <div><dt>沟通进度 / 下次跟进</dt><dd>{linked.some(row=>!row.cancelled&&row.status!=='refunded')?'已成交':customer.qualifiedOn?'已明确需求':customer.contactStatus==='replied'?'已回复':'待沟通'} · {customer.nextFollowup?customer.nextFollowup.slice(5)+'回访':'无待跟进'}</dd></div>
        <div><dt>登记日期</dt><dd>{customer.receivedOn}</dd></div>
        <div className="profile-need"><dt>需求摘要</dt><dd>{customer.needSummary||'未填写'}</dd></div>
      </dl>
      <div className="profile-actions"><button type="button" onClick={()=>onEdit?.(customer)}>跟进／修正</button></div>
      <div className="profile-foot"><button type="button" className="text-action" onClick={()=>onEdit?.(customer)}>标记无效客资 ›</button><small>状态与复购随订单自动更新</small></div>
    </details>
    <div className="customer-order-heading"><h3>开单记录</h3><span className="customer-order-total">有效 {linked.filter(row=>!row.cancelled&&row.status!=='refunded').length} 单 · 合计 {yuan(linked.filter(row=>!row.cancelled&&row.status!=='refunded').reduce((sum,row)=>sum+Number(row.bookingAmount??row.amount),0).toFixed(2))}</span></div>
    {orderError&&<p className="error" role="alert">{orderError}</p>}
    {orders===null&&!orderError&&<p role="status">正在读取订单…</p>}
    {orders!==null&&!linked.length&&<p className="notice">该客户暂无已关联订单。</p>}
    <div className="commerce-list">{linked.map(row => {
      const facts = apiOrderFacts(row);
      const view = classifyOrderStatus(facts);
      const items=records[row.id]?.items;
      const first=items?.[0];
      const title=first ? (first.label|| (first.kind==='material'?'翡翠原石':'翡翠成品'))+(items!.length>1?'等 '+items!.length+' 件':first.material_ref?' · '+first.material_ref:''):row.orderRef;
      return <details className="compact-order" key={row.id} onToggle={event=>{
        const opened=event.currentTarget.open;
        setExpandedOrders(current=>{const next=new Set(current);if(opened)next.add(row.id);else next.delete(row.id);return next;});
      }}>
        <summary><span className="order-card-title"><strong title={title}>{title}</strong><OrderStatusTags facts={facts}/></span>
          <b className={view.voided?'is-void':''}>{yuan(row.bookingAmount??row.amount)}</b>
          <small title={row.orderRef}>{row.businessDate} · {row.dealChannel==='private'?'私推':'直播间'} · {row.orderRef}{row.operatorName&&row.operatorName!==customer.operatorName?' · '+row.operatorName:''}</small>
          <small className="compact-balance order-expand">{view.payment==='balance'?'待补 '+(row.customerCurrency==='CNY'?yuan(row.customerBalance??'0'): (row.customerBalance??'0')+' '+(row.customerCurrency||'CNY')):''}</small>
        </summary>
        {expandedOrders.has(row.id)&&<OrderDetail id={row.id} today={today} canFill={true} canCancel={true} canDelete={false} canCorrectRoom={false} initialPayment={true} onBack={update} onDeleted={update}/>}
      </details>;
    })}</div>
    <div className="customer-deal-entry"><CustomerOrderDrawer today={today} operator={user.displayName} customer={{id:customer.id,name:customer.customerLabel,date:customer.receivedOn,personaName:customer.pageName||"",personaCode:customer.personaCode||""}} onSaved={update}/></div>
    <dialog className="fill-drawer" ref={linkDrawer} aria-label="关联旧订单"><div className="fill-drawer-body">
      <header className="commerce-line"><h3>关联旧订单 · {customer.customerLabel}</h3><button type="button" className="secondary" disabled={saving} onClick={()=>linkDrawer.current?.close()}>关闭</button></header>
      <p className="notice">请按订单号和客户资料核对原单后再关联。</p>
      {orderError&&<p className="error" role="alert">{orderError}</p>}
      <Field label="待关联订单"><select value={orderId} disabled={saving} onChange={e=>setOrderId(e.target.value)}><option value="">请选择原订单</option>
        {unlinked.map(row=><option key={row.id} value={row.id}>{row.orderRef} · {row.customerLabel || "未登记称呼"} · {row.businessDate} · {yuan(row.amount)}</option>)}</select></Field>
      <Field label="关联原因"><input maxLength={500} value={reason} disabled={saving} onChange={e=>setReason(e.target.value)}/></Field>
      <button type="button" disabled={saving||!reason.trim()||!orderId} onClick={()=>void linkOrder()}>确认关联</button>
    </div></dialog>
  </div>;

  return <div className="cs-customer-book">
    {invalid && <div className="cs-page-row"><h2>已复核无效粉</h2><button type="button" className="secondary cs-icon-btn" onClick={update}>刷新</button></div>}
    <div className="cs-search-line"><input type="search" aria-label="查找客户" placeholder="输入客户称呼查找..." value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} />{!invalid && <button type="button" className="secondary cs-icon-btn" aria-pressed={openUnlinked} onClick={()=>setOpenUnlinked(v=>!v)}>待关联旧单</button>}</div>
    {openUnlinked&&<div className="cs-unlinked">
      <p className="hint">可先核对旧单，再打开对应客户档案，点击「关联旧订单」。</p>
      {orderError&&<p className="error" role="alert">{orderError}</p>}
      {!orders&&!orderError&&<p role="status">正在读取旧订单…</p>}
      {orders&&unlinked.length===0&&<p>暂无待关联旧订单。</p>}
      <div className="commerce-list">{unlinked.map(row=><button type="button" className="secondary commerce-record" key={row.id} onClick={()=>onOrder?.(row.id)}>
        <span><strong>{row.customerLabel||"未登记称呼"}</strong><small>{row.orderRef} · {row.businessDate}</small></span><b>{yuan(row.amount)}</b>
      </button>)}</div>
    </div>}
    {error&&<p className="error" role="alert">{error}</p>}
    {!result&&!error&&<p role="status">正在读取客户列表…</p>}
    {result&&!result.rows.length&&<p className="notice">{invalid?"没有符合条件的已复核无效粉。":"没有符合条件的客户。"}</p>}
    <div className="commerce-list cs-customer-rows">{result?.rows.map(row=>{
      const subtitle=`${row.receivedOn} · ${row.channel==="ms"?"Messenger":"WhatsApp"}`;
      if(invalid) return <article className="commerce-record" key={row.id}>
        <span><strong>{row.customerLabel}</strong><small>{subtitle}</small><small>{row.invalidReason}</small></span>
        <small>复核 {row.reviewedAt?.slice(0,10)??"—"}</small>
      </article>;
      const contact=row.invalidReviewStatus==="pending"?"待复核":row.invalidReviewStatus==="approved"?"无效标记":
        row.contactStatus==="replied"?"正常沟通":row.contactStatus==="read_no_reply"?"已读不回":"未读／未回复";
      return <button type="button" className="secondary commerce-record" key={row.id} onClick={()=>{setCustomer(row);setOpenUnlinked(false);}}>
        <span><strong>{row.customerLabel}</strong><small>{subtitle} · {contact}</small></span>
        <CustomerOrderBadge count={row.order_count ?? 0} />
      </button>;
    })}</div>
    {(page>0||result?.hasMore)&&<div className="actions"><button type="button" className="secondary" disabled={!page} onClick={()=>setPage(n=>n-1)}>上一页</button>
      <span>第 {page+1} 页</span><button type="button" className="secondary" disabled={!result?.hasMore} onClick={()=>setPage(n=>n+1)}>下一页</button></div>}
  </div>;
}
