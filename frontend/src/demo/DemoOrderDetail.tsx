import { useEffect, useState, type ReactNode } from "react";
import { AttachmentThumbnail } from "../AttachmentThumbnail";
import { yuan } from "../dashboardDisplay";
import { toErrorMessage } from "../errors";
import { resolveImageMime } from "../imageMime";
import { OrderStatusTags } from "../OrderStatusTagView";
import { factsFromCrm } from "../orderStatusTags";
import { Field } from "../OrderWorkspace";
import { DEFAULT_PAYMENT_CHANNEL, PaymentChannelField } from "../PaymentChannelField";
import { PaymentProofField } from "../PaymentProofField";
import { ProofLightbox } from "../ProofLightbox";
import { orderDetailPhotoCopy } from "../orderPhotoModel";
import { toast } from "../Toast";
import { compressImage } from "../utils/compressImage";
import OrderAfterSalesFill from "./OrderAfterSalesFill";
import DemoDepositTransfer, { DemoDepositHistory } from "./DemoDepositTransfer";
import {
  centsToYuan,
  customerPrepayBalanceMinor,
  orderFunds,
  resolveOrderShippedOn,
  yuanToCents,
  type CrmAction,
  type CrmActor,
  type CrmCustomer,
  type CrmOrder,
  type CrmState,
} from "./customerCrm";
import type { FillAccount } from "./serviceDirectory";
import { readShippingEntry } from "./shippingProofStore";
import { buildPerformanceTeamOptions, formatTeamDisplayName, type BasicTeam } from "../teamLifecycle";

async function fileToDataUrl(file: File): Promise<string> {
  const upload = await compressImage(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(upload);
  });
}

function formatDemoMoney(centsVal: number, currency: string) {
  const formatted = yuan(centsToYuan(centsVal));
  return currency === "CNY" ? formatted : `${formatted.replace(/^¥/, "")} ${currency}`;
}

