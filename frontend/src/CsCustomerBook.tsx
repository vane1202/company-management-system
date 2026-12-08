import { useEffect, useRef, useState } from "react";
import { api, type Order, type OrderRecord, type User } from "./api";
import { leadApi, type CustomerLead, type Lead, type PrepayLedgerEntry } from "./leadApi";
import { CustomerOrderBadge, CustomerOrderDrawer } from "./CustomerOrderDrawer";
import { newRequestKey } from "./commerceUi";
import { MergeShipDrawer } from "./MergeShipDrawer";
import { yuan } from "./dashboardDisplay";
import { OrderStatusTags } from "./OrderStatusTagView";
import { apiOrderFacts, classifyOrderStatus } from "./orderStatusTags";
import { archiveChannelLabel, formalCustomerArchiveStatus } from "./csArchiveStatus";
import { invalidFieldOrFallback } from "./csReimbursementModel";
import { formatPerfDate } from "./csPerformanceModel";
import { toErrorMessage } from "./errors";
import { Field, OrderDetail } from "./OrderWorkspace";
import "./customer-detail.css";

export function CsCustomerBook({invalid=false,today,user,revision=0,orderRevision=0,initialCustomerId,onInitialCustomerHandled,onEdit,onRefresh,onDetailChange,onOrder}:{
  invalid?:boolean;today:string;user:User;revision?:number;orderRevision?:number;initialCustomerId?:string;onInitialCustomerHandled?:()=>void;onEdit?:(lead:Lead,options?:{focusInvalid?:boolean})=>void;
  onRefresh?:()=>void;
  onDetailChange?:(open:boolean)=>void;
  onOrder?:(id:string,tab?:"cost"|"payment")=>void;
}) {
  const [search,setSearch]=useState("");
  const [unlinkedSearch,setUnlinkedSearch]=useState("");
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
  const [mergeOpen,setMergeOpen]=useState(false);
  const [prepayLedger,setPrepayLedger]=useState<{balance:string;entries:PrepayLedgerEntry[]}|null>(null);
  const [showLedger,setShowLedger]=useState(false);
  const linkDrawer=useRef<HTMLDialogElement>(null);
  const [selectedInvalid,setSelectedInvalid]=useState<CustomerLead|null>(null);
  const listScrollRef=useRef(0);
  const listOpenerRef=useRef<HTMLElement|null>(null);
  const linkOpenerRef=useRef<HTMLElement|null>(null);
  const invalidScrollRef=useRef(0);
  const invalidOpenerRef=useRef<HTMLElement|null>(null);
  const needsOrders=Boolean(customer || openUnlinked);

  function openInvalidRecord(row:CustomerLead,triggerEl?:HTMLElement|null){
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

  useEffect(()=>{
    onDetailChange?.(Boolean(customer));
  },[customer,onDetailChange]);
  useEffect(()=>()=>{ onDetailChange?.(false); },[onDetailChange]);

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
    if(invalid||!initialCustomerId||!result)return;
    const matched=result.rows.find(row=>row.id===initialCustomerId);
    if(matched){
      listScrollRef.current=0;
      setCustomer(matched);
      setOpenUnlinked(false);
    }
    onInitialCustomerHandled?.();
  },[result,initialCustomerId,invalid,onInitialCustomerHandled]);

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
    if(!customer){setPrepayLedger(null);setShowLedger(false);return;}
    let active=true;
    leadApi.prepayLedger(customer.id).then(next=>{if(active)setPrepayLedger(next);}).catch(()=>{if(active)setPrepayLedger(null);});
    return()=>{active=false;};
  },[customer?.id,refresh,orderRevision]);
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
  const filteredUnlinked=unlinked.filter(row=>!unlinkedSearch.trim()||`${row.orderRef} ${row.customerLabel??""}`.toLowerCase().includes(unlinkedSearch.trim().toLowerCase()));
  function openCustomer(row:CustomerLead,triggerEl?:HTMLElement|null){
    listScrollRef.current=window.scrollY;
    listOpenerRef.current=triggerEl??null;
    setCustomer(row);
    setOpenUnlinked(false);
    window.scrollTo({top:0,behavior:"instant"});
  }
  function closeCustomer(){
    setCustomer(null);
    window.requestAnimationFrame(()=>{
      window.scrollTo({top:listScrollRef.current,behavior:"instant"});
      if(listOpenerRef.current?.isConnected)listOpenerRef.current.focus();
    });
  }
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

  if(customer) {
    const validLinked=linked.filter(row=>!row.cancelled&&row.status!=='refunded');
    const unshippedEligible=validLinked.filter(row=>row.workflowEnabled&&!row.shippedOn&&!row.shipmentBatchId);
    const prepayBalanceDisplay=prepayLedger?.balance??customer.prepayBalance??"0.00";
    const prepayEntries=prepayLedger?.entries??[];
    const hasPrepay=Number(prepayBalanceDisplay)>0||prepayEntries.length>0;
    const selectedLinkOrder=unlinked.find(row=>row.id===orderId);
    return <div className="cs-customer-book cs-detail-page">
      <header className="cs-detail-topbar">
        <button type="button" className="secondary cs-detail-back-btn" onClick={closeCustomer}>
          <span aria-hidden="true">‹</span>
          <span>
            <strong>{customer.customerLabel}</strong>
            <small>客户档案 / {validLinked.length>0?'已成交':'有效'}</small>
          </span>
        </button>
        <div className="actions">
          <button type="button" className="secondary cs-detail-link-btn" onClick={e=>{linkOpenerRef.current=e.currentTarget;setOrderId("");setReason("");setOrderError("");linkDrawer.current?.showModal();}}>关联旧订单</button>
        </div>
      </header>
      <details className="card customer-profile" key={customer.id} open>
        <summary><span>客户档案</span><span className="crm-tags"><em>{validLinked.length>0?'已成交':'有效'}</em>{validLinked.length>=2&&<em data-tag="复购">复购</em>}{Number(prepayBalanceDisplay)>0&&<em className="cs-prepay-pill pay-num">预存 ¥{prepayBalanceDisplay}</em>}</span></summary>
        {hasPrepay&&(
          <div className="cs-prepay-banner">
            <div className="cs-prepay-banner-main">
              <div>
                <small>客户可用预存余额</small>
                <strong className="pay-num">{yuan(prepayBalanceDisplay)}</strong>
              </div>
              {prepayEntries.length>0&&(
                <button type="button" className="secondary" onClick={()=>setShowLedger(v=>!v)}>
                  {showLedger?"收起预存流水":`预存流水（${prepayEntries.length}）`}
                </button>
              )}
            </div>
            {showLedger&&prepayEntries.length>0&&(
              <div className="cs-prepay-table-wrap">
                <table className="cs-prepay-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>关联订单</th>
                      <th>类型</th>
                      <th>金额</th>
                      <th>状态</th>
                      <th>说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prepayEntries.map(entry=>(
                      <tr key={entry.id}>
                        <td className="pay-num">{entry.createdAt.slice(0,10)}</td>
                        <td className="pay-num">{entry.orderRef||"—"}</td>
                        <td>{entry.direction==="credit"?"溢缴转入":"余额抵扣"}</td>
                        <td className="pay-num">{entry.direction==="credit"?"+":"-"}{yuan(entry.amountCny)}</td>
                        <td>{entry.status==="reversed"?"已冲回":"有效"}</td>
                        <td>{entry.note||"—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <dl className="profile-grid">
          <div><dt>归属客服 / 接待号</dt><dd>{customer.operatorName||user.displayName} · 尾号{customer.wechatId?.slice(-4)||'待补'}</dd></div>
          <div><dt>来源 / 广告户</dt><dd>{customer.channel==='ms'?'Messenger':'WhatsApp'} · {customer.sourceAdAccountId||'来源待补'}</dd></div>
          <div><dt>沟通进度 / 下次跟进</dt><dd>{validLinked.length>0?'已成交':customer.qualifiedOn?'已明确需求':customer.contactStatus==='replied'?'已回复':'待沟通'} · {customer.nextFollowup?customer.nextFollowup.slice(5)+' 回访':'无待跟进'}</dd></div>
          <div><dt>登记日期</dt><dd>{customer.receivedOn}</dd></div>
          <div className="profile-need"><dt>需求摘要</dt><dd>{customer.needSummary||'未填写'}</dd></div>
        </dl>
        <div className="profile-actions cs-detail-profile-actions">
          <button type="button" className="text-action" onClick={()=>onEdit?.(customer,{focusInvalid:true})}>标记无效客资 ›</button>
          <button type="button" onClick={()=>onEdit?.(customer)}>跟进 / 修正</button>
        </div>
        <div className="profile-foot"><small>状态与复购随订单自动更新</small></div>
      </details>
      <section className="card cs-detail-orders-card">
        <div className="customer-order-heading">
          <h3>开单记录</h3>
          <div className="cs-order-heading-right">
            {unshippedEligible.length>=2&&(
              <button type="button" className="secondary cs-merge-ship-trigger" onClick={()=>setMergeOpen(true)}>
                合并发货（{unshippedEligible.length}单可选）
              </button>
            )}
            <span className="customer-order-total">有效 {validLinked.length} 单 · 合计 {yuan(validLinked.reduce((sum,row)=>sum+Number(row.bookingAmount??row.amount),0).toFixed(2))}</span>
          </div>
        </div>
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
            <summary className="cs-order-summary">
              <span className="cs-order-head-left">
                <span className="order-card-title">
                  <strong title={title}>{title}</strong>
                  <OrderStatusTags facts={facts}/>
                  {row.shipmentBatch&&<span className="order-pill is-muted">合并发货{row.shipmentBatch.isPrimary?"·主单":"·从单"}</span>}
                </span>
                <small className="cs-order-head-meta" title={row.orderRef}>{row.businessDate} · {row.dealChannel==='private'?'私推':'直播间'} · {row.orderRef}{row.operatorName&&row.operatorName!==customer.operatorName?' · '+row.operatorName:''}</small>
                {row.shipmentBatch&&!row.shipmentBatch.isPrimary&&<small className="cs-batch-secondary-hint pay-num">已随合并发货发出（运费 ¥{row.shipmentBatch.freightAmount} 已计入主单 {row.shipmentBatch.primaryOrderRef}，不重复计费）</small>}
              </span>
              <span className="cs-order-head-right">
                <span className="cs-order-head-amount">
                  <b className={view.voided?'is-void':''}>{yuan(row.bookingAmount??row.amount)}</b>
                  <span className="cs-order-chevron" aria-hidden="true" />
                </span>
                {view.payment==='balance'&&<small className="compact-balance pay-num">待补 {row.customerCurrency==='CNY'?yuan(row.customerBalance??'0'):(row.customerBalance??'0')+' '+(row.customerCurrency||'CNY')}</small>}
              </span>
            </summary>
            {expandedOrders.has(row.id)&&<OrderDetail id={row.id} today={today} canFill={true} canCancel={true} canDelete={false} canCorrectRoom={false} initialPayment={true} onBack={update} onDeleted={update} onChanged={update}/>}
          </details>;
        })}</div>
        <div className="customer-deal-entry"><CustomerOrderDrawer today={today} operator={user.displayName} customer={{id:customer.id,name:customer.customerLabel,date:customer.receivedOn,personaName:customer.pageName||"",personaCode:customer.personaCode||""}} onSaved={update}/></div>
      </section>
      <MergeShipDrawer
        open={mergeOpen}
        customerName={customer.customerLabel}
        orders={unshippedEligible.map(row=>({id:row.id,orderRef:row.orderRef,businessDate:row.businessDate,amount:row.bookingAmount??row.amount,customerCurrency:row.customerCurrency}))}
        today={today}
        onClose={()=>setMergeOpen(false)}
        onSubmit={async payload=>{
          await api.mergeShipOrders({
            orderIds:payload.orderIds,
            shipDate:payload.shipDate,
            freightAmount:payload.freightAmount,
            proofs:payload.proofs.map(p=>({name:p.name,dataUrl:p.url})),
            requestKey:newRequestKey()
          });
          setMergeOpen(false);
          setExpandedOrders(new Set());
          update();
          onRefresh?.();
        }}
      />
      <dialog className="fill-drawer cs-link-drawer" ref={linkDrawer} aria-label="关联旧订单" onClose={()=>{if(linkOpenerRef.current?.isConnected)window.requestAnimationFrame(()=>linkOpenerRef.current?.focus());}}>
        <div className="fill-drawer-body">
          <header className="commerce-line">
            <div className="cs-drawer-title-wrap">
              <h3>关联旧订单</h3>
              <small className="cs-drawer-sub">当前客户 · {customer.customerLabel}</small>
            </div>
            <button type="button" className="secondary" disabled={saving} onClick={()=>linkDrawer.current?.close()}>关闭</button>
          </header>
          <div className="cs-drawer-card">
            <h4 className="cs-drawer-card-title">核对订单</h4>
            {orderError&&<p className="error" role="alert">{orderError}</p>}
            <Field label="待关联订单"><select value={orderId} disabled={saving} onChange={e=>setOrderId(e.target.value)}><option value="">请选择原订单</option>
              {unlinked.map(row=><option key={row.id} value={row.id}>{row.orderRef} · {row.customerLabel || "未登记称呼"} · {row.businessDate} · {yuan(row.amount)}</option>)}</select></Field>
            {selectedLinkOrder && (
              <div className="cs-link-order-preview">
                <strong>{selectedLinkOrder.customerLabel || "未登记称呼"} · {selectedLinkOrder.businessDate}</strong>
                <small>{selectedLinkOrder.dealChannel === "private" ? "私推成交" : "直播间开单"} · {yuan(selectedLinkOrder.amount)}</small>
              </div>
            )}
            <Field label="关联原因（必填）"><textarea maxLength={500} placeholder="例如：已核对客户称呼与原成交记录" value={reason} disabled={saving} onChange={e=>setReason(e.target.value)}/></Field>
            <p className="notice">请按订单号和客户资料核对原单后再关联。</p>
          </div>
          <div className="cs-drawer-foot">
            <button type="button" disabled={saving||!reason.trim()||!orderId} onClick={()=>void linkOrder()}>确认关联</button>
          </div>
        </div>
      </dialog>
    </div>;
  }

  if (invalid) {
    return <section className="cs-invalid-shell" aria-label="无效粉库">
      <div className="cs-invalid-head-bar">
        <h1 className="cs-invalid-title">无效粉库</h1>
        <button type="button" className="secondary cs-invalid-refresh-btn" disabled={!result && !error} onClick={update}>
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
            <input type="search" aria-label="搜索客户称呼" placeholder="搜索客户称呼" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
            {search && (
              <button type="button" className="secondary cs-invalid-search-clear" aria-label="清空客户搜索" onClick={() => { setSearch(""); setPage(0); }}>×</button>
            )}
          </div>
        </div>
        {result && result.rows.length > 0 && (
          <div className="cs-invalid-cols" aria-hidden="true">
            <span>客户称呼</span>
            <span>无效原因</span>
            <span>登记日期 / 渠道</span>
            <span>复核日期</span>
            <span className="cs-invalid-action-col" />
          </div>
        )}
        {error && (
          <div className="cs-invalid-state is-error" role="alert">
            <strong>{error}</strong>
            <button type="button" className="secondary cs-invalid-empty-btn" onClick={update}>重试</button>
          </div>
        )}
        {!result && !error && (
          <div className="cs-invalid-state" role="status">
            <strong>正在读取无效粉库…</strong>
          </div>
        )}
        {result && !result.rows.length && search.trim() && (
          <div className="cs-invalid-state">
            <strong>未找到匹配客户</strong>
            <p>试试其他客户称呼。</p>
            <button type="button" className="secondary cs-invalid-clear-btn" onClick={() => { setSearch(""); setPage(0); }}>清除搜索</button>
          </div>
        )}
        {result && !result.rows.length && !search.trim() && (
          <div className="cs-invalid-state">
            <strong>暂无已复核无效粉</strong>
            <p>主管确认无效后，记录会显示在这里。</p>
            <button type="button" className="secondary cs-invalid-empty-btn" onClick={update}>刷新</button>
          </div>
        )}
        {result && result.rows.length > 0 && (
          <div className="cs-invalid-list">
            {result.rows.map(row => {
              const reviewDate = row.reviewedAt?.slice(0, 10) ?? "";
              const reviewParts = reviewDate ? formatPerfDate(reviewDate, today) : { yearPrefix: "", rest: "" };
              return (
                <button type="button" className="secondary cs-invalid-row cs-invalid-row-btn" key={row.id} onClick={e => openInvalidRecord(row, e.currentTarget)}>
                  <span className="cs-invalid-name">{invalidFieldOrFallback(row.customerLabel)}</span>
                  <span className="cs-invalid-reason">{invalidFieldOrFallback(row.invalidReason)}</span>
                  <span className="cs-invalid-reg">
                    {row.receivedOn ? `${row.receivedOn} · ${archiveChannelLabel(row.channel)}` : "未记录"}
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
        {(page > 0 || result?.hasMore) && (
          <div className="actions cs-invalid-pagination">
            <button type="button" className="secondary" disabled={!page} onClick={() => setPage(n => n - 1)}>上一页</button>
            <span>第 {page + 1} 页</span>
            <button type="button" className="secondary" disabled={!result?.hasMore} onClick={() => setPage(n => n + 1)}>下一页</button>
          </div>
        )}
      </div>
      {selectedInvalid && (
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
                  <strong>{invalidFieldOrFallback(selectedInvalid.customerLabel)}</strong>
                  <span className="cs-invalid-reviewed-pill">已复核</span>
                </div>
                <div className="cs-invalid-detail-reason">
                  <small>无效原因</small>
                  <p>{invalidFieldOrFallback(selectedInvalid.invalidReason)}</p>
                </div>
                <dl className="cs-invalid-detail-meta">
                  <div>
                    <dt>登记日期 / 渠道</dt>
                    <dd className="fin-num">
                      {selectedInvalid.receivedOn
                        ? `${selectedInvalid.receivedOn} · ${archiveChannelLabel(selectedInvalid.channel)}`
                        : "未记录"}
                    </dd>
                  </div>
                  <div>
                    <dt>复核日期</dt>
                    <dd className="fin-num">{invalidFieldOrFallback(selectedInvalid.reviewedAt?.slice(0, 10))}</dd>
                  </div>
                </dl>
              </article>
            </div>
          </div>
        </div>
      )}
    </section>;
  }

  return <div className="cs-customer-book cs-archive-card">
    <div className="cs-archive-toolbar">
      <label className="cs-archive-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input type="search" aria-label="搜索客户称呼" placeholder="搜索客户称呼" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} />
      </label>
      <button type="button" className="secondary cs-archive-unlinked-btn" aria-pressed={openUnlinked} onClick={()=>setOpenUnlinked(v=>!v)}>待关联旧单</button>
    </div>
    {openUnlinked&&<div className="cs-unlinked">
      <div className="cs-unlinked-head">
        <p className="hint">可先核对旧单，再打开对应客户档案，点击「关联旧订单」。</p>
        <input type="search" className="cs-unlinked-search" aria-label="搜索订单号或客户称呼" placeholder="搜索订单号或客户称呼" value={unlinkedSearch} onChange={e=>setUnlinkedSearch(e.target.value)} />
      </div>
      {orderError&&<p className="error" role="alert">{orderError}</p>}
      {!orders&&!orderError&&<p role="status">正在读取旧订单…</p>}
      {orders&&unlinked.length===0&&<p>暂无待关联旧订单。</p>}
      {orders&&unlinked.length>0&&filteredUnlinked.length===0&&<p className="hint">没有匹配的待关联旧单。</p>}
      <div className="commerce-list">{filteredUnlinked.map(row=><button type="button" className="secondary commerce-record cs-unlinked-row" key={row.id} onClick={()=>onOrder?.(row.id)}>
        <span><strong>{row.orderRef}</strong><small>{row.businessDate.slice(5)} · {row.customerLabel||"未登记称呼"} · {row.dealChannel==="private"?"私推":"直播间"}</small></span><span className="cs-unlinked-right"><b>{yuan(row.amount)}</b><span aria-hidden="true">›</span></span>
      </button>)}</div>
    </div>}
    <div className="cs-archive-mobile-bar">
      <span>按登记日期排序</span>
      <button type="button" className="secondary cs-archive-refresh-mobile" onClick={()=>{update();onRefresh?.();}}>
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
    {error&&<div className="cs-archive-state"><p className="error" role="alert">{error}</p><button type="button" className="secondary" onClick={update}>重试</button></div>}
    {!result&&!error&&<p className="cs-archive-loading" role="status">正在读取客户档案…</p>}
    {result&&!result.rows.length&&<div className="cs-archive-state">
      <p className="notice">{search.trim()?`未找到匹配「${search.trim()}」的客户。`:"暂无客户档案，点击右上角「＋ 登记新客资」即可录入。"}</p>
      {search.trim()&&<button type="button" className="secondary" onClick={()=>{setSearch("");setPage(0);}}>清除搜索</button>}
    </div>}
    {result&&result.rows.length>0&&<div className="cs-archive-list">{result.rows.map(row=>{
      const status=formalCustomerArchiveStatus(row);
      const count=row.order_count ?? 0;
      const channel=archiveChannelLabel(row.channel);
      return <button type="button" className="secondary cs-archive-row" key={row.id} onClick={e=>openCustomer(row,e.currentTarget)}>
        <span className="cs-archive-name" title={row.customerLabel}><span>{row.customerLabel}</span>{Number(row.prepayBalance??0)>0&&<span className="cs-prepay-pill pay-num">预存 ¥{row.prepayBalance}</span>}</span>
        <span className="cs-archive-meta">
          <span className="cs-archive-status"><span className={`cs-status-pill is-${status.tone}`}>{status.label}</span></span>
          <span className="cs-archive-channel">{channel}</span>
          <span className="cs-archive-date">{row.receivedOn}</span>
        </span>
        <span className="cs-archive-orders"><CustomerOrderBadge count={count} /></span>
      </button>;
    })}</div>}
    {(page>0||result?.hasMore)&&<div className="actions cs-archive-pagination"><button type="button" className="secondary" disabled={!page} onClick={()=>setPage(n=>n-1)}>上一页</button>
      <span>第 {page+1} 页</span><button type="button" className="secondary" disabled={!result?.hasMore} onClick={()=>setPage(n=>n+1)}>下一页</button></div>}
  </div>;
}
