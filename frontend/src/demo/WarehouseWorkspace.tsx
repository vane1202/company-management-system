import { displayExpenseName } from "../commerceUi";
import { AttachmentThumbnail } from "../AttachmentThumbnail";
import { isPrivateChannelOrder, orderDetailPhotoCopy, prioritizeOrderCardPhotos } from "../orderPhotoModel";
import {useEffect,useMemo,useRef,useState} from "react";
import {requestInner,type CompanyExpense} from "../api";
import {currencies,itemKindLabels,newRequestKey} from "../commerceUi";
import {toErrorMessage} from "../errors";
import {OrderStatusTags} from "../OrderStatusTagView";
import type {OrderStatusFacts} from "../orderStatusTags";
import {createRequestGate} from "../requestGate";
import { ShippingProofViewer, type ShippingShot } from "../ShippingProofs";
import "./warehouse-workspace.css";
import "../warehouse-visual.css";

type Bill={id:string;orderId:string;expenseId:string;afterSaleChargeId?:string;createdById?:string;category:string;label:string;counterparty:string;amount:string;date:string;materialRef:string;proof:string;note:string;status:"submitted"|"approved"|"rejected";version:number;createdBy:string;createdAt:string;reviewNote?:string;reviewedBy?:string};
type Payment={id:string;billId:string;amount:string;date:string;payee:string;account:string;reference:string};
type QueueItem={key:string;orderId:string;itemId:string;queueKind:"material"|"finished";label:string;materialRef:string;referenceCny:string|null;customerLabel:string;operatorName:string;orderRef:string;dealChannel?:"live"|"private";triggerLabel:string;attachmentId:string|null;attachmentUrl?:string|null;shippingProofs?:{id:string;url?:string}[];businessDate:string};
type Line={id:string;queueKind:"material"|"finished"|"other";orderId:string|null;itemId:string|null;orderRef?:string|null;dealChannel?:"live"|"private";label:string;materialRef:string;referenceCny:string|null;customerLabel:string;operatorName:string;triggerLabel:string;attachmentId:string|null;attachmentUrl?:string|null;shippingProofs?:{id:string;url?:string}[];counterparty:string;amount:string;date:string;status:"priced"|"batched";batchId:string|null;version:number;offsetNote?:string};
type Batch={id:string;batchRef:string;counterparty:string;status:"submitted"|"approved"|"rejected"|"paid"|"withdrawn";amount:string;date:string;version:number;reviewNote?:string;paidOn?:string|null;payee?:string;lineIds?:string[]};
type Data={state:{bills:Bill[];payments:Payment[]};expenses:CompanyExpense[];orders:{id:string;orderRef:string;customerLabel:string}[];kinds:Record<string,string>;queue?:QueueItem[];lines?:Line[];batches?:Batch[]};
type OrderDetailItem={id:string;label:string;materialRef:string;kind:string;priceCny:string;buyingFeeCny:string;sourcingNoSettle:boolean;referenceCny:string|null};
type OrderCardAttachment={id:string;itemId:string|null;filename:string;url:string};
type OrderShipAttachment={id:string;filename:string;url:string};
type WarehouseOrderDetail={
 order:{id:string;orderRef:string;businessDate:string;customerLabel:string;operatorName:string;personaName:string;liveRoomCode:string;hostName:string;dealChannel:"live"|"private";status:string;cancelled:boolean;shippedOn:string|null;note:string;materialCostCny:string|null;materialLotNo:string;customerCurrency:string};
 statusFacts:OrderStatusFacts;
 summary:{basePriceCny:string;buyingFeeCny:string;afterSaleDueCny:string;orderTotalCny:string;customerCurrency:string;customerTotalDue:string;customerPaid:string;customerBalance:string;settlementLabel:string};
 items:OrderDetailItem[];
 cardAttachments:OrderCardAttachment[];
 shippingAttachments:OrderShipAttachment[];
};
type DrawerTarget={orderId:string;itemId?:string|null;orderRef:string};

const demo=import.meta.env.MODE==="demo";
const kindName={material:"原石料子",finished:"翡翠成品",other:"其他费用"};
const batchName={submitted:"待财务审核",approved:"已审核待打款",rejected:"财务已退回",paid:"财务已打款",withdrawn:"已撤回"};
const yuan=(value?:string|null)=>value?"¥"+Number(value).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2}):"未登记";
const moneyInCurrency=(value?:string|null,currency="CNY")=>{
 if(value==null||value==="")return "未登记";
 const text=Number(value).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2});
 if(!currency||currency==="CNY")return "¥"+text;
 return `${text} ${currencies[currency as keyof typeof currencies]||currency}`;
};
const cents=(value:string)=>{const [a,b=""]=value.split(".");return BigInt(a)*100n+BigInt(b.padEnd(2,"0"));};
const money=(value:bigint)=>`${value/100n}.${String(value%100n).padStart(2,"0")}`;

