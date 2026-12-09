import { AttachmentThumbnail } from "./AttachmentThumbnail";
import { dealPhotoCopy, orderDetailPhotoCopy } from "./orderPhotoModel";
import { yuan } from "./dashboardDisplay";
import { isServiceAccount } from './serviceAccounts';
import { OrderAfterSales } from "./OrderAfterSales";
import { DepositTransfer, transferMoney, type TransferOrderDraftProps } from "./DepositTransfer";
import { DEFAULT_PAYMENT_CHANNEL, PaymentChannelField } from "./PaymentChannelField";
import { PaymentProofField } from "./PaymentProofField";
import { ProofLightbox } from "./ProofLightbox";
import { OrderStatusTags } from "./OrderStatusTagView";
import { orderRecordFacts } from "./orderStatusTags";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, type Order, type OrderRecord, type User, type CsAccount, type Currency, type Team } from "./api";
import { toErrorMessage } from "./errors";
import { resolveImageMime } from "./imageMime";
import { createRequestGate } from "./requestGate";
import { toast } from "./Toast";
import { labelOrderStatus } from "./labels";
import { currencies, itemKindLabels, purposeLabels, itemPreview, money, cents, submissionKey, newRequestKey, defaultBuyingFee, buyingFeeAfterPriceChange, buyingFeeRestored } from "./commerceUi";
import { buildPerformanceTeamOptions, formatTeamDisplayName } from "./teamLifecycle";

export function Field({label,children,className}:{label:string;children:ReactNode;className?:string}){return <label className={className?`row ${className}`:"row"}>{label}{children}</label>;}
function groupedAmount(value: string | number | null | undefined, currency = "CNY") {
  const num = Number(value);
  const text = Number.isFinite(num) ? num.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : (value == null || value === "" ? "—" : String(value));
  return currency === "CNY" ? `¥${text}` : `${text} ${currency}`;
}
export function CurrencySelect({value,onChange,disabled}:{value:string;onChange:(v:Currency)=>void;disabled?:boolean}){return <select value={value} disabled={disabled} onChange={e=>onChange(e.target.value as Currency)}>{Object.entries(currencies).map(([v,l])=><option key={v} value={v}>{l}（{v}）</option>)}</select>;}
const REFRESH_AFTER_SAVE_FAILED="已保存，但列表刷新失败，请点刷新";
const isDemo=import.meta.env.MODE==="demo";
const STANDARD_LIVE_ROOMS=[
  { value: "一号直播间", label: "一号直播间（甜甜）", host: "甜甜" },
  { value: "二号直播间", label: "二号直播间（文强）", host: "文强" }
] as const;
const DemoOrderBasicFields=isDemo?lazy(()=>import("./demo/OrderBasicFields")):null;
const freshItem=()=>({kind:"material",label:"",materialRef:"",priceCny:"",buyingFeeCny:"",feeManual:false,sourcingNoSettle:false,materialCostCny:""});
function summarizeMaterial(rows:{materialRef:string;materialCostCny:string}[]):{error:string}|{materialLotNo:string;materialCostCny:string}{const materialLotNo=(rows[0]?.materialRef??"").trim().slice(0,64);let sum:bigint|null=null;for(const row of rows){const text=String(row.materialCostCny??"").trim();if(!text)continue;const value=cents(text);if(value===null)return {error:"本价 / 白条价请填写数字，最多两位小数"};sum=(sum??0n)+value;}return {materialLotNo,materialCostCny:sum===null?"":money(sum)};}

