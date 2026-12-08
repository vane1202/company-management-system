import { useId, useRef, useState } from "react";
import { newRequestKey } from "../commerceUi";
import { yuan } from "../dashboardDisplay";
import { toErrorMessage } from "../errors";
import { CreateOrder, Field } from "../OrderWorkspace";
import { ProofLightbox } from "../ProofLightbox";
import {
  centsToYuan, demoDepositSource, demoDepositTargetBalance, orderFunds,
  yuanToCents, type CrmAction, type CrmActor, type CrmOrder, type CrmOrderDraft, type CrmState,
} from "./customerCrm";
import "./demo-deposit-transfer.css";

const NEW_ORDER = "__new__";
const showMoney = (minor: number, currency: string) => {
  const amount = yuan(centsToYuan(minor));
  return currency === "CNY" ? amount : amount.replace(/^¥/, "") + " " + currency;
};

export function DemoDepositHistory({ state, order, actor, dispatch, onMessage, onOpenOrder }: {
  state: CrmState;
  order: CrmOrder;
  actor?: CrmActor;
  dispatch?: (action: CrmAction) => void;
  onMessage?: (text: string) => void;
  onOpenOrder?: (id: string) => void;
}) {
  const [proof, setProof] = useState("");
  const [revokeId, setRevokeId] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const records = (state.depositTransfers ?? []).filter(row => row.sourceId === order.id || row.targetId === order.id);
  const related = state.orders.filter(row => row.id === order.addOnToOrderId || row.addOnToOrderId === order.id);
  if (!records.length && !related.length) return null;

  return <section className="demo-deposit-history" aria-label="定金转单及关联订单">
    {records.map(transfer => {
      const source = state.orders.find(row => row.id === transfer.sourceId);
      const outgoing = order.id === transfer.sourceId;
      const counterpart = outgoing ? transfer.targetId : transfer.sourceId;
      const label = outgoing ? "已取消 · 定金转至 " : "定金转入 · 来源 ";
      const receiptProofs = (source?.receipts ?? []).filter(receipt => transfer.receiptIds.includes(receipt.id));
      return <div className="demo-deposit-event" key={transfer.id}>
        <strong>{transfer.revokedOn ? "已撤销转单 · " : label}</strong>
        {onOpenOrder ? <button className="text-action" type="button" onClick={() => onOpenOrder(counterpart)}>{counterpart} ›</button> : <strong>{counterpart}</strong>}
        <p>{showMoney(transfer.amountMinor, transfer.currency)} · {new Date(transfer.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Taipei", hour12: false })} · {transfer.createdBy}</p>
        <p>转单原因：{transfer.reason}</p>
        {transfer.revokedOn && <p>撤销：{transfer.revokedOn} · {transfer.revokedBy} · {transfer.revokeReason}</p>}
        {receiptProofs.map(receipt => <div key={receipt.id}>
          {receipt.date} · {showMoney(receipt.amountMinor, transfer.currency)} · 已核账
          {receipt.proofUrl ? <button className="text-action" type="button" onClick={() => setProof(receipt.proofUrl!)}>查看原收款凭证</button> : " · 无历史凭证"}
        </div>)}
        {!transfer.revokedOn && actor?.role === "cs_supervisor" && dispatch && <button type="button" className="secondary" onClick={() => {
          setRevokeId(transfer.id);
          setReason("");
          setConfirm(false);
          setError("");
        }}>撤销转单</button>}
        {revokeId === transfer.id && actor && dispatch && <form onSubmit={event => {
          event.preventDefault();
          if (!confirm) {
            setConfirm(true);
            return;
          }
          try {
            dispatch({ type: "revokeDepositTransfer", actor, transferId: transfer.id, reason });
            setRevokeId("");
            setError("");
            onMessage?.("已撤销转单，原单已恢复，目标单已冲回抵扣。");
          } catch (cause) {
            setError(toErrorMessage(cause));
          }
        }}>
          <Field label="撤销原因"><textarea required maxLength={500} value={reason} readOnly={confirm} onChange={event => setReason(event.target.value)} /></Field>
          {confirm && <p>确认恢复原单 {transfer.sourceId}，并从 {transfer.targetId} 冲回 {showMoney(transfer.amountMinor, transfer.currency)} 抵扣？</p>}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions"><button type="submit">{confirm ? "确认撤销转单" : "继续"}</button><button type="button" className="secondary" onClick={() => setRevokeId("")}>取消</button></div>
        </form>}
      </div>;
    })}
    {related.map(linked => {
      const current = orderFunds(order, state.orderCharges);
      const other = orderFunds(linked, state.orderCharges);
      const label = linked.id === order.addOnToOrderId ? "关联原订单" : "关联加购单";
      return <div className="demo-deposit-event" key={linked.id}>
        <strong>{label}</strong>
        {onOpenOrder ? <button className="text-action" type="button" onClick={() => onOpenOrder(linked.id)}>{linked.id} ›</button> : <strong> · {linked.id}</strong>}
        {!order.cancelled && !linked.cancelled && !order.refunded && !linked.refunded && (current.currency === other.currency
          ? <p>合并应收 {showMoney(current.due + other.due, current.currency)} · 累计已付及抵扣 {showMoney(current.allocated + other.allocated, current.currency)} · 待付 {showMoney(current.balance + other.balance, current.currency)}</p>
          : [[order, current], [linked, other]].map(pair => {
            const [entry, funds] = pair as [CrmOrder, ReturnType<typeof orderFunds>];
            return <p key={entry.id}>{entry.id} · 应收 {showMoney(funds.due, funds.currency)} · 已付及抵扣 {showMoney(funds.allocated, funds.currency)} · 待付 {showMoney(funds.balance, funds.currency)}</p>;
          }))}
      </div>;
    })}
    <ProofLightbox open={Boolean(proof)} title="原收款凭证" shots={proof ? [{ src: proof }] : []} index={0} onClose={() => setProof("")} />
  </section>;
}

export default function DemoDepositTransfer({ state, source, actor, dispatch, today, customerName, room, onSaved }: {
  state: CrmState;
  source: CrmOrder;
  actor: CrmActor;
  dispatch: (action: CrmAction) => void;
  today: string;
  customerName: string;
  room?: { name: string; host: string };
  onSaved: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestKey = useRef("");
  const title = useId();
  const [targetId, setTargetId] = useState("");
  const [businessOrderId, setBusinessOrderId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [proof, setProof] = useState("");
  const [preview, setPreview] = useState<{ balance: number; draft?: CrmOrderDraft } | null>(null);
  const orders = state.orders.filter(row => row.customerId === source.customerId && row.employeeId === actor.employeeId && row.id !== source.id && !row.cancelled && !row.refunded);
  const currentTarget = orders.find(row => row.id === targetId);
  let sourceError = "";
  let deposit: ReturnType<typeof demoDepositSource> | undefined;
  try { deposit = demoDepositSource(source); } catch (cause) { sourceError = toErrorMessage(cause); }
  const currency = source.customerCurrency ?? "CNY";

  function review(draft?: CrmOrderDraft) {
    if (!deposit) throw Error(sourceError);
    if (!reason.trim()) throw Error("请填写转单原因");
    if (draft && draft.businessDate !== today) throw Error("转单新建订单的开单日期须为今天");
    const draftCurrency = draft?.customerCurrency ?? "CNY";
    const draftDue = draft && draftCurrency !== "CNY" ? yuanToCents(draft.customerDue ?? "") : undefined;
    if (draftDue === null || draftDue === 0) throw Error("请填写与客户约定的外币总应收");
    const target = draft ? {
      ...source,
      id: NEW_ORDER,
      businessDate: today,
      channel: draft.channel,
      materialCents: yuanToCents(draft.materialCny) ?? 0,
      feeCents: yuanToCents(draft.feeCny) ?? 0,
      customerCurrency: draftCurrency,
      customerDueMinor: draftDue,
      receipts: [],
      depositTransferInMinor: undefined,
      replacesId: undefined,
    } : currentTarget;
    if (!target) throw Error("请选择目标订单");
    const balance = demoDepositTargetBalance(source, target, deposit.amountMinor);
    setPreview({ balance, draft });
    setError("");
  }

  function save() {
    if (!preview) return;
    try {
      dispatch({
        type: "transferOrder", actor, orderId: source.id, requestKey: requestKey.current, reason, businessOrderId,
        target: preview.draft ? { draft: preview.draft } : { orderId: targetId },
      });
      dialog.current?.close();
      onSaved();
    } catch (cause) {
      setError(toErrorMessage(cause));
    }
  }

  return <>
    <button type="button" className="secondary cs-od-action-sm" ref={trigger} onClick={() => {
      requestKey.current = newRequestKey();
      setTargetId("");
      setBusinessOrderId("");
      setReason("");
      setError("");
      setPreview(null);
      dialog.current?.showModal();
    }}>定金转单</button>
    <dialog ref={dialog} className="fill-drawer fill-order-drawer demo-deposit-drawer" aria-labelledby={title} onClose={() => {
      setProof("");
      trigger.current?.focus({ preventScroll: true });
    }}>
      <div className="fill-drawer-body">
        <header className="commerce-line"><h2 id={title}>定金转单</h2><button type="button" className="secondary" onClick={() => dialog.current?.close()}>关闭</button></header>
        <p>原订单 {source.id} · {customerName}</p>
        {(source.receipts ?? []).filter(receipt => !receipt.voidedAt).map(receipt => <div className="demo-deposit-event" key={receipt.id}>
          <p>{receipt.date} · {showMoney(receipt.amountMinor, currency)} · {receipt.verifyStatus === "confirmed" ? "已核账" : receipt.verifyStatus === "rejected" ? "核账退回" : "待核账"}</p>
          {receipt.proofUrl && <button type="button" className="text-action" onClick={() => setProof(receipt.proofUrl!)}>查看原收款凭证</button>}
        </div>)}
        {sourceError && <p className="error" role="alert">{sourceError}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {deposit && !preview && <>
          <Field label="目标订单">
            <select value={targetId} onChange={event => {
              const id = event.target.value;
              setTargetId(id);
              setBusinessOrderId(orders.find(row => row.id === id)?.addOnToOrderId ?? "");
              setError("");
            }}>
              <option value="">请选择同一客户的订单</option>
              {orders.filter(row => (row.customerCurrency ?? "CNY") === currency).map(row => <option key={row.id} value={row.id}>{row.id} · {row.businessDate}</option>)}
              <option value={NEW_ORDER}>新建目标订单</option>
            </select>
          </Field>
          <Field label="关联原订单（加购时选填）">
            <select value={businessOrderId} disabled={Boolean(currentTarget?.addOnToOrderId)} onChange={event => setBusinessOrderId(event.target.value)}>
              <option value="">无关联原订单</option>
              {orders.filter(row => row.id !== targetId).map(row => <option key={row.id} value={row.id}>{row.id} · {row.businessDate}</option>)}
            </select>
          </Field>
          <Field label="转单原因"><textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></Field>
          {targetId === NEW_ORDER ? <CreateOrder
            customerName={customerName}
            customerLayout
            today={today}
            operator={actor.employeeName}
            registeredRoom={room}
            previewOnly
            practiceLabel="预览转单"
            onSaved={() => {}}
            onPractice={review}
          /> : <button type="button" disabled={!targetId || !reason.trim()} onClick={() => {
            try { review(); } catch (cause) { setError(toErrorMessage(cause)); }
          }}>预览转单</button>}
        </>}
        {deposit && preview && <section className="demo-deposit-event" aria-label="确认定金转单">
          <h3>确认定金转单</h3>
          <p>{source.id} 将取消，转出 {showMoney(deposit.amountMinor, currency)} 至 {preview.draft ? "即将新建的目标订单" : targetId}。</p>
          <p>目标订单原开单待付 {showMoney(preview.balance, currency)}{businessOrderId ? " · 关联原订单 " + businessOrderId : ""}</p>
          <p>转单原因：{reason}</p>
          <div className="actions"><button type="button" onClick={save}>确认转单</button><button type="button" className="secondary" onClick={() => setPreview(null)}>返回修改</button></div>
        </section>}
      </div>
      {proof && <dialog ref={node => { if (node && !node.open) node.showModal(); }} className="demo-deposit-proof" aria-label="原收款凭证" onClose={() => setProof("")}>
        <button type="button" className="secondary" onClick={() => setProof("")}>关闭</button>
        <img src={proof} alt="原收款凭证" />
      </dialog>}
    </dialog>
  </>;
}