async function call(finance:boolean,input?:object):Promise<Data>{
 const endpoint=demo?"/api/demo/warehouse":finance?"/api/finance/warehouse":"/api/warehouse";
 if(!demo)return requestInner<Data>(endpoint,input?{method:"POST",body:JSON.stringify(input)}:{cache:"no-store"});
 const response=await fetch(endpoint,input?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)}:{cache:"no-store"});
 const body=await response.json();if(!response.ok)throw Error(body.error||"结账台账读取失败");return body;
}
async function fetchOrderDetail(finance:boolean,orderId:string):Promise<WarehouseOrderDetail>{
 const endpoint=demo?`/api/demo/warehouse/orders/${encodeURIComponent(orderId)}`:`${finance?"/api/finance/warehouse":"/api/warehouse"}/orders/${encodeURIComponent(orderId)}`;
 if(!demo)return requestInner<WarehouseOrderDetail>(endpoint,{cache:"no-store"});
 const response=await fetch(endpoint,{cache:"no-store"});
 const body=await response.json();if(!response.ok)throw Error(body.error||"订单详情读取失败");return body;
}

function Thumb({orderId,attachmentId,attachmentUrl,label,finance,isPrivate=false,onZoom}:{orderId?:string|null;attachmentId?:string|null;attachmentUrl?:string|null;label?:string;finance:boolean;isPrivate?:boolean;onZoom?:(shot:ShippingShot)=>void}){
 const src=attachmentUrl||(!demo&&attachmentId&&orderId?`${finance?"/api/finance/warehouse":"/api/warehouse"}/attachments/${orderId}/${attachmentId}`:"");
 if(!src)return <div className="wh-thumb wh-thumb-empty">暂无原图</div>;
 const photoName=isPrivate?"商品图片":"开单卡原图";
 return <button type="button" className="wh-thumb wh-thumb-btn" aria-label="放大查看原图" onClick={()=>onZoom?.({id:attachmentId||src,name:label?`${label} · ${photoName}`:photoName,src})}><AttachmentThumbnail className="wh-thumb-img" alt={photoName} src={src}/><span className="wh-thumb-zoom" aria-hidden="true">放大</span></button>;
}