export function OrderWorkspace({today,user,selectedId,onSelectOrder,createOnMount=false,customerName,onOrdersChanged}:{today:string;user:User;selectedId:string;onSelectOrder:(id:string)=>void;createOnMount?:boolean;customerName?:string;onOrdersChanged?:()=>void}) {
  const canFill=user.role==="cs";
  const [orders,setOrders]=useState<Order[]>([]),[accounts,setAccounts]=useState<CsAccount[]>([]),[account,setAccount]=useState("");
  const [filters,setFilters]=useState({from:"",to:"",status:""}),[search,setSearch]=useState("");
  const [error,setError]=useState(""),[loading,setLoading]=useState(true),[createVersion,setCreateVersion]=useState(0);
  const [onlyOutstanding,setOnlyOutstanding]=useState(false);
  const createDrawer=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(canFill&&createOnMount&&!selectedId&&!createDrawer.current?.open)createDrawer.current?.showModal();},[canFill,createOnMount,selectedId]);
  const [newOrderId,setNewOrderId]=useState("");
  const selected=selectedId,previousSelected=useRef(selectedId);
  const gate=useRef(createRequestGate());
  async function load(){const ticket=gate.current.next();setLoading(true);try{const data=await api.orders(account,filters);if(ticket.isCurrent()){setOrders(data.orders);setError("");}}catch(e){if(ticket.isCurrent())setError(toErrorMessage(e));}finally{if(ticket.isCurrent())setLoading(false);}}
  useEffect(()=>{void load();return()=>{gate.current.next();};},[account,filters]);
  useEffect(()=>{if(previousSelected.current&&!selected)void load();previousSelected.current=selected;},[selected]);
  useEffect(()=>{if(!canFill)void api.csAccounts().then(d=>setAccounts(d.accounts)).catch(e=>setError(toErrorMessage(e)));},[canFill]);
  const matching=orders.filter(o=>`${o.orderRef} ${o.customerLabel??""} ${o.wechatId??""} ${o.personaCode??""} ${o.personaName??""} ${o.liveRoomCode??""} ${o.hostName??""} ${o.customerCode??""} ${o.operatorName??""} ${o.projectLine??""} ${o.materialLotNo??""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const outstanding = matching.filter(o => o.hasOpenBalance && !o.cancelled && o.status !== "refunded");
  const visible = onlyOutstanding ? outstanding : matching;
  return <><div className="commerce-workspace workspace-order-list" hidden={!!selected}><header className="commerce-heading"><div><p className="eyebrow">成交 · 收款 · 发货</p><h1>{canFill?"订单填报":"订单档案"}</h1></div><div className="actions"><button className="secondary" onClick={()=>void load()} disabled={loading}>刷新</button>{canFill&&<button type="button" onClick={()=>createDrawer.current?.showModal()}>＋ 登记一笔成交</button>}</div></header>
    {error&&<p role="alert" className="error">{error}</p>}
    {isDemo&&!canFill&&user.role!=="cs_supervisor"&&<details className="card commerce-create"><summary>试填开单卡（不保存）</summary><p className="notice">仅试填虚构内容，不提交数据，不改变订单档案。</p><CreateOrder today={today} operator="演示经办员" onSaved={()=>{}} previewOnly /></details>}
    {canFill&&<dialog ref={createDrawer} className="fill-drawer fill-order-drawer" aria-label="登记一笔成交"><div className="fill-drawer-body"><header className="commerce-line"><h2>登记一笔成交</h2><button type="button" className="secondary" onClick={()=>createDrawer.current?.close()}>关闭</button></header><CreateOrder key={createVersion} customerName={customerName} today={today} operator={isServiceAccount(user.accountKind)?"":user.displayName} onSaved={id=>{setCreateVersion(v=>v+1);createDrawer.current?.close();setNewOrderId(id);onSelectOrder(id);}} /></div></dialog>}
    <section className="card">{canFill&&<div className="fill-pills" role="group" aria-label="订单状态">{['','placed','in_production','shipped','refunded'].map(status=><button type="button" className="secondary" key={status} aria-pressed={filters.status===status} onClick={()=>setFilters({...filters,status})}>{status?labelOrderStatus(status):'全部'}</button>)}<button type="button" className="secondary" aria-pressed={onlyOutstanding} onClick={()=>setOnlyOutstanding(value=>!value)}>待收尾款 {loading||error?"—":outstanding.length} 单</button></div>}<details className="commerce-filters"><summary>筛选订单{filters.from||filters.to||filters.status||account?" · 已设置":""}</summary><div className="grid two order-filters-grid"><Field label="成交开始日期"><input type="date" max={today} value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></Field><Field label="成交结束日期"><input type="date" min={filters.from} max={today} value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></Field><Field label="订单状态"><select value={filters.status} onChange={e=>setFilters({...filters,status:e.target.value})}><option value="">全部</option>{["placed","in_production","shipped","refunded"].map(s=><option key={s} value={s}>{labelOrderStatus(s)}</option>)}</select></Field>{!canFill&&<Field label="归属客服接待账号"><select value={account} onChange={e=>setAccount(e.target.value)}><option value="">全部可见接待账号及原账号</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.wechatId} {a.phoneLabel}</option>)}</select></Field>}</div></details><Field className="order-search-field" label="查找订单 / 客户称呼 / 接待账号"><input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></Field>
    <p className="notice">{loading?"正在读取…":`${visible.length} 笔订单`} · 成交额为人民币报价，客户付款与公司到账分别记录。</p><div className="commerce-list">{!loading&&!visible.length&&<div className="empty-state"><strong>当前范围暂无订单</strong><p>{onlyOutstanding?"当前筛选范围内没有待收尾款订单。":canFill?"点上方“＋ 登记一笔成交”开始登记。":"可调整筛选日期或状态查看。"}</p></div>}{visible.map(o=>{const cost=o.materialCostCny??o.materialCost;const persona=o.personaName||"人设待补";const roomHost=o.dealChannel==="private"?"客服私推":o.liveRoomCode?(o.hostName?`${o.liveRoomCode}（${o.hostName}）`:o.liveRoomCode):(o.hostName||"直播间待补");const operator=o.operatorName||"客服待补";return <button type="button" className="commerce-record secondary" key={o.id} onClick={()=>onSelectOrder(o.id)}><span><span className="order-card-head"><strong>{o.customerLabel||"未登记称呼"}</strong><span className={`order-status-pill ${o.cancelled?"is-cancelled":""}`}>{o.cancelled?"已跑单":labelOrderStatus(o.status)}</span></span><small>{o.orderRef} · {o.businessDate}{o.hasSourcingNoSettle?" · 含接待（PH）":""}{!o.workflowEnabled?" · 历史简版":""}</small><small>{persona} · {roomHost} · {operator}</small>{(cost||o.materialLotNo)&&<small>本价（白条价） {cost?`¥ ${cost}`:"未登记"}{o.materialLotNo?` · 料号 ${o.materialLotNo}`:""}</small>}</span><span className="commerce-amount">{yuan(o.amount)}<small>查看档案 ›</small></span></button>;})}</div></section>
  </div>{selected&&<OrderDetail initialPayment={selected===newOrderId} onBack={()=>{setNewOrderId("");onSelectOrder("");}} onDeleted={()=>{setNewOrderId("");onOrdersChanged?.();onSelectOrder("");}} onRoomCorrected={onOrdersChanged} key={selected} id={selected} today={today} canFill={canFill} canCancel={canFill||user.role==="cs_supervisor"} canCorrectRoom={user.role==="cs_supervisor"} canDelete={user.role==="boss"||user.role==="cs_supervisor"}/>}</>;

}

export type OrderPracticeDraft = {channel:"live"|"private";businessDate:string;personaName?:string;liveRoomCode?:string;hostName?:string;note?:string;performanceTeamId?:string;performanceTeamName?:string;materialCny:string;feeCny:string;customerCurrency:Currency;customerDue:string;materialRef:string;materialCostCny?:string;cardPhoto?:string;items:{kind:string;channel?:"live"|"private";materialRef:string;priceCny:string;buyingFeeCny:string}[]};
export function CreateOrder({today,operator,onSaved,initial,previewOnly=false,registeredRoom,channel,onPractice,customerName,customerPersonaName,customerPersonaCode,practiceTeams,practiceLabel="确认登记成交",customerLeadId,customerLayout=false,depositTransfer}:{today:string;operator:string;onSaved:(id:string)=>void;initial?:OrderRecord;previewOnly?:boolean;registeredRoom?:{name:string;host:string};channel?:"live"|"private";onPractice?:(draft:OrderPracticeDraft)=>void;practiceLabel?:string;customerName?:string;customerPersonaName?:string;customerPersonaCode?:string;practiceTeams?:readonly Team[];customerLeadId?:string;customerLayout?:boolean;depositTransfer?:TransferOrderDraftProps}) {
  const [dealChannel,setDealChannel]=useState<"live"|"private">(initial?.details?.dealChannel??channel??"live");
  const activeChannel=channel??dealChannel;
  const [form,setForm]=useState({businessDate:today,orderRef:"",customerLabel:customerName??"",personaName:customerPersonaName??"",personaCode:customerPersonaCode??"",liveRoomCode:"",hostName:"",customerCode:"",operatorName:operator,projectLine:"",source:"",note:"",customerCurrency:depositTransfer?.currency ?? ("CNY" as Currency),customerDue:"",materialCostCny:"",materialLotNo:"",...(initial ? {businessDate:initial.order.business_date,orderRef:initial.order.order_ref,customerLabel:initial.order.customer_label,personaName:initial.details!.personaName,personaCode:initial.details!.personaCode??"",liveRoomCode:initial.details!.liveRoomCode??"",hostName:initial.details!.hostName??"",customerCode:initial.details!.customerCode??"",operatorName:initial.details!.operatorName,projectLine:initial.details!.projectLine??"",source:initial.details!.source,note:initial.order.note??"",customerCurrency:initial.details!.customerCurrency,customerDue:initial.details!.customerDue,materialCostCny:initial.order.material_cost_cny??"",materialLotNo:initial.order.material_lot_no??""} : {})});
  const [transferReview,setTransferReview]=useState<{body:Record<string,unknown>;photos:File[];balance:bigint}|null>(null);
  const initialTeamId = initial?.order.performance_team_id ?? "";
  const initialTeamName = initial?.order.performance_team_name ?? "";
  const initialTeamIsActive = initial?.order.performance_team_is_active !== false;
  const [teamsByDate,setTeamsByDate] = useState<{date:string;teams:Team[];error?:string}|null>(null);
  const [selectedTeam,setSelectedTeam] = useState(initialTeamId);
  const [personaOptions,setPersonaOptions] = useState<string[]>([]);
  const [personaLoading,setPersonaLoading] = useState(true);
  useEffect(()=>{
    let active=true;
    setPersonaLoading(true);
    void api.orderPersonaOptions().then(list=>{
      if(active)setPersonaOptions(list);
    }).catch(()=>{
      if(active)setPersonaOptions([]);
    }).finally(()=>{
      if(active)setPersonaLoading(false);
    });
    return ()=>{active=false;};
  },[]);
  const chooseTeam = !previewOnly || Boolean(practiceTeams);
  useEffect(()=>{
    if (!chooseTeam || practiceTeams || !form.businessDate || form.businessDate>today) return;
    let active=true;
    const date=form.businessDate;
    setTeamsByDate(null);
    if (!initial) setSelectedTeam("");
    void api.orderPerformanceTeams(date).then(teams=>{
      if(active)setTeamsByDate({date,teams});
    }).catch(cause=>{
      if(active)setTeamsByDate({date,teams:[],error:toErrorMessage(cause)});
    });
    return ()=>{active=false;};
  },[chooseTeam,form.businessDate,initial,practiceTeams,today]);
  const dateTeams = teamsByDate?.date===form.businessDate ? teamsByDate : null;
  const availableTeams = practiceTeams ?? dateTeams?.teams ?? [];
  const teamOptions = buildPerformanceTeamOptions(
    availableTeams,
    initial && initialTeamId ? { id: initialTeamId, name: initialTeamName, isActive: initialTeamIsActive } : null
  );
  const performanceTeamId = teamOptions.length===1 ? teamOptions[0].id : teamOptions.find(team=>team.id===selectedTeam)?.id;
  const teamNotice = dateTeams?.error || (!practiceTeams&&!dateTeams
    ? "请选择开单日期，或等待读取小组"
    : "开单日没有可用的所属小组，请联系管理员分配");
  const [reason,setReason]=useState(""); const [items,setItems]=useState(initial?.items?.map((i,index)=>{const ch=initial?.details?.dealChannel??activeChannel;const auto=defaultBuyingFee(i.price_cny,i.kind,ch);return {kind:i.kind,label:i.label,materialRef:i.material_ref||(index===0?(initial.order.material_lot_no??""):""),priceCny:i.price_cny,buyingFeeCny:i.buying_fee_cny,feeManual:!!auto&&i.buying_fee_cny!==auto,sourcingNoSettle:Boolean(i.sourcing_no_settle),materialCostCny:index===0?(initial.order.material_cost_cny??""):""};})??[freshItem()]),[busy,setBusy]=useState(false),[error,setError]=useState("");const key=useRef(submissionKey());
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [error]);
  const privateDeal=activeChannel==="private";const photoCopy=dealPhotoCopy(activeChannel,Boolean(initial));const existingCardShots=(initial?.attachments??[]).filter(a=>(a.kind??"card")==="card");const previews=items.map(i=>itemPreview(i.priceCny,i.kind,privateDeal?"0.00":i.feeManual?i.buyingFeeCny:undefined,activeChannel)),total=previews.every(p=>p!==null)?money(previews.reduce((n,p)=>n+(p?.total??0n),0n)):"—";
  function practiceDraft(){if(chooseTeam&&!performanceTeamId)return null;let material=0n,fee=0n;if(!items.length)return null;for(const item of items){const price=cents(item.priceCny);const preview=itemPreview(item.priceCny,item.kind,privateDeal?"0.00":item.feeManual?item.buyingFeeCny:undefined,activeChannel);const feeCents=preview?cents(preview.fee):null;if(price===null||feeCents===null)return null;material+=price;fee+=feeCents;}const materialSummary=summarizeMaterial(items);return {channel:activeChannel,businessDate:form.businessDate,personaName:form.personaName.trim(),liveRoomCode:privateDeal?"":form.liveRoomCode,hostName:privateDeal?"":form.hostName,note:form.note.trim(),performanceTeamId,performanceTeamName:availableTeams.find(team=>team.id===performanceTeamId)?.name,materialCny:money(material),feeCny:money(fee),customerCurrency:form.customerCurrency,customerDue:form.customerDue,materialRef:(items[0]?.materialRef??"").trim().slice(0,64),materialCostCny:("materialCostCny" in materialSummary ? materialSummary.materialCostCny || undefined : undefined),cardPhoto:orderPhoto?.preview||undefined,items:items.map(i=>({kind:i.kind,channel:activeChannel,materialRef:i.materialRef,priceCny:i.priceCny,buyingFeeCny:privateDeal?'0.00':itemPreview(i.priceCny,i.kind,i.feeManual?i.buyingFeeCny:undefined,activeChannel)?.fee??'0.00'}))};}
  const [orderPhoto, setOrderPhoto] = useState<{ file: File; preview: string } | null>(null);
  const [photoLightboxIndex, setPhotoLightboxIndex] = useState(-1);
  const photoCheckToken = useRef<symbol | null>(null);
  useEffect(() => () => { photoCheckToken.current = null; }, []);

  async function setSingleOrderPhoto(file: File | null) {
    const token = Symbol();
    photoCheckToken.current = token;
    if (!file) {
      setOrderPhoto(null);
      return;
    }
    const copy = dealPhotoCopy(activeChannel, Boolean(initial));
    if (file.size > 8 * 1024 * 1024) {
      setError(copy.formatError);
      return;
    }

    try {
      const mime = await resolveImageMime(file);
      if (!mime) {
        if (photoCheckToken.current === token) setError(copy.formatError);
        return;
      }
      const preview = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file.slice(0, file.size, mime));
      });
      const image = new Image();
      image.src = preview;
      await image.decode();

      if (photoCheckToken.current !== token) return;
      setOrderPhoto({ file, preview });
      setError("");
    } catch {
      if (photoCheckToken.current === token) setError(copy.readError);
    }
  }

  function removeItem(index: number) {
    setItems(current => current.filter((_, n) => n !== index));
  }
  function switchChannel(nextChannel:"live"|"private"){setDealChannel(nextChannel);setError(current=>(current==="请上传开单卡截图"||current==="请上传商品图片")?"":current);if(nextChannel==="private"){setForm(current=>({...current,liveRoomCode:"",hostName:"",source:""}));}setItems(current=>current.map(item=>{const fee=buyingFeeAfterPriceChange(item.kind,item.priceCny,{feeCny:item.buyingFeeCny,manual:nextChannel==="live"?false:item.feeManual},nextChannel);return {...item,buyingFeeCny:fee.feeCny,feeManual:nextChannel==="private"?false:fee.manual};}));}
  function patchItem(index:number,patch:Partial<(typeof items)[number]>){if(activeChannel==="private"){setItems(items.map((x,n)=>n===index?{...x,...patch,buyingFeeCny:"0.00",feeManual:false}:x));return;}setItems(items.map((x,n)=>{if(n!==index)return x;const next={...x,...patch};if(patch.kind&&patch.kind!=="material"){const fee=buyingFeeRestored(next.priceCny,patch.kind,activeChannel);return {...next,buyingFeeCny:fee.feeCny,feeManual:fee.manual};}if(patch.priceCny!=null||patch.kind!=null){const fee=buyingFeeAfterPriceChange(next.kind,next.priceCny,{feeCny:next.buyingFeeCny,manual:next.feeManual},activeChannel);return {...next,buyingFeeCny:fee.feeCny,feeManual:fee.manual};}return next;}));}
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (previewOnly || busy || (chooseTeam && !performanceTeamId)) return;
    if (!initial && !orderPhoto) {
      setError(photoCopy.missingError);
      toast.error(photoCopy.missingError);
      return;
    }
    const materialSummary = summarizeMaterial(items);
    if ("error" in materialSummary) {
      setError(materialSummary.error);
      toast.error(materialSummary.error);
      return;
    }
    const preparedItems = items.map(item => ({
      kind: item.kind,
      dealChannel: activeChannel,
      label: item.label.trim() || (item.kind === "material" ? "原石" : item.kind === "finished" ? "成品" : "工费 / 镶嵌 / 服务"),
      materialRef: item.materialRef,
      priceCny: item.priceCny,
      buyingFeeCny: activeChannel === "private" ? "0.00" : item.feeManual ? item.buyingFeeCny : (defaultBuyingFee(item.priceCny, item.kind, activeChannel) ?? "0.00"),
      sourcingNoSettle: initial ? item.kind !== "service" && Boolean(item.sourcingNoSettle) : false
    }));
    const hideCustomerPersona = customerLayout && !initial;
    const body = {
      ...form,
      liveRoomCode: activeChannel === "private" ? "" : form.liveRoomCode,
      hostName: activeChannel === "private" ? "" : form.hostName,
      source: activeChannel === "private" ? "" : form.source,
      operatorName: !initial && operator ? operator : form.operatorName,
      personaName: hideCustomerPersona ? (form.personaName.trim() || (activeChannel === "live" ? "无" : "")) : form.personaName,
      materialLotNo: materialSummary.materialLotNo,
      materialCostCny: materialSummary.materialCostCny,
      orderRef: initial ? form.orderRef : "",
      dealChannel: activeChannel,
      items: preparedItems,
      ...(performanceTeamId ? { performanceTeamId } : {}),
      ...(!initial ? { customerLeadId } : {})
    };
    setError("");
    if (depositTransfer) {
      const due = cents(depositTransfer.currency === "CNY" ? total : form.customerDue);
      const credit = cents(depositTransfer.amount);
      if (due === null || credit === null || due < credit) {
        setError("新单的约定金额不足抵扣原定金，差额请交财务处理。");
        return;
      }
      setTransferReview({ body, photos: [orderPhoto!.file], balance: due - credit });
      return;
    }
    setBusy(true);
    try {
      const result = initial
        ? await api.correctOrderRecord(initial.order.id, { ...body, version: initial.details!.version, reason })
        : await api.createOrderRecord({ ...body, requestKey: key.current(body) });
      const uploadErrors: string[] = [];
      if (orderPhoto?.file) {
        try {
          await api.uploadOrderPhoto(result.id, orderPhoto.file, "");
        } catch (cause) {
          uploadErrors.push(`${photoCopy.shortName}上传失败：${toErrorMessage(cause, "请稍后在订单详情补传")}`);
        }
      }
      if (uploadErrors.length) toast.error(`订单已保存，但${uploadErrors.join("；")}`);
      else if (!initial) {
        const createdRef = "orderRef" in result && result.orderRef ? result.orderRef : "自动单号";
        toast.success(`已登记成交（${createdRef} · ${form.customerLabel.trim()}），${photoCopy.shortName}已留底，可继续登记收款`);
      }
      onSaved(result.id);
    } catch (cause) {
      const message = toErrorMessage(cause, "保存失败");
      setError(message);
      toast.error(`${initial ? "成交更正" : "登记成交"}未保存：${message}`);
    } finally {
      setBusy(false);
    }
  }
  async function saveTransfer(event: FormEvent) {
    event.preventDefault();
    if (!depositTransfer || !transferReview || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await depositTransfer.onCreate(transferReview.body, transferReview.photos);
      depositTransfer.onSaved(result.id);
    } catch (cause) {
      setError(toErrorMessage(cause, "新建成交并转单未完成"));
    } finally {
      setBusy(false);
    }
  }
  if (depositTransfer && transferReview) return <form onSubmit={saveTransfer}>
    <p>转入新建成交（提交后生成单号） · 抵扣后尾款 {transferMoney(transferReview.balance, depositTransfer.currency)}</p>
    {error && <p ref={errorRef} role="alert" className="error">{error}</p>}
    <div className="actions">
      <button type="button" className="secondary" disabled={busy} onClick={() => { setTransferReview(null); setError(""); }}>返回修改开单卡</button>
      <button type="submit" disabled={busy}>{busy ? "正在上传并提交…" : "确认新建成交并转单"}</button>
    </div>
  </form>;
  const teamFieldNode = chooseTeam && (!initial || teamOptions.length > 0) ? <Field label="业绩归属小组">
    <select aria-label="业绩归属小组" required value={performanceTeamId??""} disabled={teamOptions.length<2||busy} onChange={e=>setSelectedTeam(e.target.value)}>
      {teamOptions.length!==1&&<option value="">{teamOptions.length?"请选择小组":teamNotice}</option>}
      {teamOptions.map(team=><option key={team.id} value={team.id}>{team.label}</option>)}
    </select>
    {!teamOptions.length&&<small>{teamNotice}</small>}
  </Field> : null;
  const channelFieldNode = <Field label="成交渠道">
    <select aria-label="成交渠道" value={activeChannel} disabled={busy||Boolean(channel)} onChange={event=>switchChannel(event.target.value as "live"|"private")}>
      <option value="live">直播间开单</option>
      <option value="private">客服私推</option>
    </select>
  </Field>;
  return <form className={customerLayout?"order-create-form cs-deal-form":"order-create-form"} onSubmit={submit}>
    <div className={customerLayout ? "cs-form-section" : undefined}>
      {customerLayout && <h3 className="cs-form-section-title">开单信息</h3>}
      {DemoOrderBasicFields&&!depositTransfer?<Suspense fallback={<p role="status">正在打开开单信息…</p>}><DemoOrderBasicFields lockedCustomer={customerName} hidePersona={customerLayout&&!initial} channel={activeChannel} fields={form} registeredRoom={activeChannel==="live"?registeredRoom:undefined} personaOptions={personaOptions} personaLoading={personaLoading} today={today} editing={!!initial} teamField={teamFieldNode} channelField={channelFieldNode} onChange={patch=>setForm(current=>({...current,...patch}))}/></Suspense>:<div className="grid two cs-deal-basic-grid">
        <Field label="开单日期"><input aria-label="开单日期" required type="date" readOnly={Boolean(depositTransfer)} max={today} value={form.businessDate} onChange={e=>setForm({...form,businessDate:e.target.value})}/></Field>
        {initial && <Field label="订单编号"><input aria-label="订单编号" readOnly className="lead-locked-input" maxLength={64} value={form.orderRef}/></Field>}
        {teamFieldNode}
        {channelFieldNode}
        {activeChannel==="private" ? (
          <Field label="主播 / 直播间"><select aria-label="主播 / 直播间" disabled value=""><option value="">私推单无需选择</option></select></Field>
        ) : (() => {
          const current=form.liveRoomCode.trim();
          const hasLegacy=Boolean(current&&!STANDARD_LIVE_ROOMS.some(r=>r.value===current));
          return <Field label="主播 / 直播间"><select aria-label="主播 / 直播间" required value={form.liveRoomCode} onChange={e=>{const nextRoom=e.target.value;const matched=STANDARD_LIVE_ROOMS.find(r=>r.value===nextRoom);const nextHost=matched?matched.host:nextRoom?(initial?.details?.hostName??form.hostName):"";setForm({...form,liveRoomCode:nextRoom,hostName:nextHost});}}><option value="">请选择直播间</option>{STANDARD_LIVE_ROOMS.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}{hasLegacy&&<option value={current}>{current}{form.hostName?`（${form.hostName} · 历史记录）`:"（历史记录）"}</option>}</select></Field>;
        })()}
        <Field label="客户名"><input aria-label="客户名" required maxLength={64} readOnly={customerLayout&&!initial&&Boolean(customerName)} className={customerLayout&&!initial&&Boolean(customerName)?"lead-locked-input":undefined} value={customerLayout&&!initial&&customerName?customerName:form.customerLabel} onChange={e=>{if(!(customerLayout&&!initial&&customerName))setForm({...form,customerLabel:e.target.value});}}/></Field>
        {(() => {
          const locked=!initial&&Boolean(operator);
          return <Field label="经办客服姓名"><input aria-label="经办客服姓名" required maxLength={128} disabled={locked} className={locked?"lead-locked-input":undefined} value={locked?operator:form.operatorName} onChange={e=>{if(!locked)setForm({...form,operatorName:e.target.value});}}/></Field>;
        })()}
        {!(customerLayout&&!initial) && (() => {
          const current=form.personaName.trim();
          const names=personaOptions.filter(name=>name!=="无");
          const hasLegacy=Boolean(current&&current!=="无"&&!names.includes(current));
          return <Field label="人设 / 主页"><select aria-label="人设 / 主页" required={activeChannel!=="private"} value={activeChannel==="private"&&current==="无"?"":form.personaName} onChange={e=>setForm({...form,personaName:e.target.value,personaCode:""})}><option value="">{activeChannel==="private"?"无":personaLoading?"正在加载拍剪人设…":personaOptions.length?"请选择人设 / 主页":"暂无拍剪人设记录"}</option>{activeChannel==="live"&&<option value="无">无</option>}{names.map(p=><option key={p} value={p}>{p}</option>)}{hasLegacy&&<option value={current}>{current}（历史记录）</option>}</select></Field>;
        })()}
      </div>}
    </div>

        {!customerLayout&&<h3>商品明细</h3>}
        {items.map((i,index)=>{
          const category = <Field label="商品类别"><select aria-label={`第 ${index+1} 件商品类别`} value={i.kind} onChange={e=>patchItem(index,{kind:e.target.value})}><option value="material">原石</option><option value="finished">成品</option>{i.kind==="service"&&<option value="service">工费 / 镶嵌 / 服务</option>}</select></Field>;
          const materialRef = <Field label="料子编号（可选）"><input aria-label={`第 ${index+1} 件料子编号`} maxLength={128} value={i.materialRef} onChange={e=>setItems(items.map((x,n)=>n===index?{...x,materialRef:e.target.value}:x))}/></Field>;
          const openingPrice = <Field label={i.kind==="service"?"服务费（¥）":"开单价（¥）"}><input required className="num-input" aria-label={`第 ${index+1} 件开单价`} inputMode="decimal" value={i.priceCny} onChange={e=>patchItem(index,{priceCny:e.target.value})}/></Field>;
          const fee = activeChannel!=="private"&&i.kind==="material"?<Field label="代购费（¥）"><input className="num-input" inputMode="decimal" aria-label={`第 ${index+1} 件代购费`} value={i.buyingFeeCny} onChange={e=>{setItems(items.map((x,n)=>n===index?{...x,buyingFeeCny:e.target.value,feeManual:true}:x));}}/>{i.feeManual&&previews[index]?.autoFee!=null&&<button type="button" className="text-action" onClick={()=>setItems(items.map((x,n)=>n===index?{...x,buyingFeeCny:buyingFeeRestored(x.priceCny,x.kind,activeChannel).feeCny,feeManual:false}:x))}>恢复按 10% 计算（{previews[index]?.autoFee}）</button>}</Field>:<Field label="代购费（¥）"><input className="num-input" readOnly tabIndex={-1} aria-label={`第 ${index+1} 件代购费`} value={previews[index]?.fee??""}/></Field>;
          const materialCost = <Field label="本价 / 白条价 (¥)"><input className="num-input" inputMode="decimal" aria-label={`第 ${index+1} 件本价`} value={i.materialCostCny} onChange={e=>setItems(items.map((x,n)=>n===index?{...x,materialCostCny:e.target.value}:x))}/></Field>;
          const currencyField = <Field label="与客户约定的付款币种"><CurrencySelect value={form.customerCurrency} disabled={Boolean(depositTransfer)} onChange={v=>setForm({...form,customerCurrency:v})}/></Field>;
          return <fieldset className="commerce-item" key={index}><legend>{customerLayout?`商品与金额 · 第 ${index+1} 件`:`第 ${index+1} 件`}</legend>
            {initial&&i.kind==="service"&&<Field label="服务 / 加工项目名"><input required maxLength={128} value={i.label} onChange={e=>setItems(items.map((x,n)=>n===index?{...x,label:e.target.value}:x))}/></Field>}
            <div className="item-pair">{category}{materialRef}</div>
            <div className="item-pair">{openingPrice}{fee}</div>
            <div className="item-pair">{materialCost}{currencyField}</div>
            {items.length>1&&<div className="commerce-line"><button type="button" className="secondary" onClick={()=>removeItem(index)}>移除此件</button></div>}
          </fieldset>;
        })}
        <div className="cs-deal-add-wrap"><button type="button" className="secondary cs-deal-add-btn" disabled={items.length>=(depositTransfer?12:50)} onClick={()=>setItems([...items,freshItem()])}>＋ 再加一件</button></div>
        {(() => {
          const existingShots = initial ? existingCardShots.map((a, idx) => {
            const src = a.url || `/api/order-records/${initial.order.id}/attachments/${a.id}`;
            return { src, name: a.filename || `${photoCopy.shortName} ${idx + 1}`, href: src };
          }) : [];
          const activeShots = orderPhoto
            ? [{ src: orderPhoto.preview, name: orderPhoto.file.name || photoCopy.shortName }]
            : existingShots;
          return (
            <section className="cs-deal-photo-card" aria-label={photoCopy.shortName}>
              <div className="cs-deal-photo-head">
                <strong className="cs-deal-photo-title">{photoCopy.title}</strong>
                <p className="cs-deal-photo-hint">{photoCopy.hint}</p>
              </div>
              {orderPhoto ? (
                <div className="cs-deal-photo-preview">
                  <button type="button" className="cs-deal-photo-thumb" onClick={() => setPhotoLightboxIndex(0)} aria-label={`预览${photoCopy.inputLabel}`}>
                    <AttachmentThumbnail src={orderPhoto.preview} alt={photoCopy.shortName} />
                  </button>
                  <div className="cs-deal-photo-meta">
                    <span className="cs-deal-photo-name" title={orderPhoto.file.name}>{orderPhoto.file.name}</span>
                    <div className="cs-deal-photo-actions">
                      <button type="button" className="secondary cs-deal-photo-btn" onClick={() => setPhotoLightboxIndex(0)}>预览</button>
                      <label className="cs-deal-photo-btn cs-deal-photo-replace">
                        更换
                        <input
                          type="file"
                          aria-label={`更换${photoCopy.inputLabel}`}
                          accept="image/jpeg,image/png,image/webp"
                          disabled={busy}
                          onChange={e => {
                            const file = e.target.files?.[0] ?? null;
                            e.currentTarget.value = "";
                            if (file) void setSingleOrderPhoto(file);
                          }}
                        />
                      </label>
                      <button type="button" className="secondary cs-deal-photo-btn is-danger" disabled={busy} onClick={() => void setSingleOrderPhoto(null)}>删除</button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {initial && existingShots.length > 0 && (
                    <div className="cs-deal-photo-existing" aria-label="已有原图">
                      {existingShots.map((shot, idx) => (
                        <button key={`${idx}-${shot.name}`} type="button" className="cs-deal-photo-thumb" onClick={() => setPhotoLightboxIndex(idx)} aria-label={`查看${photoCopy.inputLabel} ${idx + 1}`}>
                          <AttachmentThumbnail src={shot.src} alt={shot.name} />
                        </button>
                      ))}
                    </div>
                  )}
                  <label className={initial && existingShots.length > 0 ? "cs-deal-photo-drop is-compact" : "cs-deal-photo-drop"}>
                    <span className="cs-deal-photo-drop-title">{initial && existingShots.length > 0 ? "＋ 更换 / 补传图片" : "＋ 点击上传图片"}</span>
                    <small className="cs-deal-photo-drop-sub">支持 JPEG / PNG / WebP，单张不超过 8MB</small>
                    <input
                      type="file"
                      aria-label={photoCopy.inputLabel}
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy}
                      onChange={e => {
                        const file = e.target.files?.[0] ?? null;
                        e.currentTarget.value = "";
                        void setSingleOrderPhoto(file);
                      }}
                    />
                  </label>
                </>
              )}
              <ProofLightbox
                open={photoLightboxIndex >= 0 && photoLightboxIndex < activeShots.length}
                title={photoCopy.lightboxTitle}
                subtitle={initial ? `${initial.order.order_ref} · ${initial.order.customer_label || "客户"}` : (customerLayout && customerName ? customerName : form.customerLabel || undefined)}
                shots={activeShots}
                index={photoLightboxIndex}
                onIndex={setPhotoLightboxIndex}
                onClose={() => setPhotoLightboxIndex(-1)}
              />
            </section>
          );
        })()}
        <div className="cs-deal-extra-wrap">
          {form.customerCurrency!=="CNY"&&<div className="grid two"><Field label={`约定总应收 · ${currencies[form.customerCurrency]}`}><input required className="num-input" inputMode="decimal" value={form.customerDue} onChange={e=>setForm({...form,customerDue:e.target.value})}/></Field></div>}
          {form.customerCurrency!=="CNY"&&<p className="notice order-fx-note">按约定外币计应收，不受结汇汇率影响</p>}
          <Field label="备注"><textarea maxLength={500} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></Field>
          {initial&&<><p className="notice">修改明细后，已有照片保留在整笔订单中。</p><Field label="修改原因"><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field></>}
          {previewOnly&&<p role="status" className="notice">试填预览 · 不写入正式后台</p>}
        </div>
      <div className="order-submit-bar">
        {error&&<p ref={errorRef} role="alert" className="error">{error}</p>}
        <div className="order-submit-row"><div className="order-submit-total"><span>成交总额</span><strong>{total==="—"?"—":yuan(total)}</strong></div>
        {previewOnly?onPractice&&<button type="button" disabled={chooseTeam&&!performanceTeamId} onClick={event=>{if(customerLayout&&!event.currentTarget.form?.reportValidity())return;const materialSummary=summarizeMaterial(items);if("error" in materialSummary){setError(materialSummary.error);return;}const draft=practiceDraft();if(!draft){setError("请先填写每件商品的开单价");return;}if(!orderPhoto){setError(photoCopy.missingError);toast.error(photoCopy.missingError);return;}try{onPractice(draft);setError("");}catch(cause){setError(toErrorMessage(cause));}}}>{practiceLabel}</button>:<button disabled={busy||(chooseTeam&&!performanceTeamId)}>{busy?"保存中…":initial?"保存成交更正":depositTransfer?"核对新单与抵扣":"确认登记成交"}</button>}
        </div>
      </div>
  </form>;
}

type OrderDetailProps = {initialPayment:boolean;initialAfterSales?:boolean;backLabel?:string;onBack:()=>void;onDeleted:()=>void;onRoomCorrected?:()=>void;id:string;today:string;canFill:boolean;canCancel:boolean;canDelete:boolean;canCorrectRoom:boolean;perfMode?:boolean;customerLeadId?:string|null;onOpenCustomer?:(leadId:string)=>void;onChanged?:()=>void};

export function OrderDetail(props: OrderDetailProps) {
  const [orderPath, setOrderPath] = useState<string[]>([]);
  const selected = orderPath.at(-1);
  function openRelatedOrder(id: string) {
    setOrderPath(path => {
      if (id === props.id) return [];
      const existing = path.lastIndexOf(id);
      return existing >= 0 ? path.slice(0, existing + 1) : [...path, id];
    });
  }
  if (!selected) return <OrderDetailView key={props.id} {...props} openRelatedOrder={openRelatedOrder} />;
  const back = () => setOrderPath(path => path.slice(0, -1));
  return <OrderDetailView
    {...props} key={selected} id={selected} backLabel="返回上一笔订单"
    initialPayment={false} initialAfterSales={false} customerLeadId={undefined}
    onBack={back} onDeleted={() => { props.onChanged?.(); back(); }} openRelatedOrder={openRelatedOrder}
  />;
}

function OrderDetailView({id,today,canFill,canCancel,canDelete,canCorrectRoom,onBack,onDeleted,onRoomCorrected,initialPayment,initialAfterSales=false,backLabel="返回订单列表",perfMode=false,customerLeadId,onOpenCustomer,onChanged,openRelatedOrder}:OrderDetailProps&{openRelatedOrder:(id:string)=>void}) {
  const [data,setData]=useState<OrderRecord|null>(null),[error,setError]=useState("");
  const [summaryActionTarget, setSummaryActionTarget] = useState<HTMLDivElement | null>(null);
  const [busy,setBusy]=useState(false); const [editing,setEditing]=useState(false);
  const [payment,setPayment]=useState({paymentDate:today,amount:"",currency:"CNY" as Currency,creditAmount:"",receivedCny:"",allowOverpay:false,purpose:"deposit",channel:DEFAULT_PAYMENT_CHANNEL,thirdParty:false,reference:"",note:"",afterSaleChargeId:""});
  const [payProof,setPayProof]=useState<File|null>(null);
  const [resubmitId,setResubmitId]=useState("");
  const [resubmitForm,setResubmitForm]=useState({amount:"",channel:"",paymentDate:today,reference:""});
  const [resubmitProof,setResubmitProof]=useState<File|null>(null);
  const [payZoom,setPayZoom]=useState("");
  const [cardZoom,setCardZoom]=useState(-1);
  const [correction,setCorrection]=useState<{path:string;label:string}|null>(null),[reason,setReason]=useState("");
  const [cancellationAction,setCancellationAction]=useState<{path:string;label:string}|null>(null),[cancellationReason,setCancellationReason]=useState('');
  const [deleteConfirm,setDeleteConfirm]=useState(false),[deleteReason,setDeleteReason]=useState('');
  const [roomCorrection,setRoomCorrection]=useState<{room:string;reason:string;version:number}|null>(null);
  const paymentKey=useRef(submissionKey());
  async function load(){const d=await api.orderRecord(id);setError("");setData(d);return d;}
  useEffect(()=>{let active=true;api.orderRecord(id).then(d=>{if(active){setData(d);setPayment(p=>({...p,currency:d.details?.customerCurrency??"CNY",thirdParty:d.details?.customerCurrency!=="CNY"}));}}).catch(e=>{if(active)setError(toErrorMessage(e));});return()=>{active=false;};},[id]);
  async function action(fn:()=>Promise<unknown>,success:string){if(busy)return;setBusy(true);setError("");const who=data?`${data.order.order_ref}${data.order.customer_label?`（${data.order.customer_label}）`:""}`:"订单";
    try{await fn();}catch(e){const text=toErrorMessage(e,"保存失败");setError(text);toast.error(`${who}：${text}`);setBusy(false);return;}
    toast.success(`${who}：${success}`);
    onChanged?.();
    // 保存已成功；刷新失败单独说明，不误报为保存失败。
    try{await load();}catch{setError(REFRESH_AFTER_SAVE_FAILED);toast.error(REFRESH_AFTER_SAVE_FAILED);}finally{setBusy(false);}}
  async function reload(){if(busy)return;setBusy(true);setError("");try{await load();}catch(e){setError(toErrorMessage(e));}finally{setBusy(false);}}
  async function handleDeleteOrder(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const who = data ? `${data.order.order_ref}${data.order.customer_label ? `（${data.order.customer_label}）` : ""}` : "订单";
    try {
      await api.deleteOrderRecord(id, deleteReason);
      toast.success(`${who}：订单已永久删除`);
      onChanged?.();
      onDeleted();
    } catch (err) {
      const text = toErrorMessage(err, "删除失败");
      setError(text);
      toast.error(`${who}：${text}`);
      setBusy(false);
    }
  }
  const [tab,setTab]=useState<"items"|"payment"|"cost">(initialAfterSales?"cost":initialPayment?"payment":"items");
  useEffect(() => {
    if (!perfMode || !cancellationAction) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopPropagation();
      setCancellationAction(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [perfMode, cancellationAction, busy]);
  if(!data)return error?<section className="card overview-error" role="alert"><p>{error}</p><button type="button" className="secondary" disabled={busy} onClick={()=>void reload()}>{busy?"读取中…":"重新读取"}</button></section>:<section className="card"><p role="status">正在读取订单档案…</p></section>;

  const d=data.details,o=data.order;
  const transferCancelled = Boolean(o.cancelled && d && !data.cancellations?.some(entry => !entry.voided_at));
  const depositCredit = (cents(data.depositCredit ?? "") ?? 0n) > 0n;
  const transferBlock = d && <DepositTransfer
    actionTarget={perfMode ? summaryActionTarget : undefined}
    record={data}
    canStart={canFill && !o.cancelled && !data.legacy}
    disabled={busy}
    refresh={() => {
      onChanged?.();
      void reload();
    }}
    openOrder={openRelatedOrder}
    renderOrderForm={transfer => <CreateOrder
      today={today} operator={d.operatorName} customerName={o.customer_label}
      customerPersonaName={d.personaName} customerPersonaCode={d.personaCode}
      customerLayout depositTransfer={transfer} onSaved={transfer.onSaved}
    />}
  />;
  const hasPay=!!data.payments?.some(p=>!p.voided_at),hasCharge=!!data.charges?.some(c=>!c.voided_at),canMarkCancel=!!d&&canCancel&&o.historical_team_access!==false&&!o.cancelled&&!['shipped','refunded'].includes(o.status)&&!hasPay&&!depositCredit&&!hasCharge,canDeleteOrder=canDelete&&!data.depositTransfers?.length&&!data.relatedOrders?.length&&o.historical_team_access!==false&&!['shipped','refunded'].includes(o.status)&&!d?.shippedOn&&!(data.payments?.length)&&!(data.expenses?.length)&&!(data.charges?.length),hasCancelExtra=Boolean((d&&(o.cancelled||data.cancellations?.length||cancellationAction))||deleteConfirm),statusHint=d&&!canMarkCancel&&!o.cancelled?(depositCredit?"已有转入定金，请按转单记录处理":hasCharge?"已有售后追加，不可直接登记跑单":['shipped','refunded'].includes(o.status)?"已发货或退款，不可直接登记跑单":""):"";
  const canChangeRoom=Boolean(canCorrectRoom&&d&&d.dealChannel!=="private"&&o.historical_team_access!==false&&!o.cancelled&&!d.shippedOn&&!["shipped","refunded"].includes(o.status)&&!depositCredit&&!data.payments?.length&&!data.expenses?.length&&!data.charges?.length);
  const detailPhotoCopy = orderDetailPhotoCopy(d?.dealChannel, o.order_ref);
  const cardShots = (data.attachments ?? []).filter(a => (a.kind ?? "card") === "card");
  const itemsCard = <section className="card">
    <div className="commerce-line">
      <h2>{detailPhotoCopy.sectionTitle}</h2>
      {canFill&&!o.cancelled&&!depositCredit&&!data.charges?.length&&!data.payments?.some(p=>!p.voided_at)&&!["shipped","refunded"].includes(o.status)&&<button className="secondary" disabled={busy} onClick={()=>setEditing(!editing)}>{editing?"收起修改":"更正成交"}</button>}
    </div>
    {editing&&<CreateOrder key={d?.version ?? 0} today={today} operator={d?.operatorName ?? ""} initial={data} onSaved={()=>{setEditing(false);void action(async()=>{try{const fresh=await load();setPayment(p=>({...p,currency:fresh.details!.customerCurrency,thirdParty:fresh.details!.customerCurrency!=="CNY"}));}catch{/* 更正已保存；刷新失败由 action 随后的刷新单独提示 */}},"成交已更正，已保留修改记录");}}/>}
    <div className="commerce-list order-items-list">{data.items?.map(i=><article key={i.id} className="commerce-record order-item-card"><div className="order-item-line"><strong>{i.label}{i.sourcing_no_settle&&<span className="order-ph-pill">接待 (PH)</span>}</strong><b>{i.kind==="service"?"服务费":isDemo?"开单价":"料价"} {groupedAmount(i.price_cny)}</b></div><div className="order-item-line order-item-sub"><small>{i.material_ref||"未填料号"} · {itemKindLabels[i.kind]??i.kind} · {isDemo?"代购费":"服务费"} {groupedAmount(i.buying_fee_cny)}</small>{canFill&&!o.cancelled&&i.kind!=="service"&&<button type="button" className="text-action" disabled={busy} onClick={()=>void action(()=>api.orderAction(id,`items/${i.id}/sourcing-status`,{sourcingNoSettle:!i.sourcing_no_settle}),i.sourcing_no_settle?`已取消「${i.label}」接待（PH）标记`:`已将「${i.label}」标为接待（PH）`)}>{i.sourcing_no_settle?"取消接待 (PH)":"标为接待 (PH)"}</button>}</div></article>)}</div>
    <div className="order-cost-bar" aria-label="料子本钱"><span>本价（白条价）{o.material_lot_no&&<small>料号 {o.material_lot_no}</small>}{o.cancelled&&!transferCancelled&&<small>已跑单，不计入本价成本</small>}</span><b>{o.material_cost_cny!=null?groupedAmount(o.material_cost_cny):"未登记"}</b></div>
    <div className="order-photo-divider" />
    <div className="order-photo-grid">
      {cardShots.map((a, idx) => {
        const src = a.url || `/api/order-records/${id}/attachments/${a.id}`;
        return <button key={a.id} type="button" className="cs-card-photo-btn" onClick={() => setCardZoom(idx)} title={a.filename} aria-label={`查看${detailPhotoCopy.photoLabel}：${a.filename}`}><AttachmentThumbnail src={src} alt={`订单留底：${a.filename}`}/></button>;
      })}
      {canFill&&<label className="order-photo-add">＋ 上传原图<input disabled={busy} type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(!file)return;if(file.size>8*1024*1024){setError("每张照片最多8MB");toast.error(`${o.order_ref}：照片未上传，每张照片最多8MB`);return;}void action(()=>api.uploadOrderPhoto(id,file,""),"照片已留存");}}/></label>}
    </div>
    <ProofLightbox open={cardZoom>=0} title={detailPhotoCopy.photoLabel} subtitle={`${o.order_ref} · ${o.customer_label||"客户"}`} shots={cardShots.map(a => { const src = a.url || `/api/order-records/${id}/attachments/${a.id}`; return { src, name: a.filename, href: src }; })} index={cardZoom} onIndex={setCardZoom} onClose={() => setCardZoom(-1)} />
  </section>;
  const itemsBlock = <div hidden={tab!=="items"} className="fill-order-panel">
    {itemsCard}
    {perfMode && customerLeadId && onOpenCustomer && (
      <button type="button" className="secondary cs-od-customer-btn" onClick={() => onOpenCustomer(customerLeadId)}>查看客户档案</button>
    )}
  </div>;
  const remainingDueStr = (() => {
    if (!d) return "0.00";
    if (payment.afterSaleChargeId) {
      const ch = data.charges?.find(c => c.id === payment.afterSaleChargeId);
      if (ch) {
        const linkedPaid = (data.payments ?? [])
          .filter(p => !p.voided_at && p.verify_status !== "rejected" && p.after_sale_charge_id === ch.id)
          .reduce((sum, p) => sum + (cents(p.credit_amount) ?? 0n), 0n);
        const rem = (cents(ch.customer_amount) ?? 0n) - linkedPaid;
        return money(rem > 0n ? rem : 0n);
      }
    }
    return data.balance ?? "0.00";
  })();
  const remainingCents = cents(remainingDueStr) ?? 0n;
  const enteredCreditCents = cents((payment.currency === d?.customerCurrency ? payment.amount : payment.creditAmount).trim()) ?? 0n;
  const overpayCents = remainingCents >= 0n && enteredCreditCents > remainingCents ? enteredCreditCents - remainingCents : 0n;
  const prepayBalanceText = data.customerPrepayBalance ?? "0.00";
  const prepayAvailCents = cents(prepayBalanceText) ?? 0n;
  const orderBalanceCents = cents(data.balance ?? "0.00") ?? 0n;
  const canUsePrepay = Boolean(canFill && d && !o.cancelled && o.status !== "refunded" && prepayAvailCents > 0n && orderBalanceCents > 0n);

  const paymentBlock = <div hidden={tab!=="payment"} className="fill-order-panel">
    <section className="card"><h2>客户付款记录</h2>{depositCredit&&d&&<div className="commerce-record pay-num"><strong>定金转入抵扣 {groupedAmount(data.depositCredit, d.customerCurrency)}</strong></div>}{!depositCredit&&!data.payments?.length&&<p className="notice">尚未登记收款。</p>}{data.payments?.map(p=>{const charge=p.after_sale_charge_id?(data.charges?.find(c=>c.id===p.after_sale_charge_id)?.label??"历史售后"):"";const hideConvert=p.currency==="CNY"&&d?.customerCurrency==="CNY"&&Number(p.credit_amount)===Number(p.amount)&&(p.received_cny==null||Number(p.received_cny)===Number(p.amount));const proofSrc=p.proof_id?`/api/order-records/${id}/attachments/${p.proof_id}`:"";return <article key={p.id} className={`commerce-record order-pay-card ${p.voided_at?"commerce-void":""}`}><div className="order-pay-top"><div className="order-pay-main"><strong className="pay-num">{groupedAmount(p.amount, p.currency)}</strong><span className="order-pill">{purposeLabels[p.purpose]||p.purpose}</span><span className="order-pill is-muted">{charge?`售后：${charge}`:"原开单款"}</span>{p.is_prepay_deduction?<span className="order-pill cs-pill-prepay">预存内部抵扣 · 免二次核流水</span>:<> {!p.voided_at&&p.verify_status==="pending"&&<span className="order-pill is-muted">待财务核账</span>}{!p.voided_at&&(p.verify_status==="confirmed"||!p.verify_status)&&<span className="order-pill">已到账</span>}{!p.voided_at&&p.verify_status==="rejected"&&<span className="order-pill pay-pill-reject">核账退回</span>}</>}{Number(p.prepay_overpay_cny??0)>0&&<span className="order-pill cs-pill-overpay pay-num">含转预存 ¥{p.prepay_overpay_cny}</span>}</div>{canFill&&!transferCancelled&&!p.voided_at&&<button className="secondary order-pay-fix" disabled={busy} onClick={()=>{setCorrection({path:`payments/${p.id}/void`,label:"作废收款"});setReason("");}}>{p.verify_status==="rejected"?"作废":"纠错"}</button>}</div><small className="order-pay-meta pay-num">{p.payment_date} · {p.channel} · {p.is_prepay_deduction?"客户预存余额抵扣":p.third_party?"第三方代收":"直接到账"}</small>{!hideConvert&&d&&<small className="order-pay-meta pay-num">抵扣 {groupedAmount(p.credit_amount, d.customerCurrency)}{p.received_cny!=null?` · 折合 ${groupedAmount(p.received_cny)}`:""}</small>}{p.third_party&&<small className="order-pay-meta pay-num">已结算原币 {p.settled_amount} {p.currency}</small>}{p.reference&&<small className="order-pay-meta">流水：{p.reference}</small>}{proofSrc&&<div className="pay-proof-row"><button type="button" className="ship-proof-mini" onClick={()=>setPayZoom(proofSrc)} aria-label="查看付款凭证"><AttachmentThumbnail src={proofSrc} alt=""/></button><button type="button" className="text-action" onClick={()=>setPayZoom(proofSrc)}>查看付款凭证</button></div>}{p.verify_status==="rejected"&&!p.voided_at&&<div className="pay-reject-box"><small className="pay-reject">退回原因：{p.verify_reason || "请核对付款金额与凭证"}</small>{canFill&&<button type="button" className="text-action cs-resubmit-btn" onClick={()=>{setResubmitId(p.id);setResubmitForm({amount:p.amount,channel:p.channel,paymentDate:p.payment_date,reference:p.reference||""});setResubmitProof(null);}}>修改并重提</button>}</div>}{p.voided_at&&<small className="order-pay-meta">已作废：{p.void_reason}</small>}</article>;})}{resubmitId&&<form className="card pay-resubmit-form" onSubmit={e=>{e.preventDefault();const target=data.payments?.find(x=>x.id===resubmitId);void action(async()=>{const trimmedChannel=resubmitForm.channel.trim();if(!trimmedChannel)throw new Error("请选择或填写付款方式 / 账户");let proofAttachmentId="";if(resubmitProof){const uploaded=await api.uploadOrderPhoto(id,resubmitProof,"","payment_proof");proofAttachmentId=uploaded.id;}else if(!target?.proof_id){throw new Error("请先上传客户付款凭证截图");}await api.orderAction(id,`payments/${resubmitId}/resubmit`,{...resubmitForm,channel:trimmedChannel,...(proofAttachmentId?{proofAttachmentId}:{})});setResubmitId("");setResubmitProof(null);},"已重新提交，等待财务核账");}}><h3>修改并重新提交核账</h3><div className="grid two"><Field label="付款日期"><input required className="pay-num" type="date" min={o.business_date} max={today} value={resubmitForm.paymentDate} onChange={e=>setResubmitForm({...resubmitForm,paymentDate:e.target.value})}/></Field><Field label="收款金额"><input required className="pay-num" inputMode="decimal" value={resubmitForm.amount} onChange={e=>setResubmitForm({...resubmitForm,amount:e.target.value})}/></Field><PaymentChannelField label="付款方式 / 账户" value={resubmitForm.channel} disabled={busy} onChange={channel=>setResubmitForm({...resubmitForm,channel})}/><Field label="收款流水号（可选）"><input maxLength={128} value={resubmitForm.reference} onChange={e=>setResubmitForm({...resubmitForm,reference:e.target.value})}/></Field></div><PaymentProofField file={resubmitProof} remoteUrl={data.payments?.find(x=>x.id===resubmitId)?.proof_id?`/api/order-records/${id}/attachments/${data.payments?.find(x=>x.id===resubmitId)?.proof_id}`:""} disabled={busy} onChange={setResubmitProof}/><div className="actions"><button disabled={busy}>{busy?"提交中…":"重新提交核账"}</button><button type="button" className="secondary" onClick={()=>{setResubmitId("");setResubmitProof(null);}}>取消</button></div></form>}{canFill&&!o.cancelled&&d&&<details className="order-pay-entry" open={initialPayment||perfMode||undefined}><summary>＋ 更新客户付款进度</summary><div className="cs-pay-balance-bar"><span>剩余尾款 <strong className="pay-num">{groupedAmount(data.balance, d.customerCurrency)}</strong></span>{canUsePrepay&&<button type="button" className="secondary cs-prepay-deduct-btn pay-num" disabled={busy} onClick={()=>void action(async()=>{await api.prepayDeduct(id,{paymentDate:today,afterSaleChargeId:payment.afterSaleChargeId||undefined,requestKey:newRequestKey()});},`已用客户预存余额抵扣本单尾款（可用 ¥${prepayBalanceText}）`)}>使用客户预存余额抵扣（可用 ¥{prepayBalanceText}）</button>}</div><form onSubmit={e=>{e.preventDefault();const trimmedChannel=payment.channel.trim();if(!trimmedChannel){setError("请选择或填写付款方式 / 账户");toast.error("请选择或填写付款方式 / 账户");return;}if(!payProof){setError("请先上传客户付款凭证截图");toast.error("请先上传客户付款凭证截图");return;}const overpayToPrepay=overpayCents>0n;const body={...payment,channel:trimmedChannel,thirdParty:payment.currency!=="CNY"||payment.thirdParty,allowOverpay:payment.allowOverpay||overpayToPrepay,overpayToPrepay};void action(async()=>{const uploaded=await api.uploadOrderPhoto(id,payProof,"","payment_proof");const saved=await api.orderAction(id,"payments",{...body,proofAttachmentId:uploaded.id,requestKey:paymentKey.current(body)});paymentKey.current=submissionKey();setPayProof(null);setPayment(p=>({...p,amount:"",creditAmount:"",receivedCny:"",channel:DEFAULT_PAYMENT_CHANNEL,allowOverpay:false,reference:"",note:""}));return saved;},overpayToPrepay?`客户收款 ${body.amount} ${body.currency} 已登记，多付部分已立即转入客户预存余额`:`客户收款 ${body.amount} ${body.currency} 已登记，待财务核账`);}}><div className="grid two"><Field label="本笔收款归属"><select className="order-charge-select" value={payment.afterSaleChargeId} onChange={e=>setPayment({...payment,afterSaleChargeId:e.target.value})}><option value="">原开单款／历史未分类</option>{data.charges?.filter(c=>!c.voided_at).map(c=><option key={c.id} value={c.id}>{d.customerCurrency==="CNY"?`售后：${c.label}（¥${Number(c.customer_amount).toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2})}）`:`售后：${c.label}（${c.customer_amount} ${d.customerCurrency}）`}</option>)}</select></Field><Field label="实际付款日期"><input required className="pay-num" type="date" min={o.business_date} max={today} value={payment.paymentDate} onChange={e=>setPayment({...payment,paymentDate:e.target.value})}/></Field><Field label="付款性质"><select value={payment.purpose} onChange={e=>setPayment({...payment,purpose:e.target.value})}>{Object.entries(purposeLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></Field><Field label="付款币种"><CurrencySelect value={payment.currency} onChange={v=>setPayment({...payment,currency:v,thirdParty:v!=="CNY"})}/></Field><Field label={`本次收到 · ${currencies[payment.currency]}`}><input required className="pay-num" inputMode="decimal" value={payment.amount} onChange={e=>setPayment({...payment,amount:e.target.value})}/></Field>{payment.currency!==d.customerCurrency&&<Field label={`双方认可抵扣应收 · ${currencies[d.customerCurrency]}`}><input required className="pay-num" inputMode="decimal" value={payment.creditAmount} onChange={e=>setPayment({...payment,creditAmount:e.target.value})}/></Field>}<Field label="折合实收人民币（¥，可选）"><input className="pay-num" inputMode="decimal" placeholder="外币收款可填实际折合人民币" value={payment.receivedCny} onChange={e=>setPayment({...payment,receivedCny:e.target.value})}/></Field><PaymentChannelField label="付款方式 / 账户" value={payment.channel} disabled={busy} onChange={channel=>setPayment({...payment,channel})}/><Field label="收款流水号（建议填写，防重复）"><input maxLength={128} value={payment.reference} onChange={e=>setPayment({...payment,reference:e.target.value})}/></Field>{payment.currency==="CNY"&&<Field label="资金去向"><select value={payment.thirdParty?"third":"direct"} onChange={e=>setPayment({...payment,thirdParty:e.target.value==="third"})}><option value="direct">直接到账公司人民币账户</option><option value="third">由第三方代收，尚待结算</option></select></Field>}<Field label="备注"><input maxLength={500} value={payment.note} onChange={e=>setPayment({...payment,note:e.target.value})}/></Field></div>{overpayCents>0n&&<div className="cs-overpay-banner" role="status">检测到多付 <strong className="pay-num">{groupedAmount(money(overpayCents), d.customerCurrency)}</strong>：提交后将结清本单尾款并立即转入客户预存余额（完整实收金额与凭证照常提交财务核流水）。</div>}<PaymentProofField file={payProof} disabled={busy} onChange={setPayProof}/><label className="commerce-check"><input type="checkbox" checked={payment.allowOverpay||overpayCents>0n} disabled={overpayCents>0n} onChange={e=>setPayment({...payment,allowOverpay:e.target.checked})}/> 允许超额收款（多付自动转客户预存余额）</label><button disabled={busy}>{busy?"保存中…":overpayCents>0n?"提交并将多付转入预存":"保存付款进度"}</button></form></details>}<ProofLightbox open={Boolean(payZoom)} title="客户付款凭证" subtitle={`${o.order_ref} · ${o.customer_label||"客户"}`} shots={payZoom ? [{ src: payZoom, name: "客户付款凭证", href: payZoom }] : []} index={0} onClose={() => setPayZoom("")} /></section>
  </div>;

  if (perfMode) {
    const balanceNum = Number(data.balance ?? 0);
    return (
      <div className="commerce-workspace fill-order-detail cs-perf-order-detail">
        <header className="cs-od-topbar">
          <button type="button" className="secondary cs-od-back" onClick={onBack}>
            <span aria-hidden="true">‹</span>
            <span>{backLabel.replace(/^←\s*/, "")}</span>
          </button>
          <h2 className="cs-od-pc-title">{data.legacy || !d ? "历史订单" : "订单详情"}</h2>
          <div className="cs-od-topbar-actions">
            <button type="button" className="secondary cs-od-refresh" disabled={busy} onClick={() => void reload()}>↻ 刷新</button>
            <button type="button" className="secondary cs-od-close-pc" onClick={onBack}>{backLabel}</button>
          </div>
        </header>
        <div className="cs-od-heading">
          <h2>{data.legacy || !d ? "历史订单" : "订单详情"}</h2>
          <p className="cs-od-sub">{o.customer_label || "历史订单"} · {o.order_ref}{o.performance_team_name ? ` · ${formatTeamDisplayName(o.performance_team_name, o.performance_team_is_active)}` : ""}</p>
        </div>
        {error && <p role="alert" className="error">{error}</p>}
        {data.legacy || !d ? (
          <div className="cs-od-legacy-wrap">
            <section className="card cs-od-legacy-card">
              <div className="cs-od-legacy-top">
                <span className="cs-od-readonly-pill">只读</span>
                {o.cancelled && <span className="order-tag tone-void">已跑单</span>}
              </div>
              <div className="cs-od-legacy-amount">
                <small>订单合计</small>
                <strong>{yuan(o.amount)}</strong>
              </div>
              <p className="cs-od-legacy-meta">{o.business_date} · {o.wechat_id || o.display_name}</p>
              <p className="cs-od-legacy-note">历史单仅保留订单摘要。</p>
              <p className="hint">商品成本 ¥{o.custom_product_cost} · 工费 ¥{o.labor_cost} · 运费 ¥{o.shipping_cost}</p>
            </section>
            {customerLeadId && onOpenCustomer && (
              <button type="button" className="secondary cs-od-customer-btn" onClick={() => onOpenCustomer(customerLeadId)}>查看客户档案</button>
            )}
            <button type="button" className="secondary cs-od-back-full" onClick={onBack}>返回个人业绩</button>
          </div>
        ) : (
          <>
            <section className="card cs-od-summary-card">
              <div className="cs-od-summary-top">
                <div className="cs-od-summary-statuses"><OrderStatusTags facts={orderRecordFacts(data)} /></div>
                <div className="cs-od-summary-actions" ref={setSummaryActionTarget}>
                  {canChangeRoom && (
                    <button type="button" className="secondary cs-od-action-sm" disabled={busy} onClick={() => { setDeleteConfirm(false); setCancellationAction(null); setRoomCorrection({ room: "", reason: "", version: d.version }); }}>更正直播间</button>
                  )}
                  {canMarkCancel && (
                    <button type="button" className="secondary cs-od-action-danger" disabled={busy} onClick={() => { setRoomCorrection(null); setDeleteConfirm(false); setCancellationReason(""); setCancellationAction({ path: "cancellations", label: "登记跑单" }); }}>登记跑单</button>
                  )}
                </div>
              </div>
              <div className="cs-od-funds">
                <div>
                  <small>订单合计</small>
                  <strong>{groupedAmount(d.customerDue, d.customerCurrency)}</strong>
                </div>
                <div>
                  <small>{depositCredit ? "已付及抵扣" : "客户已付"}</small>
                  <strong>{groupedAmount(data.paid, d.customerCurrency)}</strong>
                </div>
                <div className={balanceNum > 0 && !o.cancelled ? "is-amber" : undefined}>
                  <small>{Number(data.paid ?? 0) > 0 ? "待补尾款" : "待付款"}</small>
                  <strong>{groupedAmount(o.cancelled ? "0.00" : data.balance, d.customerCurrency)}</strong>
                </div>
              </div>
              {statusHint && <small className="order-status-hint">{statusHint}</small>}
              {o.cancelled && !transferCancelled && <p className="notice">此单已从 {o.business_date} 的营业额中冲抵，不再按未付尾款催收。</p>}
              {transferBlock}
              {data.cancellations?.map(c => (
                <article key={c.id} className="commerce-record cs-od-cancel-log">
                  <span>
                    <strong>{c.voided_at ? "跑单已撤销" : "跑单冲抵"} · ¥ {c.base_amount_cny}</strong>
                    <small>原因：{c.reason}</small>
                  </span>
                  {canCancel && o.historical_team_access !== false && !c.voided_at && (
                    <button type="button" className="secondary" disabled={busy} onClick={() => { setRoomCorrection(null); setCancellationReason(""); setCancellationAction({ path: `cancellations/${c.id}/void`, label: "撤销跑单" }); }}>撤销跑单</button>
                  )}
                </article>
              ))}
              {roomCorrection && canChangeRoom && (
                <form className="order-hero-cancel-area" onSubmit={e => { e.preventDefault(); void action(async () => { await api.orderAction(id, "live-room", { liveRoomCode: roomCorrection.room, reason: roomCorrection.reason, version: roomCorrection.version }); setRoomCorrection(null); onRoomCorrected?.(); }, "直播间已更正"); }}>
                  <h3>更正直播间</h3>
                  <div className="grid two">
                    <Field label="更正为"><select required value={roomCorrection.room} onChange={e => setRoomCorrection({ ...roomCorrection, room: e.target.value })}><option value="">请选择直播间</option>{STANDARD_LIVE_ROOMS.filter(r => r.value !== d.liveRoomCode || r.host !== d.hostName).map(r => <option key={r.value} value={r.value}>{r.label}</option>)}</select></Field>
                    <Field label="更正原因"><input required maxLength={500} value={roomCorrection.reason} onChange={e => setRoomCorrection({ ...roomCorrection, reason: e.target.value })} /></Field>
                  </div>
                  <div className="actions"><button disabled={busy || !roomCorrection.reason.trim() || !roomCorrection.room}>保存更正</button><button type="button" className="secondary" disabled={busy} onClick={() => setRoomCorrection(null)}>取消</button></div>
                </form>
              )}
            </section>
            <nav className="order-detail-tabs cs-od-tabs" aria-label="订单详情页签">
              {([["items", "明细与原图"], ["payment", "收款与尾款"], ["cost", "售后与费用"]] as const).map(([key, label]) => (
                <button type="button" className="secondary" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
              ))}
            </nav>
            {itemsBlock}
            {paymentBlock}
            <div hidden={tab !== "cost"} className="fill-order-panel">
              <OrderAfterSales data={data} today={today} canFill={canFill && !o.cancelled} busy={busy} action={action} />
            </div>
            {correction && <section className="card commerce-correction"><h2>{correction.label}</h2><p>用于纠正登记错误，会保留原记录与原因。</p><form onSubmit={e => { e.preventDefault(); void action(async () => { await api.orderAction(id, correction.path, { reason }); setCorrection(null); }, `${correction.label}已保存，原记录保留`); }}><Field label="纠错原因"><input required maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></Field><div className="commerce-line"><button disabled={busy}>{busy ? "保存中…" : "确认作废"}</button><button type="button" className="secondary" onClick={() => setCorrection(null)}>取消</button></div></form></section>}
            {cancellationAction && (
              <div className="cs-cancel-sheet-backdrop" role="dialog" aria-modal="true" aria-label={cancellationAction.label} onClick={e => { if (e.target === e.currentTarget && !busy) setCancellationAction(null); }}>
                <form className="cs-cancel-sheet cs-cancel-order-form" onSubmit={e => { e.preventDefault(); void action(async () => { await api.orderAction(id, cancellationAction.path, { version: d.version, reason: cancellationReason }); setCancellationAction(null); }, `${cancellationAction.label}已保存，原开单日营业额已重新计算`); }}>
                  <span className="cs-date-sheet-handle" aria-hidden="true" />
                  <h3>确认{cancellationAction.label}？</h3>
                  <p className="cs-cancel-sub">{o.customer_label || "客户"} · {o.order_ref}</p>
                  <Field label="登记原因"><input required maxLength={500} placeholder="请输入跑单原因" value={cancellationReason} onChange={e => setCancellationReason(e.target.value)} /></Field>
                  <div className="cs-cancel-actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => setCancellationAction(null)}>取消</button>
                    <button type="submit" className="cs-cancel-confirm-btn" disabled={busy || !cancellationReason.trim()}>{busy ? "提交中…" : `确认${cancellationAction.label}`}</button>
                  </div>
                </form>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
  return <div className="commerce-workspace fill-order-detail"><div className="commerce-line order-detail-topbar"><button type="button" className="secondary" onClick={onBack}>← {backLabel}</button><p className="fill-status">{o.cancelled?(transferCancelled?"已取消":"已跑单"):labelOrderStatus(o.status)}{d?.dealChannel==="private"?" · 客服私推":""}{d?.projectLine?` · ${d.projectLine}`:""}{o.performance_team_name?` · 业绩归属 ${formatTeamDisplayName(o.performance_team_name, o.performance_team_is_active)}`:""}</p><button type="button" className="secondary" disabled={busy} onClick={()=>void reload()}>刷新</button></div><header className="card order-hero-card"><div className="order-hero-top"><p className="order-hero-ref">{o.order_ref} · {o.business_date}</p>{d&&<span className={`order-hero-status ${o.cancelled?"is-cancelled":""}`}><span className={`order-status-dot ${o.cancelled?"is-cancelled":""}`} aria-hidden="true"/>开单状态 · {o.cancelled?"已跑单":"正常"}</span>}</div><div className="order-hero-split"><div className="order-hero-main"><h1>{o.customer_label||"历史订单"}</h1><strong className="order-hero-amount">{yuan(o.amount)}<small>订单合计（含追加）</small></strong></div><div className="order-hero-tags">{d?<><span className="order-meta-chip">人设：{d.personaName||"待补"}</span><span className="order-meta-chip">{d.dealChannel==="private"?"客服私推":`${d.liveRoomCode||"直播间待补"}${d.hostName?`（${d.hostName}）`:""}`}</span><span className="order-meta-chip">客服：{d.operatorName||"待补"}</span></>:<span className="order-meta-chip">经办：{o.wechat_id||o.display_name}</span>}</div></div><div className="order-hero-actions">{canChangeRoom&&d&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setDeleteConfirm(false);setCancellationAction(null);setRoomCorrection({room:"",reason:"",version:d.version});}}>更正直播间</button>}{canMarkCancel?<button type="button" className="secondary order-hero-cancel-btn" disabled={busy} onClick={()=>{setRoomCorrection(null);setDeleteConfirm(false);setCancellationReason('');setCancellationAction({path:'cancellations',label:'登记跑单'});}}>登记跑单</button>:statusHint?<small className="order-status-hint">{statusHint}</small>:null}{canDeleteOrder&&<button type="button" className="secondary order-hero-cancel-btn order-hero-delete-btn" disabled={busy} onClick={()=>{setRoomCorrection(null);setCancellationAction(null);setDeleteReason('');setDeleteConfirm(true);}}>删除订单</button>}</div>{roomCorrection&&canChangeRoom&&d&&<form className="order-hero-cancel-area" onSubmit={e=>{
      e.preventDefault();
      void action(async()=>{
        await api.orderAction(id,"live-room",{liveRoomCode:roomCorrection.room,reason:roomCorrection.reason,version:roomCorrection.version});
        setRoomCorrection(null);
        onRoomCorrected?.();
      }, "直播间已更正");
    }}>
      <h3>更正直播间</h3>
      <p className="notice">当前归属 {d.liveRoomCode||"未填写"}{d.hostName?"（"+d.hostName+"）":""}。主播随直播间更新。</p>
      <div className="grid two">
        <Field label="更正为"><select required value={roomCorrection.room} onChange={e=>setRoomCorrection({...roomCorrection,room:e.target.value})}>
          <option value="">请选择直播间</option>
          {STANDARD_LIVE_ROOMS.filter(r=>r.value!==d.liveRoomCode||r.host!==d.hostName).map(r=><option key={r.value} value={r.value}>{r.label}</option>)}
        </select></Field>
        <Field label="更正原因"><input required maxLength={500} value={roomCorrection.reason} onChange={e=>setRoomCorrection({...roomCorrection,reason:e.target.value})}/></Field>
      </div>
      <div className="actions"><button disabled={busy||!roomCorrection.reason.trim()||!roomCorrection.room}>保存更正</button><button type="button" className="secondary" disabled={busy} onClick={()=>setRoomCorrection(null)}>取消</button></div>
    </form>}{hasCancelExtra&&<div className="order-hero-cancel-area">{d&&o.cancelled&&!transferCancelled&&<p className="notice">此单已从 {o.business_date} 的营业额中冲抵，原开单卡及成本保留；不生成退款流水，不再按未付尾款催收。</p>}{d&&data.cancellations?.map(c=><article key={c.id} className="commerce-record"><span><strong>{c.voided_at?'跑单已撤销':'跑单冲抵'} · ¥ {c.base_amount_cny}</strong><small>原开单日 {c.booked_on} · 登记人 {c.created_by_name||'历史账号'} · {new Date(c.created_at).toLocaleString('zh-CN')}</small><small>原因：{c.reason}</small>{c.voided_at&&<small>撤销人 {c.voided_by_name||'历史账号'} · 原因：{c.void_reason}</small>}</span>{canCancel&&o.historical_team_access!==false&&!c.voided_at&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setRoomCorrection(null);setDeleteConfirm(false);setCancellationReason('');setCancellationAction({path:`cancellations/${c.id}/void`,label:'撤销跑单'});}}>撤销跑单</button>}</article>)}{d&&cancellationAction&&<form onSubmit={e=>{e.preventDefault();void action(async()=>{await api.orderAction(id,cancellationAction.path,{version:d.version,reason:cancellationReason});setCancellationAction(null);},`${cancellationAction.label}已保存，原开单日营业额已重新计算`);}}><h3>{cancellationAction.label}</h3><p className="notice">{o.cancelled?'撤销后恢复原开单日营业额。':'料价和代购费将回冲原开单日；已发生的业务费用保留，不生成退款。'}</p><Field label="原因"><textarea required maxLength={500} value={cancellationReason} onChange={e=>setCancellationReason(e.target.value)}/></Field><div className="actions"><button disabled={busy}>{busy?'保存中…':`确认${cancellationAction.label}`}</button><button type="button" className="secondary" disabled={busy} onClick={()=>setCancellationAction(null)}>取消</button></div></form>}{deleteConfirm&&<form onSubmit={e=>{void handleDeleteOrder(e);}}><h3>删除订单</h3><p className="notice">删除后将永久移除该订单及其明细、留底照片和跑单记录（不可恢复），仅用于清理测试单或误录单，操作会记入审计日志。</p><Field label="删除原因"><textarea required maxLength={500} placeholder="例如：客服测试账号录入的测试单" value={deleteReason} onChange={e=>setDeleteReason(e.target.value)}/></Field><div className="actions"><button className="danger" disabled={busy}>{busy?'删除中…':'确认永久删除'}</button><button type="button" className="secondary" disabled={busy} onClick={()=>setDeleteConfirm(false)}>取消</button></div></form>}</div>}</header>
    {error&&<p role="alert" className="error">{error}</p>}

    {data.legacy||!d?<section className="card"><h2>历史简版订单</h2><p>未登记客户约定币种和逐笔付款，收款状态未知。旧金额与成本保留，不自动补造已收款记录。</p><p>商品成本 ¥{o.custom_product_cost} · 工费 ¥{o.labor_cost} · 运费 ¥{o.shipping_cost}</p></section>:<>
    <section className="card order-fund-card"><div className="order-fund-row"><div><small>订单合计</small><strong>{groupedAmount(d.customerDue, d.customerCurrency)}</strong></div><div><small>{depositCredit ? "已付及抵扣" : "客户已付"}</small><strong>{groupedAmount(data.paid, d.customerCurrency)}</strong></div><div><small>客户尾款</small><strong>{groupedAmount(o.cancelled ? "0.00" : data.balance, d.customerCurrency)}</strong></div></div></section>
    {transferBlock}
    <nav className="order-detail-tabs fill-pills" aria-label="订单详情">
      {([["items","明细与原图"],["payment","收款与尾款登记"],["cost","售后费用与成本"]] as const).map(([key,label])=><button type="button" className="secondary" key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}
    </nav>
    <div hidden={tab!=="items"} className="fill-order-panel">{itemsCard}</div>
    {paymentBlock}
    <div hidden={tab!=="cost"} className="fill-order-panel">
    <OrderAfterSales data={data} today={today} canFill={canFill&&!o.cancelled} busy={busy} action={action} />
    </div>
    {correction&&<section className="card commerce-correction"><h2>{correction.label}</h2><p>用于纠正登记错误，会保留原记录与原因。实际退款请另行核对，不用作废记录代替资金退款。</p><form onSubmit={e=>{e.preventDefault();void action(async()=>{await api.orderAction(id,correction.path,{reason});setCorrection(null);},`${correction.label}已保存，原记录保留`);}}><Field label="纠错原因"><input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></Field><div className="commerce-line"><button disabled={busy}>{busy?"保存中…":"确认作废"}</button><button type="button" className="secondary" onClick={()=>setCorrection(null)}>取消</button></div></form></section>}

    </>}
  </div>;
}
