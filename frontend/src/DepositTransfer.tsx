import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, type Currency, type DepositTransferOptions, type DepositTransferReceipt, type DepositTransferRecord, type OrderRecord } from "./api";
import { cents, money, submissionKey } from "./commerceUi";
import { toErrorMessage } from "./errors";
import { toast } from "./Toast";
import "./deposit-transfer.css";

export type TransferOrderDraftProps = {
  sourceRef: string;
  currency: Currency;
  amount: string;
  onCreate: (order: Record<string, unknown>, photos: File[]) => Promise<{ id: string }>;
  onSaved: (id: string) => void;
};

type Props = {
  record: OrderRecord;
  canStart: boolean;
  disabled: boolean;
  refresh: () => void;
  openOrder: (id: string) => void;
  renderOrderForm: (props: TransferOrderDraftProps) => ReactNode;
  actionTarget?: HTMLElement | null;
};

const numeric = (value?: string) => cents(value ?? "") ?? 0n;

export function transferMoney(value: string | bigint, currency: Currency) {
  const formatted = Number(typeof value === "bigint" ? money(value) : value).toLocaleString("zh-CN", {
    minimumFractionDigits: 2, maximumFractionDigits: 2
  });
  return currency === "CNY" ? `¥${formatted}` : `${formatted} ${currency}`;
}

const receiptStatus: Record<string, string> = { confirmed: "已核账", pending: "待核账", rejected: "核账退回" };
const displayTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function TransferReceipts({ receipts, onPreview }: { receipts: DepositTransferReceipt[]; onPreview: (url: string) => void }) {
  return <ul className="transfer-receipts">
    {receipts.map(receipt => <li key={receipt.id}>
      <span>{receipt.date} · {transferMoney(receipt.amount, receipt.currency)} · {receiptStatus[receipt.status] ?? "未核账"}</span>
      {receipt.proofUrl
        ? <button className="text-action" type="button" onClick={() => onPreview(receipt.proofUrl!)}>查看原凭证</button>
        : <small>无凭证</small>}
    </li>)}
  </ul>;
}

function TransferRelationship({ record, openOrder }: Pick<Props, "record" | "openOrder">) {
  const related = record.relatedOrders ?? [];
  const detail = record.details;
  if (!related.length || !detail) return null;
  const active = !record.order.cancelled && record.order.status !== "refunded";
  const totals = new Map<Currency, { due: bigint; paid: bigint; balance: bigint }>();
  if (active) totals.set(detail.customerCurrency, {
    due: numeric(detail.customerDue), paid: numeric(record.paid), balance: numeric(record.balance)
  });
  for (const order of related) {
    if (order.cancelled) continue;
    const subtotal = totals.get(order.currency) ?? { due: 0n, paid: 0n, balance: 0n };
    totals.set(order.currency, {
      due: subtotal.due + numeric(order.due),
      paid: subtotal.paid + numeric(order.paid),
      balance: subtotal.balance + numeric(order.balance)
    });
  }
  return <div className="transfer-related">
    <strong>加购关联</strong>
    <ul>
      {related.map(order => <li key={order.id}>
        <button type="button" className="text-action" onClick={() => openOrder(order.id)}>
          {order.relationship === "parent" ? "原订单" : "加购单"} {order.orderRef} ›
        </button>
        <span>{order.cancelled ? "已取消" : `待付 ${transferMoney(order.balance, order.currency)}`}</span>
      </li>)}
    </ul>
    {Array.from(totals, ([currency, subtotal]) => <dl className="transfer-totals" key={currency}>
      <div><dt>合计应收</dt><dd>{transferMoney(subtotal.due, currency)}</dd></div>
      <div><dt>已付及抵扣</dt><dd>{transferMoney(subtotal.paid, currency)}</dd></div>
      <div><dt>剩余尾款</dt><dd>{transferMoney(subtotal.balance, currency)}</dd></div>
    </dl>)}
  </div>;
}