export default function WarehouseWorkspace({today,finance=false,onBack}:{today:string;finance?:boolean;onBack?:()=>void;userId?:string}){
 const [proofView,setProofView]=useState<ShippingShot[]|null>(null),[proofIndex,setProofIndex]=useState(0);
 const attachmentBase=finance?"/api/finance/warehouse":"/api/warehouse";
 function openProofs(orderId?:string|null,proofs?:{id:string;url?:string}[],title="快递凭证"){
  const shots=(proofs??[]).filter(proof=>proof.id||proof.url).map(proof=>({id:proof.id||proof.url||"",name:title,src:proof.url||(orderId?`${attachmentBase}/attachments/${orderId}/${proof.id}`:"")})).filter(shot=>shot.src);
  if(!shots.length)return;setProofIndex(0);setProofView(shots);
 }
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(""),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
 const [tab,setTab]=useState<"queue"|"pack"|"record">("queue"),[filter,setFilter]=useState("all"),[recordFilter,setRecordFilter]=useState("");
 const [picked,setPicked]=useState<string[]>([]),[manual,setManual]=useState(false),[draft,setDraft]=useState({label:"",counterparty:"",amount:"",date:today});
 const [openPriceIds,setOpenPriceIds]=useState<Record<string,boolean>>({});
 const [drawerTarget,setDrawerTarget]=useState<DrawerTarget|null>(null);
 const [orderDetail,setOrderDetail]=useState<WarehouseOrderDetail|null>(null);
 const [drawerLoading,setDrawerLoading]=useState(false),[drawerError,setDrawerError]=useState("");
 const requests=useRef(new Map<string,string>()),gate=useRef(createRequestGate()),orderGate=useRef(createRequestGate()),manualDialog=useRef<HTMLDialogElement>(null);

 async function refresh(){const ticket=gate.current.next();setError("");try{const next=await call(finance);if(ticket.isCurrent())setData(next);}catch(e){if(ticket.isCurrent())setError(toErrorMessage(e));}}
 useEffect(()=>{void refresh();return()=>{gate.current.next();orderGate.current.next();};},[finance]);
 async function act(input:object,success:string){if(busy)return false;setBusy(true);setError("");setMessage("");const signature=JSON.stringify(input);const key=requests.current.get(signature)||newRequestKey();requests.current.set(signature,key);try{setData(await call(finance,{...input,requestKey:key}));requests.current.delete(signature);setMessage(success);return true;}catch(e){setError(toErrorMessage(e));return false;}finally{setBusy(false);}}

 async function loadDrawer(orderId:string){
  const ticket=orderGate.current.next();
  setDrawerLoading(true);setDrawerError("");setOrderDetail(null);
  try{
   const detail=await fetchOrderDetail(finance,orderId);
   if(ticket.isCurrent())setOrderDetail(detail);
  }catch(e){
   if(ticket.isCurrent())setDrawerError(toErrorMessage(e));
  }finally{
   if(ticket.isCurrent())setDrawerLoading(false);
  }
 }
 function openOrderDrawer(orderId:string,itemId?:string|null,orderRef=""){
  setDrawerTarget({orderId,itemId:itemId??null,orderRef});
  void loadDrawer(orderId);
 }
 function closeOrderDrawer(){
  orderGate.current.next();
  setDrawerTarget(null);setOrderDetail(null);setDrawerError("");setDrawerLoading(false);
 }
 useEffect(()=>{
  if(!drawerTarget)return;
  const onKey=(event:KeyboardEvent)=>{
   if(event.key==="Escape"&&!proofView)closeOrderDrawer();
  };
  window.addEventListener("keydown",onKey);
  return ()=>window.removeEventListener("keydown",onKey);
 },[drawerTarget,proofView]);

 const queue=data?.queue??[],lines=(data?.lines??[]).filter(line=>line.status==="priced"),batches=(data?.batches??[]).filter(batch=>batch.status!=="withdrawn");
 const visibleQueue=queue.filter(item=>filter==="all"||item.queueKind===filter);
 const visibleLines=lines.filter(line=>filter==="all"||line.queueKind===filter);
 const groups=useMemo(()=>{const map=new Map<string,Line[]>();for(const line of visibleLines){const key=line.counterparty||"未填供应商";map.set(key,[...(map.get(key)??[]),line]);}return [...map.entries()];},[visibleLines]);
 const reviewing=batches.filter(batch=>batch.status==="submitted"||batch.status==="approved").length;
 const settled=batches.filter(batch=>batch.status==="paid"&&(batch.paidOn||batch.date).startsWith(today.slice(0,7))).length;
 const legacy=(bill:Bill)=>(data?.state.payments??[]).filter(payment=>payment.billId===bill.id).reduce((sum,payment)=>sum+cents(payment.amount),0n);
 const recordBatches=batches.filter(batch=>!recordFilter||batchName[batch.status]===recordFilter);

 function jumpToPrice(itemId:string){
  const target=queue.find(item=>item.itemId===itemId);
  closeOrderDrawer();
  setTab("queue");
  if(target&&filter!=="all"&&filter!==target.queueKind)setFilter("all");
  setOpenPriceIds(prev=>({...prev,[itemId]:true}));
  window.requestAnimationFrame(()=>{
   const card=document.querySelector(`[data-queue-item="${itemId}"]`);
   card?.scrollIntoView({behavior:"smooth",block:"center"});
  });
 }

 const canQuickPrice=Boolean(!finance&&drawerTarget?.itemId&&queue.some(item=>item.itemId===drawerTarget.itemId));

 return <div className={`warehouse-workspace wh-flow${finance ? "" : " wh-visual-v2"}`} aria-busy={busy}>
  <header className="wh-top"><div><h1>{finance?"库房结账":"库房工作台"}</h1></div><div className="actions">{onBack&&<button type="button" className="secondary" onClick={onBack}>返回</button>}{!finance&&<button type="button" disabled={busy} onClick={()=>{setDraft({label:"",counterparty:"",amount:"",date:today});setManual(true);manualDialog.current?.showModal();}}>+ 手动补录</button>}<button type="button" className="secondary" disabled={busy} onClick={()=>void refresh()}>刷新</button></div></header>
  {error&&<p className="error" role="alert">{error}</p>}{message&&<p className="ok" role="status">{message}</p>}
  {!data?error?<button type="button" className="secondary" onClick={()=>void refresh()}>重新读取</button>:<p role="status">正在读取结账台账…</p>:<>
  <div className="wh-kpis wh-kpis-four">
   <button type="button" className="wh-kpi-hero" aria-pressed={tab==="queue"} onClick={()=>setTab("queue")}><b className="wh-num">{queue.length}</b><span>待核算</span></button>
   <button type="button" aria-pressed={tab==="pack"} onClick={()=>setTab("pack")}><b className="wh-num">{lines.length}</b><span>待打包</span></button>
   <button type="button" aria-pressed={tab==="record"&&recordFilter===""} onClick={()=>{setTab("record");setRecordFilter("");}}><b className="wh-num">{reviewing}</b><span>审核中</span></button>
   <button type="button" aria-pressed={tab==="record"&&recordFilter==="财务已打款"} onClick={()=>{setTab("record");setRecordFilter("财务已打款");}}><b className="wh-num">{settled}</b><span>本月已结</span></button>
  </div>
  <div className="wh-tabs" role="tablist">{([["queue","待核算",queue.length],["pack","按供应商结算",lines.length],["record","结算记录",batches.length]] as const).map(([key,label,count])=><button type="button" key={key} role="tab" className="wh-tab-btn" aria-selected={tab===key} onClick={()=>setTab(key)}><span>{label}</span><span className="wh-tab-count wh-num">{count}</span></button>)}</div>
  {tab!=="record"&&<div className="wh-pills wh-scroll" role="group" aria-label="账目分类">{[["all","全部"],["material","原石料子"],["finished","翡翠成品"],["other","其他费用"]].map(([key,label])=><button type="button" className="secondary" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div>}
  {tab==="queue"&&<section className="wh-board">{filter==="other"?<p className="empty-state">其他费用不从客服售后成本自动推送，请用右上角「手动补录」，补录后进入待打包。</p>:visibleQueue.length?visibleQueue.map(item=><article className="wh-card wh-queue-card" key={item.key} data-queue-item={item.itemId}><div className="wh-card-main"><Thumb orderId={item.orderId} attachmentId={item.attachmentId} attachmentUrl={item.attachmentUrl} label={displayExpenseName(item.label)} finance={finance} isPrivate={isPrivateChannelOrder(item.dealChannel,item.orderRef)} onZoom={shot=>{setProofIndex(0);setProofView([shot]);}}/><div className="wh-card-body"><div className="wh-card-info"><p className="wh-tags"><span className="wh-badge">{kindName[item.queueKind]}</span><span className="wh-badge">{item.triggerLabel}</span></p><h2>{displayExpenseName(item.label)}</h2><p className="wh-meta">{item.materialRef||"未填料号"} · <button type="button" className="wh-order-link wh-num" onClick={()=>openOrderDrawer(item.orderId,item.itemId,item.orderRef)}>{item.orderRef}</button></p><p className="wh-meta">{item.customerLabel} · 客服 {item.operatorName||"—"}</p><p className="wh-meta">参考本价 <b className="wh-num">{yuan(item.referenceCny)}</b></p>{!!item.shippingProofs?.length&&<div className="wh-proofs"><span>快递凭证</span>{item.shippingProofs.map(proof=><button type="button" className="ship-proof-mini" key={proof.id} onClick={()=>openProofs(item.orderId,item.shippingProofs)}><AttachmentThumbnail alt="" src={proof.url||`${attachmentBase}/attachments/${item.orderId}/${proof.id}`}/></button>)}</div>}</div>{!openPriceIds[item.itemId]&&<div className="wh-card-actions">{!finance&&<button type="button" className="secondary" disabled={busy} onClick={()=>setOpenPriceIds(prev=>({...prev,[item.itemId]:true}))}>核价确认</button>}<button type="button" className="secondary wh-view-order-btn" onClick={()=>openOrderDrawer(item.orderId,item.itemId,item.orderRef)}>查看订单 ›</button></div>}</div></div>{openPriceIds[item.itemId]&&<PriceBox item={item} today={today} busy={busy} finance={finance} open={true} onOpenChange={next=>setOpenPriceIds(prev=>({...prev,[item.itemId]:next}))} onViewOrder={()=>openOrderDrawer(item.orderId,item.itemId,item.orderRef)} onSave={async fields=>{if(await act({action:"price",itemId:item.itemId,...fields},"已确认入待结")){setOpenPriceIds(prev=>({...prev,[item.itemId]:false}));setTab("pack");}}}/>}</article>):<p className="empty-state">当前没有待核算的货。原石要客户已付全款且未标接待（PH）；成品要已登记发货日期。</p>}</section>}
  {tab==="pack"&&<section className="wh-board">{groups.length?groups.map(([supplier,rows])=>{const chosen=rows.filter(line=>picked.includes(line.id));const total=chosen.reduce((sum,line)=>sum+cents(line.amount),0n);return <article className="wh-card" key={supplier}><header className="wh-supplier"><h2>{supplier}</h2><b className="wh-num">{chosen.length} 笔 · {yuan(money(total))}</b></header>{rows.map(line=><label className="wh-check" key={line.id}><input type="checkbox" checked={picked.includes(line.id)} onChange={event=>setPicked(current=>event.target.checked?[...current,line.id]:current.filter(id=>id!==line.id))}/><span><strong>{displayExpenseName(line.label)}</strong><small>{kindName[line.queueKind]} · {line.orderId&&line.orderRef?<button type="button" className="wh-order-link wh-num" onClick={event=>{event.preventDefault();event.stopPropagation();openOrderDrawer(line.orderId!,line.itemId,line.orderRef!);}}>{line.orderRef}</button>:"无订单"} · {line.customerLabel||line.triggerLabel}</small>{!!line.shippingProofs?.length&&<button type="button" className="text-action" onClick={event=>{event.preventDefault();event.stopPropagation();openProofs(line.orderId,line.shippingProofs);}}>快递凭证</button>}</span><b className="wh-num">{yuan(line.amount)}</b></label>)}{!finance&&<button type="button" disabled={busy||!chosen.length} onClick={()=>void act({action:"pack",lineIds:chosen.map(line=>line.id),date:today},`已提交 ${supplier} 的结算单`).then(ok=>{if(ok){setPicked(current=>current.filter(id=>!chosen.some(line=>line.id===id)));setTab("record");}})}>合并提交财务审核</button>}</article>;}):<p className="empty-state">还没有已核价、待打包的账目。</p>}</section>}
  {tab==="record"&&<section className="wh-board"><div className="wh-pills wh-scroll">{["","待财务审核","已审核待打款","财务已退回","财务已打款"].map(key=><button type="button" className="secondary" key={key||"all"} aria-pressed={recordFilter===key} onClick={()=>setRecordFilter(key)}>{key||"全部"}</button>)}</div>{recordBatches.map(batch=>{const details=(data.lines??[]).filter(line=>line.batchId===batch.id);return <article className="wh-card" key={batch.id}><header className="wh-supplier"><div><p className="wh-tags"><span className="wh-badge" data-status={batch.status}>{batchName[batch.status]}</span></p><h2>{batch.counterparty}</h2><p className="wh-meta wh-num">{batch.batchRef} · {batch.date} · {details.length} 笔</p></div><b className="wh-num">{yuan(batch.amount)}</b></header><ul className="wh-lines">{details.map(line=><li key={line.id}><span>{displayExpenseName(line.label)}<small>{line.orderId&&line.orderRef?<button type="button" className="wh-order-link wh-num" onClick={()=>openOrderDrawer(line.orderId!,line.itemId,line.orderRef!)}>{line.orderRef}</button>:"其他费用"}{line.customerLabel?` · ${line.customerLabel}`:""}</small>{line.offsetNote&&<em className="wh-offset">{line.offsetNote}</em>}</span><b className="wh-num">{yuan(line.amount)}</b></li>)}</ul>{batch.reviewNote&&<p className="wh-meta">财务说明：{batch.reviewNote}</p>}{!finance&&batch.status==="submitted"&&<button type="button" className="secondary" disabled={busy} onClick={()=>void act({action:"recall",id:batch.id,version:batch.version},"已撤回，明细回到待打包")}>撤回审核</button>}{!finance&&batch.status==="rejected"&&<Resubmit batch={batch} lines={details} busy={busy} onSave={fields=>act({action:"resubmitBatch",id:batch.id,version:batch.version,...fields},"已重新提交财务审核")}/>}{finance&&batch.status==="submitted"&&<Review busy={busy} onPass={reason=>act({action:"batchReview",id:batch.id,version:batch.version,decision:"approved",reason},"审核通过，等待标记打款")} onReject={reason=>act({action:"batchReview",id:batch.id,version:batch.version,decision:"rejected",reason},"已退回库房")}/>}{finance&&batch.status==="approved"&&<Pay today={today} payee={batch.counterparty} busy={busy} onSave={fields=>act({action:"markPaid",id:batch.id,version:batch.version,...fields},"已标记打款")}/>}</article>;})}{!!data.state.bills.length&&<details className="wh-legacy"><summary>历史单笔结账单 · {data.state.bills.length}</summary>{data.state.bills.slice().reverse().map(bill=>{const order=data.orders.find(item=>item.id===bill.orderId);const paid=legacy(bill);const stateLabel=bill.status==="approved"?(paid>=cents(bill.amount)?"已结清":"待付款"):bill.status==="rejected"?"已退回":"待财务审核";return <article className="wh-legacy-row" key={bill.id}><div><strong>{displayExpenseName(bill.label)}</strong><small>{order?.id&&order?.orderRef?<button type="button" className="wh-order-link wh-num" onClick={()=>openOrderDrawer(order.id,null,order.orderRef)}>{order.orderRef}</button>:(order?.orderRef||"历史订单")} · {bill.counterparty} · {stateLabel}</small></div><b className="wh-num">{yuan(bill.amount)}</b>{finance&&bill.status==="submitted"&&<Review busy={busy} onPass={reason=>act({action:"review",id:bill.id,version:bill.version,decision:"approved",reason},"历史账单已审核通过")} onReject={reason=>act({action:"review",id:bill.id,version:bill.version,decision:"rejected",reason},"历史账单已退回")}/>}{finance&&bill.status==="approved"&&paid<cents(bill.amount)&&<Pay today={today} payee={bill.counterparty} busy={busy} preset={money(cents(bill.amount)-paid)} onSave={fields=>act({action:"pay",id:bill.id,version:bill.version,...fields},"历史账单付款已登记")}/>}</article>;})}</details>}{!recordBatches.length&&!data.state.bills.length&&<p className="empty-state">还没有结算单。</p>}</section>}
  <dialog ref={manualDialog} className="wh-drawer" aria-label="手动补录其他费用" onClose={()=>setManual(false)}>{manual&&<form className="warehouse-form wh-inline" onSubmit={async event=>{event.preventDefault();if(await act({action:"manual",...draft},"其他费用已进入待打包")){manualDialog.current?.close();setTab("pack");}}}><h2>手动补录</h2><p className="wh-meta">只记其他费用，不从雕刻、镶嵌、市场配货等客服售后成本自动带入。</p><label>费用名称<input required maxLength={128} value={draft.label} onChange={event=>setDraft({...draft,label:event.target.value})}/></label><label>供应商／收款方<input required maxLength={128} value={draft.counterparty} onChange={event=>setDraft({...draft,counterparty:event.target.value})}/></label><label>结算金额 ¥<input required inputMode="decimal" className="wh-num" value={draft.amount} onChange={event=>setDraft({...draft,amount:event.target.value})}/></label><label>发生日期<input required type="date" max={today} value={draft.date} onChange={event=>setDraft({...draft,date:event.target.value})}/></label><div className="actions"><button type="submit" disabled={busy}>放入待打包</button><button type="button" className="secondary" onClick={()=>manualDialog.current?.close()}>取消</button></div></form>}</dialog>
  {drawerTarget&&<OrderCheckDrawer target={drawerTarget} detail={orderDetail} loading={drawerLoading} error={drawerError} canQuickPrice={canQuickPrice} onRetry={()=>void loadDrawer(drawerTarget.orderId)} onClose={closeOrderDrawer} onQuickPrice={()=>jumpToPrice(drawerTarget.itemId!)} onZoom={(shots,index)=>{setProofIndex(index);setProofView(shots);}}/>}
  {proofView&&<ShippingProofViewer shots={proofView} index={proofIndex} onClose={()=>setProofView(null)} onIndex={setProofIndex}/>}
  <p className="wh-caption">原石在已付全款且未标接待（PH）后自动进入待核算；成品在登记发货日期后自动进入。已提交或已打款的记录保留，并用红字提示需要冲抵。{demo?"演示试填只留在当前浏览器。":"正式结算单保存在服务器。"}</p>
  </>}
 </div>;
}

function OrderCheckDrawer({target,detail,loading,error,canQuickPrice,onRetry,onClose,onQuickPrice,onZoom}:{
 target:DrawerTarget;
 detail:WarehouseOrderDetail|null;
 loading:boolean;
 error:string;
 canQuickPrice:boolean;
 onRetry:()=>void;
 onClose:()=>void;
 onQuickPrice:()=>void;
 onZoom:(shots:ShippingShot[],index:number)=>void;
}){
 const photoCopy = orderDetailPhotoCopy(detail?.order.dealChannel, detail?.order.orderRef ?? target.orderRef);
 const orderedCards = prioritizeOrderCardPhotos(detail?.cardAttachments ?? [], target.itemId);
 const cardShots:ShippingShot[]=orderedCards.map(a=>({id:a.id,name:a.filename||photoCopy.photoLabel,src:a.url,remote:true}));
 const shipShots:ShippingShot[]=(detail?.shippingAttachments??[]).map(a=>({id:a.id,name:a.filename||"快递记录截图",src:a.url,remote:true}));
 const roomLabel=detail?.order.dealChannel==="private"
  ?"客服私推"
  :[detail?.order.liveRoomCode,detail?.order.hostName].filter(Boolean).join(" · ")||"—";

 return <div className="wh-order-drawer-root" role="dialog" aria-modal="true" aria-label={`订单核对 ${target.orderRef||detail?.order.orderRef||""}`}>
  <button type="button" className="wh-order-drawer-backdrop" aria-label="关闭订单抽屉" onClick={onClose}/>
  <aside className="wh-order-drawer-panel">
   <header className="wh-od-head">
    <div>
     <p className="wh-od-eyebrow">关联订单核对（只读）</p>
     <h2 className="wh-num">{detail?.order.orderRef||target.orderRef||"订单详情"}</h2>
    </div>
    <button type="button" className="secondary wh-od-close" onClick={onClose} aria-label="关闭抽屉">关闭</button>
   </header>

   <div className="wh-od-body">
    {loading&&<p className="wh-od-state" role="status">正在读取订单详情…</p>}
    {!loading&&error&&<div className="wh-od-error" role="alert"><p className="error">{error}</p><button type="button" className="secondary" onClick={onRetry}>重新读取</button></div>}
    {!loading&&!error&&detail&&<>
     <section className="wh-od-section">
      <div className="wh-od-section-head">
       <h3>1. 订单摘要</h3>
       <OrderStatusTags facts={detail.statusFacts}/>
      </div>
      <dl className="wh-od-kv">
       <div><dt>订单号</dt><dd className="wh-num">{detail.order.orderRef}</dd></div>
       <div><dt>开单日期</dt><dd className="wh-num">{detail.order.businessDate||"—"}</dd></div>
       <div><dt>客户名</dt><dd>{detail.order.customerLabel||"—"}</dd></div>
       <div><dt>经办客服</dt><dd>{detail.order.operatorName||"—"}</dd></div>
       <div><dt>直播间／渠道</dt><dd>{roomLabel}</dd></div>
       <div><dt>人设</dt><dd>{detail.order.personaName||"—"}</dd></div>
      </dl>
     </section>

     <section className="wh-od-section">
      <div className="wh-od-section-head">
       <h3>2. 成交与收款概览</h3>
       <span className="wh-od-settle-badge">{detail.summary.settlementLabel}</span>
      </div>
      <div className="wh-od-metrics">
       <div className="wh-od-metric wh-od-metric-hero">
        <span>订单合计</span>
        <strong className="wh-num">{yuan(detail.summary.orderTotalCny)}</strong>
        <small className="wh-num">开单价 {yuan(detail.summary.basePriceCny)} + 代购费 {yuan(detail.summary.buyingFeeCny)} + 售后追加 {yuan(detail.summary.afterSaleDueCny)}</small>
       </div>
       <div className="wh-od-metric">
        <span>客户已付金额</span>
        <strong className="wh-num">{moneyInCurrency(detail.summary.customerPaid,detail.summary.customerCurrency)}</strong>
        <small className="wh-num">约定总应收 {moneyInCurrency(detail.summary.customerTotalDue,detail.summary.customerCurrency)}</small>
       </div>
       <div className="wh-od-metric">
        <span>剩余尾款</span>
        <strong className={`wh-num ${detail.summary.customerBalance!=="0.00"?"is-warn":""}`}>{moneyInCurrency(detail.summary.customerBalance,detail.summary.customerCurrency)}</strong>
        <small>{detail.summary.settlementLabel}</small>
       </div>
      </div>
     </section>

     <section className="wh-od-section">
      <div className="wh-od-section-head">
       <h3>3. 本单全部商品明细（{detail.items.length} 件）</h3>
       {detail.items.length>1&&<span className="wh-od-hint">同单多件商品，请注意防重算</span>}
      </div>
      {detail.items.length?<div className="wh-od-items">
       {detail.items.map(item=>{
        const isCurrent=Boolean(target.itemId&&item.id===target.itemId);
        return <article key={item.id} className={`wh-od-item ${isCurrent?"is-current":""}`}>
         <div className="wh-od-item-top">
          <strong>{displayExpenseName(item.label)}</strong>
          <div className="wh-od-item-tags">
           {isCurrent&&<span className="wh-od-current-pill">当前核对</span>}
           {item.sourcingNoSettle&&<span className="order-tag tone-ph">接待（PH）</span>}
           <span className="wh-badge">{itemKindLabels[item.kind]||item.kind}</span>
          </div>
         </div>
         <div className="wh-od-item-grid">
          <span>料号：<b className="wh-num">{item.materialRef||"未填料号"}</b></span>
          <span>开单价：<b className="wh-num">{yuan(item.priceCny)}</b></span>
          <span>代购费：<b className="wh-num">{yuan(item.buyingFeeCny)}</b></span>
          <span>参考本价（白条价）：<b className="wh-num">{item.kind==="service"?"不适用":yuan(item.referenceCny)}</b></span>
         </div>
        </article>;
       })}
      </div>:<p className="wh-od-empty">历史简版订单暂无逐项商品明细。</p>}
     </section>

     <section className="wh-od-section">
      <h3>4. 原图与凭证区</h3>
      <div className="wh-od-proof-group">
       <span className="wh-od-proof-title">{photoCopy.photoLabel}（{cardShots.length}）</span>
       {cardShots.length?<div className="wh-od-gallery">
        {cardShots.map((shot,index)=><button type="button" key={shot.id} className="wh-od-thumb" onClick={()=>onZoom(cardShots,index)}>
         <AttachmentThumbnail src={shot.src} alt={shot.name}/>
         <span>查看大图</span>
        </button>)}
       </div>:<p className="wh-od-empty-img">暂无原图</p>}
      </div>
      <div className="wh-od-proof-group">
       <span className="wh-od-proof-title">快递记录截图（{shipShots.length}）</span>
       {shipShots.length?<div className="wh-od-gallery">
        {shipShots.map((shot,index)=><button type="button" key={shot.id} className="wh-od-thumb" onClick={()=>onZoom(shipShots,index)}>
         <AttachmentThumbnail src={shot.src} alt={shot.name}/>
         <span>查看大图</span>
        </button>)}
       </div>:<p className="wh-od-empty-img">暂无原图</p>}
      </div>
     </section>

     <section className="wh-od-section">
      <h3>5. 发货与备注</h3>
      <dl className="wh-od-kv">
       <div><dt>发货日期</dt><dd className="wh-num">{detail.order.shippedOn||"未发货"}</dd></div>
       <div className="wh-od-kv-full"><dt>订单备注</dt><dd>{detail.order.note||"无备注"}</dd></div>
      </dl>
     </section>
    </>}
   </div>

   <footer className="wh-od-footer">
    <button type="button" className="secondary" onClick={onClose}>关闭</button>
    {canQuickPrice&&<button type="button" onClick={onQuickPrice}>去核价确认</button>}
   </footer>
  </aside>
 </div>;
}

function PriceBox({item,today,busy,finance,open,onOpenChange,onViewOrder,onSave}:{
 item:QueueItem;today:string;busy:boolean;finance:boolean;open:boolean;
 onOpenChange:(open:boolean)=>void;onViewOrder:()=>void;
 onSave:(fields:{counterparty:string;amount:string;date:string})=>Promise<void>;
}){
 const [counterparty,setCounterparty]=useState(""),[amount,setAmount]=useState(item.referenceCny??""),[date,setDate]=useState(today);
 if(!open)return <div className="wh-card-actions">
  {!finance&&<button type="button" className="secondary" disabled={busy} onClick={()=>onOpenChange(true)}>核价确认</button>}
  <button type="button" className="secondary wh-view-order-btn" onClick={onViewOrder}>查看订单 ›</button>
 </div>;
 return <form className="warehouse-form wh-inline" onSubmit={event=>{event.preventDefault();void onSave({counterparty,amount,date});}}><label>结算供应商<input required maxLength={128} value={counterparty} onChange={event=>setCounterparty(event.target.value)}/></label><label>核定结算价 ¥<input required inputMode="decimal" className="wh-num" value={amount} onChange={event=>setAmount(event.target.value)}/></label><label>发生日期<input required type="date" max={today} value={date} onChange={event=>setDate(event.target.value)}/></label><div className="actions"><button type="submit" disabled={busy}>确认入待结</button><button type="button" className="secondary" onClick={()=>onOpenChange(false)}>收起</button></div></form>;
}
function Review({busy,onPass,onReject}:{busy:boolean;onPass:(reason:string)=>Promise<unknown>;onReject:(reason:string)=>Promise<unknown>}){
 const [reason,setReason]=useState("");
 return <form className="warehouse-form wh-inline" onSubmit={event=>event.preventDefault()}><label>审核说明<textarea required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label><div className="actions"><button type="button" disabled={busy||!reason.trim()} onClick={()=>void onPass(reason)}>审核通过</button><button type="button" className="secondary" disabled={busy||!reason.trim()} onClick={()=>void onReject(reason)}>退回</button></div></form>;
}
function Pay({today,payee,busy,preset,onSave}:{today:string;payee:string;busy:boolean;preset?:string;onSave:(fields:{amount?:string;date:string;payee:string;account:string;reference:string})=>Promise<unknown>}){
 const [form,setForm]=useState({amount:preset??"",date:today,payee,account:"",reference:""});
 return <form className="warehouse-form wh-inline" onSubmit={event=>{event.preventDefault();void onSave(form);}}>{preset&&<label>实际付款 ¥<input required inputMode="decimal" className="wh-num" value={form.amount} onChange={event=>setForm({...form,amount:event.target.value})}/></label>}<label>付款日期<input required type="date" max={today} value={form.date} onChange={event=>setForm({...form,date:event.target.value})}/></label><label>实际收款方<input required value={form.payee} onChange={event=>setForm({...form,payee:event.target.value})}/></label><label>公司付款账户<input required value={form.account} onChange={event=>setForm({...form,account:event.target.value})}/></label><label>付款流水号<input required value={form.reference} onChange={event=>setForm({...form,reference:event.target.value})}/></label><button type="submit" disabled={busy}>{preset?"保存实际付款":"标记打款"}</button></form>;
}
function Resubmit({batch,lines,busy,onSave}:{batch:Batch;lines:Line[];busy:boolean;onSave:(fields:{counterparty:string;lines:{id:string;amount:string}[]})=>Promise<unknown>}){
 const [counterparty,setCounterparty]=useState(batch.counterparty),[amounts,setAmounts]=useState(Object.fromEntries(lines.map(line=>[line.id,line.amount])));
 return <form className="warehouse-form wh-inline" onSubmit={event=>{event.preventDefault();void onSave({counterparty,lines:lines.map(line=>({id:line.id,amount:amounts[line.id]??line.amount}))});}}><label>结算供应商<input required value={counterparty} onChange={event=>setCounterparty(event.target.value)}/></label>{lines.map(line=><label key={line.id}>{displayExpenseName(line.label)} 核定价 ¥<input required inputMode="decimal" className="wh-num" value={amounts[line.id]??""} onChange={event=>setAmounts({...amounts,[line.id]:event.target.value})}/></label>)}<button type="submit" disabled={busy}>修改并重新提交</button></form>;
}