export default function DemoOrderDetail({
  state,
  order,
  customer,
  today,
  actor,
  dispatch,
  account,
  activeTeams = [],
  backLabel = "返回个人业绩",
  onBack,
  onOpenCustomer,
  onOpenOrder,
  onMessage,
  onShippingChanged,
}: {
  state?: CrmState;
  order: CrmOrder;
  customer?: CrmCustomer;
  today: string;
  actor: CrmActor;
  dispatch: (action: CrmAction) => void;
  account?: FillAccount;
  activeTeams?: BasicTeam[];
  backLabel?: string;
  onBack: () => void;
  onOpenCustomer?: (customerId: string) => void;
  onOpenOrder?: (id: string) => void;
  onMessage: (value: string) => void;
  onShippingChanged?: () => void;
}) {
  const [tab, setTab] = useState<"items" | "payment" | "cost">("items");
  const [cardZoom, setCardZoom] = useState(-1);
  const [payZoom, setPayZoom] = useState("");
  const [formError, setFormError] = useState("");
  const [editingOrder, setEditingOrder] = useState(false);
  const [editTeamId, setEditTeamId] = useState(order.performanceTeamId ?? "");
  const [editPrice, setEditPrice] = useState(() => order.items?.[0]?.priceCny ?? centsToYuan(order.materialCents));
  const [editFee, setEditFee] = useState(() => order.items?.[0]?.buyingFeeCny ?? centsToYuan(order.channel === "private" ? 0 : order.feeCents));
  const [editNote, setEditNote] = useState(order.note ?? "");
  const [editReason, setEditReason] = useState("");
  const [payForm, setPayForm] = useState({
    date: today,
    amount: "",
    purpose: "balance" as "deposit" | "balance" | "full",
    channel: DEFAULT_PAYMENT_CHANNEL,
    reference: "",
  });
  const [payProof, setPayProof] = useState<File | null>(null);
  const [resubmit, setResubmit] = useState<{
    receiptId: string;
    date: string;
    amount: string;
    channel: string;
    reference: string;
    remoteUrl: string;
  } | null>(null);
  const [resubmitFile, setResubmitFile] = useState<File | null>(null);
  const [cancelMode, setCancelMode] = useState<"" | "cancel" | "undo">("");
  const [cancelReason, setCancelReason] = useState("");

  useEffect(() => {
    if (!cancelMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setCancelMode("");
      setCancelReason("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancelMode]);

  const shippedEntry = readShippingEntry(order.id);
  const effectiveShippedOn = shippedEntry?.shippedOn ?? resolveOrderShippedOn(order) ?? null;
  const facts = factsFromCrm({ ...order, shippedOn: effectiveShippedOn });
  const funds = orderFunds(order, state?.orderCharges);
  const prepayMinor = state ? customerPrepayBalanceMinor(state, order.customerId) : 0;
  const batch = order.shipmentBatchId ? state?.shipmentBatches?.find(b => b.id === order.shipmentBatchId) ?? null : null;
  const enteredMinor = yuanToCents(payForm.amount.trim()) ?? 0;
  const overpayMinor = funds.balance >= 0 && enteredMinor > funds.balance ? enteredMinor - funds.balance : 0;
  const shownCents = order.materialCents + (order.channel === "private" ? 0 : order.feeCents);
  const hasActiveReceipt = (order.receipts ?? []).some(r => !r.voidedAt && r.verifyStatus !== "rejected");
  const canMarkCancel = !order.cancelled && !hasActiveReceipt && !funds.carried;
  const canUndoCancel = Boolean(order.cancelled && !order.replacedById && !order.depositTransferOutId);
  const canEditOrder = !order.cancelled && !effectiveShippedOn && !hasActiveReceipt && !funds.carried;
  const teamSelectOptions = buildPerformanceTeamOptions(
    activeTeams,
    order.performanceTeamId ? { id: order.performanceTeamId, name: order.performanceTeamName, isActive: order.performanceTeamIsActive } : null
  );
  const customerName = customer?.name || "客户";

  const itemsList =
    order.items && order.items.length > 0
      ? order.items
      : [
          {
            kind: "material",
            materialRef: order.materialRef || "",
            priceCny: centsToYuan(order.materialCents),
            buyingFeeCny: centsToYuan(order.channel === "private" ? 0 : order.feeCents),
          },
        ];

  const cardPhotos = order.cardPhotos ?? [];
  const detailPhotoCopy = orderDetailPhotoCopy(order.channel, order.id);

  async function handleCardUpload(file: File | undefined) {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setFormError("每张照片最多 8MB");
      return;
    }
    const mime = await resolveImageMime(file);
    if (!mime) {
      setFormError("请上传 JPEG、PNG 或 WebP 图片");
      return;
    }
    try {
      const url = await fileToDataUrl(file);
      dispatch({ type: "addCardPhoto", actor, orderId: order.id, photoUrl: url });
      setFormError("");
      onMessage(`${detailPhotoCopy.photoLabel}已留存（演示暂存）。`);
    } catch (cause) {
      setFormError(toErrorMessage(cause));
    }
  }

  async function submitNewPayment(event: React.FormEvent) {
    event.preventDefault();
    try {
      const trimmedChannel = payForm.channel.trim();
      if (!trimmedChannel) throw Error("请选择或填写付款方式 / 账户");
      if (!payProof) throw Error("请先上传客户付款凭证截图");
      const proofUrl = await fileToDataUrl(payProof);
      const isOverpay = overpayMinor > 0;
      dispatch({
        type: "recordReceipt",
        actor,
        orderId: order.id,
        date: payForm.date,
        amount: payForm.amount,
        purpose: payForm.purpose,
        channel: trimmedChannel,
        reference: payForm.reference,
        proofUrl,
        overpayToPrepay: isOverpay,
      });
      setPayForm(current => ({ ...current, amount: "", channel: DEFAULT_PAYMENT_CHANNEL, reference: "" }));
      setPayProof(null);
      setFormError("");
      onMessage(isOverpay ? "已记录收款并立即将多付部分转入客户预存余额（演示暂存）。" : "已记录客户付款进度，待财务核账（演示暂存）。");
      toast.success("已记录客户付款进度");
    } catch (cause) {
      setFormError(toErrorMessage(cause));
    }
  }

  async function submitResubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!resubmit) return;
    try {
      const trimmedChannel = resubmit.channel.trim();
      if (!trimmedChannel) throw Error("请选择或填写付款方式 / 账户");
      const proofUrl = resubmitFile ? await fileToDataUrl(resubmitFile) : resubmit.remoteUrl;
      if (!proofUrl) throw Error("请先上传客户付款凭证截图");
      dispatch({
        type: "resubmitReceipt",
        actor,
        orderId: order.id,
        receiptId: resubmit.receiptId,
        date: resubmit.date,
        amount: resubmit.amount,
        channel: trimmedChannel,
        reference: resubmit.reference,
        proofUrl,
      });
      setResubmit(null);
      setResubmitFile(null);
      setFormError("");
      onMessage("已修改并重新提交核账（演示暂存）。");
      toast.success("已重新提交核账");
    } catch (cause) {
      setFormError(toErrorMessage(cause));
    }
  }

  function submitCancelAction(event: React.FormEvent) {
    event.preventDefault();
    try {
      if (cancelMode === "cancel") {
        dispatch({ type: "cancelOrder", actor, orderId: order.id, reason: cancelReason });
        onMessage("已登记跑单，营业额已按规则冲抵（演示暂存）。");
        toast.success("已登记跑单");
      } else if (cancelMode === "undo") {
        dispatch({ type: "undoCancelOrder", actor, orderId: order.id, reason: cancelReason });
        onMessage("已撤销跑单，订单恢复有效（演示暂存）。");
        toast.success("已撤销跑单");
      }
      setCancelMode("");
      setCancelReason("");
      setFormError("");
    } catch (cause) {
      setFormError(toErrorMessage(cause));
    }
  }

  const headerNode: ReactNode = (
    <>
      <header className="cs-od-topbar">
        <button type="button" className="secondary cs-od-back" onClick={onBack}>
          <span aria-hidden="true">‹</span>
          <span>{backLabel.replace(/^←\s*/, "")}</span>
        </button>
        <h2 className="cs-od-pc-title">{order.legacy ? "历史订单" : "订单详情"}</h2>
        <div className="cs-od-topbar-actions">
          <button type="button" className="secondary cs-od-close-pc" onClick={onBack}>
            返回个人业绩
          </button>
        </div>
      </header>
      <div className="cs-od-heading">
        <h2>{order.legacy ? "历史订单" : "订单详情"}</h2>
        <p className="cs-od-sub">
          {customerName} · {order.id}
          {order.performanceTeamName ? ` · 业绩归属 ${formatTeamDisplayName(order.performanceTeamName, order.performanceTeamIsActive)}` : ""}
        </p>
      </div>
    </>
  );

  if (order.legacy) {
    return (
      <div className="commerce-workspace fill-order-detail cs-perf-order-detail">
        {headerNode}
        <div className="cs-od-legacy-wrap">
          <section className="card cs-od-legacy-card">
            <div className="cs-od-legacy-top">
              <span className="cs-od-readonly-pill">只读</span>
              {order.cancelled && <span className="order-tag tone-void">已跑单</span>}
            </div>
            <div className="cs-od-legacy-amount">
              <small>订单合计</small>
              <strong>{formatDemoMoney(shownCents, funds.currency)}</strong>
            </div>
            <p className="cs-od-legacy-meta">
              {order.businessDate} · {order.channel === "private" ? "客服私推" : "直播间开单"}
            </p>
            <p className="cs-od-legacy-note">历史单仅保留订单摘要。</p>
          </section>
          {customer && onOpenCustomer && (
            <button type="button" className="secondary cs-od-customer-btn" onClick={() => onOpenCustomer(customer.id)}>
              查看客户档案
            </button>
          )}
          <button type="button" className="secondary cs-od-back-full" onClick={onBack}>
            返回个人业绩
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="commerce-workspace fill-order-detail cs-perf-order-detail">
      {headerNode}
      {formError && (
        <p role="alert" className="error">
          {formError}
        </p>
      )}
      <section className="card cs-od-summary-card">
        <div className="cs-od-summary-top">
          <div className="cs-od-summary-statuses">
            <OrderStatusTags facts={facts} />
            {batch && <span className="order-pill is-muted">合并发货{batch.primaryOrderId === order.id ? "·主单" : "·从单"}</span>}
          </div>
          <div className="cs-od-summary-actions">
            {state && actor.role === "cs" && !order.cancelled && <DemoDepositTransfer
              state={state}
              source={order}
              actor={actor}
              dispatch={dispatch}
              today={today}
              customerName={customerName}
              room={account?.registeredRoomName ? { name: account.registeredRoomName, host: account.registeredHostName || "" } : undefined}
              onSaved={() => onMessage("定金转单已完成。")}
            />}
            {canMarkCancel && (
              <button
                type="button"
                className="secondary cs-od-action-danger"
                onClick={() => {
                  setCancelReason("");
                  setFormError("");
                  setCancelMode("cancel");
                }}
              >
                登记跑单
              </button>
            )}
            {canUndoCancel && (
              <button
                type="button"
                className="secondary cs-od-action-sm"
                onClick={() => {
                  setCancelReason("");
                  setFormError("");
                  setCancelMode("undo");
                }}
              >
                撤销跑单
              </button>
            )}
          </div>
        </div>
        <div className="cs-od-funds">
          <div>
            <small>订单合计</small>
            <strong>{formatDemoMoney(funds.due, funds.currency)}</strong>
          </div>
          <div>
            <small>{funds.carried ? "客户已付及抵扣" : "客户已付"}</small>
            <strong>{formatDemoMoney(funds.allocated, funds.currency)}</strong>
          </div>
          <div className={funds.balance > 0 && !order.cancelled ? "is-amber" : undefined}>
            <small>{funds.allocated > 0 ? "待补尾款" : "待付款"}</small>
            <strong>{formatDemoMoney(order.cancelled ? 0 : funds.balance, funds.currency)}</strong>
          </div>
        </div>
        {batch && batch.primaryOrderId !== order.id && (
          <p className="cs-batch-secondary-hint pay-num">
            已随合并发货发出（运费 ¥{centsToYuan(batch.freightMinor)} 已计入主单 {batch.primaryOrderId}，不重复计费）
          </p>
        )}
        {!canMarkCancel && !order.cancelled && (
          <small className="order-status-hint">已有生效或待核收款，不可直接登记跑单</small>
        )}
        {order.cancelled && !order.depositTransferOutId && (
          <p className="notice">
            {order.replacedById
              ? `换料取消 · 原定金已转入 ${order.replacedById}，不再催收本单尾款。`
              : `此单已从 ${order.businessDate} 营业额冲抵${order.cancelReason ? ` · 原因：${order.cancelReason}` : ""}。`}
          </p>
        )}
        {order.replacesId && (
          <p className="notice">
            承接原订单 {order.replacesId} 定金 {formatDemoMoney(funds.carried, funds.currency)}。
          </p>
        )}
        {state && <DemoDepositHistory state={state} order={order} actor={actor} dispatch={dispatch} onMessage={onMessage} onOpenOrder={onOpenOrder} />}
      </section>

      <nav className="order-detail-tabs cs-od-tabs" aria-label="订单详情页签">
        {(
          [
            ["items", "明细与原图"],
            ["payment", "收款与尾款"],
            ["cost", "售后与费用"],
          ] as const
        ).map(([key, label]) => (
          <button type="button" className="secondary" key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </nav>

      <div hidden={tab !== "items"} className="fill-order-panel">
        <section className="card">
          <div className="commerce-line">
            <h2>{detailPhotoCopy.sectionTitle}</h2>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {order.performanceTeamName && (
                <span className="cs-od-channel-chip">
                  {order.performanceTeamName}
                  {order.performanceTeamIsActive === false ? " · 已停用" : ""}
                </span>
              )}
              <span className="cs-od-channel-chip">{detailPhotoCopy.isPrivate ? "客服私推" : "直播间开单"}</span>
              {canEditOrder && (
                <button
                  type="button"
                  className="secondary cs-od-edit-btn"
                  onClick={() => {
                    setEditTeamId(order.performanceTeamId ?? teamSelectOptions[0]?.id ?? "");
                    setEditPrice(order.items?.[0]?.priceCny ?? centsToYuan(order.materialCents));
                    setEditFee(order.items?.[0]?.buyingFeeCny ?? centsToYuan(order.channel === "private" ? 0 : order.feeCents));
                    setEditNote(order.note ?? "");
                    setEditReason("");
                    setFormError("");
                    setEditingOrder((v) => !v);
                  }}
                >
                  {editingOrder ? "收起修改" : "更正成交"}
                </button>
              )}
            </div>
          </div>
          {editingOrder && canEditOrder && (
            <form
              className="cs-demo-edit-order-form"
              style={{ marginBottom: 14, padding: 14, borderRadius: 12, border: "1px solid var(--line)", background: "#f7faf8", display: "grid", gap: 10 }}
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  if (!editReason.trim()) throw Error("请填写修改原因");
                  const chosenTeam = teamSelectOptions.find((t) => t.id === editTeamId);
                  dispatch({
                    type: "editOrder",
                    actor,
                    orderId: order.id,
                    performanceTeamId: chosenTeam?.id ?? order.performanceTeamId,
                    performanceTeamName: chosenTeam?.name ?? order.performanceTeamName,
                    performanceTeamIsActive: chosenTeam ? chosenTeam.isActive : order.performanceTeamIsActive,
                    priceCny: editPrice,
                    buyingFeeCny: order.channel === "private" ? "0.00" : editFee,
                    note: editNote,
                    reason: editReason.trim(),
                  });
                  setEditingOrder(false);
                  setFormError("");
                  onMessage("已更正成交信息（演示暂存）。");
                  toast.success("已更正成交信息");
                } catch (cause) {
                  setFormError(toErrorMessage(cause));
                }
              }}
            >
              <div className="grid two">
                {teamSelectOptions.length > 0 && (
                  <Field label="业绩归属小组">
                    <select aria-label="业绩归属小组" value={editTeamId} onChange={(e) => setEditTeamId(e.target.value)}>
                      {teamSelectOptions.map((t) => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label="开单价 (¥)">
                  <input required inputMode="decimal" aria-label="开单价" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} />
                </Field>
                {order.channel !== "private" && (
                  <Field label="代购费 (¥)">
                    <input required inputMode="decimal" aria-label="代购费" value={editFee} onChange={(e) => setEditFee(e.target.value)} />
                  </Field>
                )}
                <Field label="备注">
                  <input maxLength={500} aria-label="备注" value={editNote} onChange={(e) => setEditNote(e.target.value)} />
                </Field>
                <Field label="修改原因">
                  <input required maxLength={500} placeholder="例如：补充料号或调整金额" aria-label="修改原因" value={editReason} onChange={(e) => setEditReason(e.target.value)} />
                </Field>
              </div>
              <div className="actions">
                <button type="submit">保存成交更正</button>
                <button type="button" className="secondary" onClick={() => setEditingOrder(false)}>取消</button>
              </div>
            </form>
          )}
          <div className="commerce-list order-items-list">
            {itemsList.map((item, idx) => (
              <article key={idx} className="commerce-record order-item-card">
                <div className="order-item-line">
                  <strong>
                    {item.kind === "material" ? "翡翠原石" : item.kind === "finished" ? "翡翠成品" : "工费 / 服务"}
                    {item.materialRef ? ` · ${item.materialRef}` : ""}
                    {order.sourcingNoSettle && <span className="order-ph-pill">接待 (PH)</span>}
                  </strong>
                  <b>{yuan(item.priceCny)}</b>
                </div>
                <div className="order-item-line order-item-sub">
                  <small>
                    {item.kind === "material" ? "原石" : item.kind === "finished" ? "成品" : "服务"} ·{" "}
                    {order.channel === "private" ? "客服私推" : "直播间开单"} · 代购费 {yuan(item.buyingFeeCny)}
                  </small>
                  {!order.cancelled && !order.replacedById && (
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => {
                        dispatch({ type: "toggleSourcingNoSettle", actor, orderId: order.id });
                        onMessage(order.sourcingNoSettle ? "已取消「接待（PH）」标记（演示）。" : "已标为「接待（PH）」（演示）。");
                      }}
                    >
                      {order.sourcingNoSettle ? "取消接待 (PH)" : "标为接待 (PH)"}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="order-cost-bar" aria-label="料子本钱">
            <span>
              本价（白条价）{order.materialRef && <small>料号 {order.materialRef}</small>}
            </span>
            <b>{order.materialCostCny ? yuan(order.materialCostCny) : "未登记"}</b>
          </div>
          <div className="order-photo-divider" />
          <div className="order-photo-grid">
            {cardPhotos.map((src, idx) => (
              <button
                key={`${idx}-${src.slice(0, 24)}`}
                type="button"
                className="cs-card-photo-btn"
                aria-label={`查看${detailPhotoCopy.photoLabel} ${idx + 1}`}
                onClick={() => setCardZoom(idx)}
              >
                <AttachmentThumbnail src={src} alt={`${detailPhotoCopy.photoLabel} ${idx + 1}`} />
              </button>
            ))}
            <label className="order-photo-add">
              ＋ 上传原图
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={e => {
                  const file = e.target.files?.[0];
                  e.currentTarget.value = "";
                  void handleCardUpload(file);
                }}
              />
            </label>
          </div>
          <ProofLightbox
            open={cardZoom >= 0}
            title={detailPhotoCopy.photoLabel}
            subtitle={`${order.id} · ${customerName}`}
            shots={cardPhotos.map((src, idx) => ({ src, name: `${detailPhotoCopy.photoLabel} ${idx + 1}` }))}
            index={cardZoom}
            onIndex={setCardZoom}
            onClose={() => setCardZoom(-1)}
          />
        </section>
        {customer && onOpenCustomer && (
          <button type="button" className="secondary cs-od-customer-btn" onClick={() => onOpenCustomer(customer.id)}>
            查看客户档案
          </button>
        )}
      </div>

      <div hidden={tab !== "payment"} className="fill-order-panel">
        <section className="card">
          <h2>客户付款记录</h2>
          {!order.receipts?.length && <p className="hint">尚无客户付款记录。</p>}
          {order.receipts?.map(row => (
            <article key={row.id} className={`commerce-record order-pay-card ${row.voidedAt ? "commerce-void" : ""}`}>
              <div className="order-pay-top">
                <div className="order-pay-main">
                  <strong className="pay-num">{formatDemoMoney(row.amountMinor, funds.currency)}</strong>
                  <span className="order-pill">
                    {row.purpose === "deposit" ? "定金" : row.purpose === "full" ? "全款" : "尾款"}
                  </span>
                  {row.isPrepayDeduction ? (
                    <span className="order-pill cs-pill-prepay">预存内部抵扣 · 免二次核流水</span>
                  ) : (
                    <>
                      {!row.voidedAt && row.verifyStatus === "confirmed" && <span className="order-pill">已到账</span>}
                      {!row.voidedAt && (!row.verifyStatus || row.verifyStatus === "pending") && (
                        <span className="order-pill is-muted">待财务核账</span>
                      )}
                      {!row.voidedAt && row.verifyStatus === "rejected" && (
                        <span className="order-pill pay-pill-reject">核账退回</span>
                      )}
                    </>
                  )}
                  {(row.prepayOverpayMinor ?? 0) > 0 && (
                    <span className="order-pill cs-pill-overpay pay-num">
                      含转预存 ¥{centsToYuan(row.prepayOverpayMinor!)}
                    </span>
                  )}
                </div>
                {!row.voidedAt && (
                  <button
                    type="button"
                    className="secondary order-pay-fix"
                    onClick={() => {
                      try {
                        dispatch({
                          type: "voidReceipt",
                          actor,
                          orderId: order.id,
                          receiptId: row.id,
                          reason: row.verifyStatus === "rejected" ? "退回作废" : "纠错作废"
                        });
                        setFormError("");
                        onMessage("已作废该笔收款（演示）。");
                      } catch (cause) {
                        setFormError(toErrorMessage(cause));
                      }
                    }}
                  >
                    {row.verifyStatus === "rejected" ? "作废" : "纠错"}
                  </button>
                )}
              </div>
              <small className="order-pay-meta pay-num">
                {row.date} · 原开单款 · {row.channel}
                {row.reference ? ` · ${row.reference}` : ""}
              </small>
              {row.verifyStatus === "rejected" && !row.voidedAt && (
                <div className="pay-reject-box">
                  <small className="pay-reject">退回原因：{row.verifyReason || "流水未查到"}</small>
                  <button
                    type="button"
                    className="text-action cs-resubmit-btn"
                    onClick={() => {
                      setResubmit({
                        receiptId: row.id,
                        date: row.date,
                        amount: centsToYuan(row.amountMinor),
                        channel: row.channel,
                        reference: row.reference,
                        remoteUrl: row.proofUrl || "",
                      });
                      setResubmitFile(null);
                      setFormError("");
                    }}
                  >
                    修改并重提
                  </button>
                </div>
              )}
              {row.proofUrl && (
                <div className="pay-proof-row">
                  <button
                    type="button"
                    className="ship-proof-mini"
                    onClick={() => setPayZoom(row.proofUrl || "")}
                    aria-label="查看付款凭证"
                  >
                    <AttachmentThumbnail src={row.proofUrl} alt="" />
                  </button>
                  <button type="button" className="text-action" onClick={() => setPayZoom(row.proofUrl || "")}>
                    查看凭证 ›
                  </button>
                </div>
              )}
              {row.voidedAt && <small className="order-pay-meta">已作废：{row.voidReason}</small>}
            </article>
          ))}

          {resubmit && (
            <form className="card pay-resubmit-form" onSubmit={e => void submitResubmit(e)}>
              <h3>修改并重新提交核账</h3>
              <div className="grid two">
                <Field label="付款日期">
                  <input
                    required
                    className="pay-num"
                    type="date"
                    min={order.businessDate}
                    max={today}
                    value={resubmit.date}
                    onChange={e => setResubmit({ ...resubmit, date: e.target.value })}
                  />
                </Field>
                <Field label={`付款金额 · ${funds.currency}`}>
                  <input
                    required
                    className="pay-num"
                    inputMode="decimal"
                    value={resubmit.amount}
                    onChange={e => setResubmit({ ...resubmit, amount: e.target.value })}
                  />
                </Field>
                <PaymentChannelField
                  label="付款方式 / 账户"
                  value={resubmit.channel}
                  onChange={channel => setResubmit({ ...resubmit, channel })}
                />
                <Field label="流水号（可选）">
                  <input
                    maxLength={128}
                    value={resubmit.reference}
                    onChange={e => setResubmit({ ...resubmit, reference: e.target.value })}
                  />
                </Field>
              </div>
              <PaymentProofField file={resubmitFile} remoteUrl={resubmit.remoteUrl} onChange={setResubmitFile} />
              <div className="actions">
                <button type="submit">重新提交核账</button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setResubmit(null);
                    setResubmitFile(null);
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          )}

          {!order.cancelled && funds.balance > 0 && (
            <div className="cs-demo-pay-section">
              <h3>更新客户付款进度</h3>
              <div className="cs-pay-balance-bar">
                <span>剩余尾款 <strong className="pay-num">{formatDemoMoney(funds.balance, funds.currency)}</strong></span>
                {prepayMinor > 0 && (
                  <button
                    type="button"
                    className="secondary cs-prepay-deduct-btn pay-num"
                    onClick={() => {
                      try {
                        dispatch({ type: "deductPrepay", actor, orderId: order.id, date: today });
                        setFormError("");
                        onMessage(`已用客户预存余额抵扣本单尾款（可用 ¥${centsToYuan(prepayMinor)}）`);
                        toast.success("已用客户预存余额抵扣尾款");
                      } catch (cause) {
                        setFormError(toErrorMessage(cause));
                      }
                    }}
                  >
                    使用客户预存余额抵扣（可用 ¥{centsToYuan(prepayMinor)}）
                  </button>
                )}
              </div>
              <form className="cs-demo-pay-form" onSubmit={e => void submitNewPayment(e)}>
                <div className="grid two">
                  <Field label="款项性质">
                    <select
                      value={payForm.purpose}
                      onChange={e =>
                        setPayForm({ ...payForm, purpose: e.target.value as "deposit" | "balance" | "full" })
                      }
                    >
                      <option value="deposit">定金</option>
                      <option value="balance">尾款</option>
                      <option value="full">全款</option>
                    </select>
                  </Field>
                  <Field label="付款日期">
                    <input
                      required
                      className="pay-num"
                      type="date"
                      min={order.businessDate}
                      max={today}
                      value={payForm.date}
                      onChange={e => setPayForm({ ...payForm, date: e.target.value })}
                    />
                  </Field>
                  <Field label={`付款金额（${funds.currency}）`}>
                    <input
                      required
                      className="pay-num"
                      inputMode="decimal"
                      placeholder={centsToYuan(funds.balance)}
                      value={payForm.amount}
                      onChange={e => setPayForm({ ...payForm, amount: e.target.value })}
                    />
                  </Field>
                  <PaymentChannelField
                    label="付款方式 / 账户"
                    value={payForm.channel}
                    onChange={channel => setPayForm({ ...payForm, channel })}
                  />
                  <Field label="流水号（可选）">
                    <input
                      maxLength={128}
                      value={payForm.reference}
                      onChange={e => setPayForm({ ...payForm, reference: e.target.value })}
                    />
                  </Field>
                </div>
                {overpayMinor > 0 && (
                  <div className="cs-overpay-banner" role="status">
                    检测到多付 <strong className="pay-num">{formatDemoMoney(overpayMinor, funds.currency)}</strong>：提交后将结清本单尾款并立即转入客户预存余额。
                  </div>
                )}
                <PaymentProofField
                  file={payProof}
                  onChange={next => {
                    setPayProof(next);
                    if (next) setFormError("");
                  }}
                />
                <button type="submit">{overpayMinor > 0 ? "提交并将多付转入预存" : "保存付款进度（演练）"}</button>
              </form>
            </div>
          )}

          <ProofLightbox
            open={Boolean(payZoom)}
            title="客户付款凭证"
            subtitle={`${order.id} · ${customerName}`}
            shots={payZoom ? [{ src: payZoom, name: "客户付款凭证" }] : []}
            index={0}
            onClose={() => setPayZoom("")}
          />
        </section>
      </div>

      <div hidden={tab !== "cost"} className="fill-order-panel">
        <OrderAfterSalesFill
          today={today}
          operator={actor.employeeName}
          customerName={customerName}
          customerCode={customer?.customerRef || order.customerId}
          orderRef={order.id}
          orderDate={order.businessDate}
          currency={order.customerCurrency || "CNY"}
          room={
            account?.registeredRoomName
              ? { name: account.registeredRoomName, host: account.registeredHostName || "" }
              : undefined
          }
          state={state}
          order={order}
          actor={actor}
          dispatch={dispatch}
          onMessage={onMessage}
          onSaved={() => onShippingChanged?.()}
        />
      </div>

      {cancelMode && (
        <div
          className="cs-cancel-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="确认跑单操作"
          onClick={e => {
            if (e.target === e.currentTarget) {
              setCancelMode("");
              setCancelReason("");
            }
          }}
        >
          <form className="cs-cancel-sheet cs-cancel-order-form" onSubmit={submitCancelAction}>
            <span className="cs-date-sheet-handle" aria-hidden="true" />
            <h3>{cancelMode === "cancel" ? "确认登记跑单？" : "确认撤销跑单？"}</h3>
            <p className="cs-cancel-sub">
              {customerName} · {order.id}
            </p>
            <Field label="登记原因">
              <input
                required
                maxLength={500}
                placeholder={cancelMode === "cancel" ? "请输入跑单原因" : "请输入撤销跑单原因"}
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
              />
            </Field>
            <div className="cs-cancel-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setCancelMode("");
                  setCancelReason("");
                }}
              >
                取消
              </button>
              <button type="submit" className="cs-cancel-confirm-btn" disabled={!cancelReason.trim()}>
                {cancelMode === "cancel" ? "确认登记跑单" : "确认撤销跑单"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