export function DepositTransfer({ record, canStart, disabled, refresh, openOrder, renderOrderForm, actionTarget }: Props) {
  const [options, setOptions] = useState<DepositTransferOptions | null>(null);
  const [targetId, setTargetId] = useState("");
  const [relatedId, setRelatedId] = useState("");
  const [reason, setReason] = useState("");
  const [step, setStep] = useState<"choose" | "existing" | "new">("choose");
  const [reversing, setReversing] = useState<DepositTransferRecord | null>(null);
  const [confirmReverse, setConfirmReverse] = useState(false);
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  const imageModal = useRef<HTMLDialogElement>(null);
  const loadToken = useRef(0);
  const requestKey = useRef(submissionKey());
  const modalTitleId = useId();
  const proofTitleId = useId();
  const { order, details } = record;
  const history = record.depositTransfers ?? [];
  if (!details || (!canStart && !history.length && !record.relatedOrders?.length)) return null;
  const orderCurrency = details.customerCurrency;
  const candidates = options?.orders.filter(row => !row.cancelled) ?? [];
  const targets = candidates.filter(row => row.currency === orderCurrency);
  const target = targets.find(row => row.id === targetId);
  const amount = numeric(options?.amount);
  const targetBalance = target ? numeric(target.baseDue) - numeric(target.basePaid) - amount : 0n;
  const canPreview = reason.trim().length > 0 && amount > 0n && (targetId === "new" || (target && targetBalance >= 0n));
  const related = candidates.find(row => row.id === relatedId);

  function viewProof(url: string) {
    setProof(url);
    if (!imageModal.current?.open) imageModal.current?.showModal();
  }

  function close() {
    if (!busy) modal.current?.close();
  }

  function reset() {
    loadToken.current += 1;
    setOptions(null);
    setTargetId("");
    setRelatedId("");
    setReason("");
    setStep("choose");
    setReversing(null);
    setConfirmReverse(false);
    setLoadError("");
    setSaveError("");
    requestKey.current = submissionKey();
  }

  async function load() {
    const token = ++loadToken.current;
    setLoadError("");
    try {
      const next = await api.depositTransferOptions(order.id);
      if (loadToken.current === token) setOptions(next);
    } catch (cause) {
      if (loadToken.current === token) setLoadError(toErrorMessage(cause, "读取转单资料失败"));
    }
  }

  function saved(message: string) {
    modal.current?.close();
    toast.success(message);
    refresh();
  }

  function review(event: FormEvent) {
    event.preventDefault();
    if (!canPreview) return;
    setSaveError("");
    setStep(targetId === "new" ? "new" : "existing");
  }

  async function saveExisting() {
    if (busy || !target || targetBalance < 0n) return;
    setBusy(true);
    setSaveError("");
    const payload = { targetOrderId: target.id, relatedOrderId: related?.id, reason: reason.trim() };
    try {
      await api.depositTransfer(order.id, { ...payload, requestKey: requestKey.current(payload) });
      saved("定金转单已完成");
    } catch (cause) {
      setSaveError(toErrorMessage(cause, "定金转单未完成"));
    } finally {
      setBusy(false);
    }
  }

  async function saveNew(newOrder: Record<string, unknown>, photos: File[]) {
    const payload = { newOrder, relatedOrderId: related?.id, reason: reason.trim() };
    const key = requestKey.current({
      ...payload,
      photos: photos.map(file => ({ name: file.name, size: file.size, lastModified: file.lastModified }))
    });
    setBusy(true);
    try {
      for (const [index, photo] of photos.entries()) {
        await api.stageDepositTransferPhoto(order.id, key, index, photo);
      }
      return await api.depositTransfer(order.id, { ...payload, requestKey: key });
    } finally {
      setBusy(false);
    }
  }

  function undo(entry: DepositTransferRecord) {
    setReversing(entry);
    modal.current?.showModal();
  }

  async function revoke(event: FormEvent) {
    event.preventDefault();
    if (!reversing || !reason.trim() || busy) return;
    if (!confirmReverse) {
      setConfirmReverse(true);
      return;
    }
    setBusy(true);
    setSaveError("");
    try {
      await api.revokeDepositTransfer(order.id, reversing.id, reason.trim());
      saved("已撤销转单，已刷新两单余额");
    } catch (cause) {
      setSaveError(toErrorMessage(cause, "撤销未完成"));
    } finally {
      setBusy(false);
    }
  }

  return <div className="deposit-transfer">
    {canStart && (actionTarget === undefined ? <button type="button" className="secondary" disabled={disabled} onClick={() => {
      modal.current?.showModal();
      void load();
    }}>定金转单</button> : actionTarget && createPortal(<button type="button" className="secondary cs-od-action-sm" disabled={disabled} onClick={() => {
      modal.current?.showModal();
      void load();
    }}>定金转单</button>, actionTarget))}

    {history.map(entry => {
      const outgoing = entry.sourceId === order.id;
      return <article className="transfer-history" key={entry.id}>
        <div className="commerce-line">
          <strong>{entry.revokedAt ? "定金转单已撤销" : outgoing ? "已取消 · 定金转至" : "定金转入 · 来源"}</strong>
          <button type="button" className="text-action" onClick={() => openOrder(outgoing ? entry.targetId : entry.sourceId)}>
            {outgoing ? entry.targetRef : entry.sourceRef} ›
          </button>
          <strong>{transferMoney(entry.amount, entry.currency)}</strong>
        </div>
        <p>{displayTime.format(new Date(entry.createdAt))} · {entry.createdBy || "历史经办人"}</p>
        <p>原因：{entry.reason}</p>
        {entry.revokedAt && <p>撤销 {displayTime.format(new Date(entry.revokedAt))}{entry.revokedBy ? ` · ${entry.revokedBy}` : ""} · 原因：{entry.revokeReason}</p>}
        <TransferReceipts receipts={entry.receipts} onPreview={viewProof} />
        {entry.canRevoke && !entry.revokedAt && <button type="button" className="secondary" disabled={disabled} onClick={() => undo(entry)}>撤销转单</button>}
      </article>;
    })}
    <TransferRelationship record={record} openOrder={openOrder} />

    <dialog className="transfer-dialog" ref={modal} aria-labelledby={modalTitleId} onClose={reset} onCancel={event => { if (busy) event.preventDefault(); }}>
      <header className="transfer-heading">
        <h3 id={modalTitleId}>{reversing ? "撤销定金转单" : "定金转单"}</h3>
        <button type="button" className="secondary" onClick={close} disabled={busy}>关闭</button>
      </header>
      {reversing ? <form onSubmit={revoke}>
        <p>恢复 {reversing.sourceRef}，并冲回 {reversing.targetRef} 的 {transferMoney(reversing.amount, reversing.currency)} 抵扣。</p>
        {confirmReverse
          ? <p>确认撤销？原因：{reason}</p>
          : <label className="row">撤销原因<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>}
        <div className="actions">
          {confirmReverse && <button type="button" className="secondary" disabled={busy} onClick={() => { setConfirmReverse(false); setSaveError(""); }}>返回修改</button>}
          <button type="submit" disabled={busy || !reason.trim()}>{busy ? "正在撤销…" : confirmReverse ? "确认撤销转单" : "核对撤销"}</button>
        </div>
      </form> : <>
        <p className="transfer-source">{order.customer_label || "客户"} · 来源订单 {order.order_ref}</p>
        {loadError && <div><p className="error" role="alert">{loadError}</p><button type="button" className="secondary" onClick={() => void load()}>重新读取</button></div>}
        {!options && !loadError && <p role="status">正在读取可转定金…</p>}
        {options && <>
          <TransferReceipts receipts={options.receipts} onPreview={viewProof} />
          {!options.blockedReason && amount > 0n && <p><strong>可全额转入 {transferMoney(amount, orderCurrency)}</strong></p>}
          {options.blockedReason ? <p className="notice" role="status">{options.blockedReason}</p> : step === "choose" ? <form onSubmit={review}>
            <label className="row">转入订单
              <select required value={targetId} onChange={event => { setTargetId(event.target.value); if (event.target.value === relatedId) setRelatedId(""); }}>
                <option value="">请选择同一客户的订单</option>
                {targets.map(row => <option key={row.id} value={row.id}>{row.orderRef} · 待付 {transferMoney(numeric(row.baseDue) - numeric(row.basePaid), row.currency)}</option>)}
                <option value="new">新建一笔成交</option>
              </select>
            </label>
            <small>仅支持转入同一客户、同一约定币种的订单。涉及换汇请交财务处理。</small>
            {target && targetBalance < 0n && <p role="alert" className="error">目标原开单尾款不足抵扣，涉及差额请交财务处理。</p>}
            {targetId && <label className="row">关联原订单（加购时选填）
              <select value={relatedId} onChange={event => setRelatedId(event.target.value)}>
                <option value="">不关联</option>
                {candidates.filter(row => row.id !== targetId).map(row => <option key={row.id} value={row.id}>{row.orderRef} · {row.currency}</option>)}
              </select>
            </label>}
            <label className="row">转单原因<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
            <button type="submit" disabled={!canPreview}>{targetId === "new" ? "填写新开单卡" : "核对转单"}</button>
          </form> : <>
            <div className="transfer-confirm">
              <p>{order.order_ref} 将取消 · 转出 {transferMoney(amount, orderCurrency)}</p>
              {related && <p>加购关联原订单 {related.orderRef}</p>}
              <button type="button" className="text-action" disabled={busy} onClick={() => { setStep("choose"); setSaveError(""); }}>返回修改转单资料</button>
            </div>
            {step === "existing" && target ? <>
              <p>转入 {target.orderRef} · 抵扣后尾款 {transferMoney(targetBalance, orderCurrency)}</p>
              <button type="button" disabled={busy} onClick={() => void saveExisting()}>{busy ? "正在提交…" : "确认定金转单"}</button>
            </> : renderOrderForm({
              sourceRef: order.order_ref,
              amount: money(amount),
              currency: orderCurrency,
              onCreate: saveNew,
              onSaved: () => saved("已新建成交并完成定金转单")
            })}
          </>}
        </>}
      </>}
      {saveError && <p className="error" role="alert">{saveError}</p>}
    </dialog>
    <dialog className="transfer-dialog transfer-proof-dialog" ref={imageModal} aria-labelledby={proofTitleId} onClose={() => setProof("")}>
      <header className="transfer-heading">
        <h3 id={proofTitleId}>原定金收款凭证</h3>
        <button type="button" className="secondary" onClick={() => imageModal.current?.close()}>关闭</button>
      </header>
      {proof && <img src={proof} alt="原定金收款凭证" />}
    </dialog>
  </div>;
}
