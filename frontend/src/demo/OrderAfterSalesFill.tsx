import { CostBatchForm, CostRecordRow, addDemoCosts, changeDemoCost, useDemoCosts, type OrderItemOption } from "../OrderCostForms";
import { toast } from "../Toast";
import { AttachmentThumbnail } from "../AttachmentThumbnail";
import { useState } from "react";
import type { Currency } from "../api";
import { cents, currencies, money } from "../commerceUi";
import { yuan } from "../dashboardDisplay";
import { Field } from "../OrderWorkspace";
import { PaymentProofField } from "../PaymentProofField";
import { DEFAULT_PAYMENT_CHANNEL, PaymentChannelField } from "../PaymentChannelField";
import { signedMoney } from "./afterSalesText";
import { dataUrl, readShippingEntry, rememberShippingProofs } from "./shippingProofStore";
import { readShippingFiles, releaseShippingShot, ShippingProofEditor, ShippingProofViewer, type ShippingShot } from "../ShippingProofs";
import { useDemoGiftInventory } from "./giftInventoryStore";
import { centsToYuan, customerPrepayBalanceMinor, resolveOrderShippedOn, type CrmAction, type CrmActor, type CrmOrder, type CrmState } from "./customerCrm";

export type AfterSalesContext = {
  orderRef: string;
  customerCode: string;
  customerName: string;
  personaName: string;
  personaCode: string;
  liveRoomCode: string;
  hostName: string;
  operatorName: string;
};

type ChargeLine = {
  id: string;
  label: string;
  businessDate: string;
  amount: string;
  currency: Currency;
  amountCny: string;
  customerAmount: string;
  itemLabel?: string;
  paidAmount: string;
  channel: string;
  voidedAt?: string;
  voidReason?: string;
  context: AfterSalesContext;
};

let serial = 0;
const nextId = () => `as-${Date.now().toString(36)}-${serial++}`;

function parseMoney(value: string) {
  return cents(value.trim());
}

function fileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
}

export default function OrderAfterSalesFill({
  today,
  operator,
  customerName,
  customerCode,
  orderRef,
  orderDate,
  currency = "CNY",
  room,
  state,
  order,
  actor,
  dispatch,
  onMessage,
  onSaved
}: {
  today: string;
  operator: string;
  customerName: string;
  customerCode: string;
  orderRef: string;
  orderDate: string;
  currency?: Currency;
  room?: { name: string; host: string };
  state?: CrmState;
  order?: CrmOrder;
  actor?: CrmActor;
  dispatch?: (action: CrmAction) => void;
  onMessage?: (text: string) => void;
  onSaved?: (shippedOn: string) => void;
}) {
  const context: AfterSalesContext = {
    orderRef,
    customerCode,
    customerName,
    personaName: "",
    personaCode: "",
    liveRoomCode: room?.name || "",
    hostName: room?.host || "",
    operatorName: operator
  };
  const crmConnected = Boolean(state && order && actor && dispatch);
  const [open, setOpen] = useState<"" | "charge" | "cost" | "ship" | "gift" | "unship">("");
  const [localCharges, setLocalCharges] = useState<ChargeLine[]>([]);
  const costs = useDemoCosts(orderRef);
  const giftInventory = useDemoGiftInventory();
  const [initialShip] = useState(() => readShippingEntry(orderRef));
  const [shippedOn, setShippedOn] = useState(() => (order ? resolveOrderShippedOn(order) : "") || initialShip?.shippedOn || "");
  const [charge, setCharge] = useState({ label: "", businessDate: today, amount: "", currency, itemId: "", syncPay: true, usePrepay: false, paidAmount: "", channel: DEFAULT_PAYMENT_CHANNEL });
  const [paidManual, setPaidManual] = useState(false);
  const [payProof, setPayProof] = useState<File | null>(null);
  const [shipDate, setShipDate] = useState(() => (order ? resolveOrderShippedOn(order) : "") || initialShip?.shippedOn || today);
  const [shipShots, setShipShots] = useState<ShippingShot[]>(() => (initialShip?.shots ?? []).map(shot => ({ id: shot.id, name: shot.name, src: shot.url })));
  const [shipView, setShipView] = useState(-1);
  const [unshipReason, setUnshipReason] = useState("");
  const [giftId, setGiftId] = useState("");
  const [giftQty, setGiftQty] = useState("1");
  const [giftDate, setGiftDate] = useState(today);
  const [giftVoidId, setGiftVoidId] = useState("");
  const [giftVoidReason, setGiftVoidReason] = useState("");
  const [error, setError] = useState("");

  const orderItems: OrderItemOption[] = (order?.items ?? []).map((item, idx) => ({
    id: item.id || `${orderRef}-item-${idx}`,
    label: item.label || (item.kind === "finished" ? "翡翠成品" : item.kind === "service" ? "加工服务" : "翡翠原石"),
    material_ref: item.materialRef,
    kind: item.kind
  }));
  const batch = order?.shipmentBatchId ? state?.shipmentBatches?.find(b => b.id === order.shipmentBatchId) ?? null : null;
  const effectiveShippedOn = (order ? resolveOrderShippedOn(order) : "") || shippedOn || batch?.shipDate || "";
  const effectiveShipShots: ShippingShot[] = shipShots.length
    ? shipShots
    : (batch?.proofs ?? order?.shippingProofs ?? []).map(s => ({ id: s.id, name: s.name, src: s.url }));

  const crmCharges: ChargeLine[] = crmConnected
    ? (state!.orderCharges ?? [])
        .filter(c => c.orderId === order!.id)
        .map(c => ({
          id: c.id,
          label: c.label,
          businessDate: c.businessDate,
          amount: centsToYuan(c.customerAmountMinor),
          currency,
          amountCny: centsToYuan(c.amountMinor),
          customerAmount: centsToYuan(c.customerAmountMinor),
          itemLabel: c.itemLabel,
          paidAmount: "",
          channel: "",
          voidedAt: c.voidedAt,
          voidReason: c.voidReason,
          context
        }))
    : localCharges;

  const orderGifts = (state?.orderGifts ?? []).filter(g => g.orderId === (order?.id ?? orderRef));
  const toggle = (key: "charge" | "cost" | "ship" | "gift" | "unship") => setOpen(current => (current === key ? "" : key));

  const activeCharges = crmCharges.filter(row => !row.voidedAt);
  const chargeSame = activeCharges.every(row => row.currency === activeCharges[0]?.currency);
  const chargeCents = activeCharges.length && chargeSame && activeCharges[0].currency === "CNY"
    ? activeCharges.reduce((sum, row) => sum + (parseMoney(row.amountCny) ?? 0n), 0n)
    : null;
  const giftCostCents = orderGifts.filter(g => !g.voidedAt).reduce((sum, g) => sum + BigInt(g.totalCostMinor), 0n);
  const costCents = costs.filter(row => !row.voided_at).reduce((sum, row) => sum + (parseMoney(row.amount_cny) ?? 0n), 0n) + giftCostCents;
  const chargeText = !activeCharges.length
    ? "—"
    : chargeCents !== null
      ? `¥${signedMoney(chargeCents)}`
      : chargeSame
        ? `${activeCharges.reduce((sum, row) => sum + Number(row.customerAmount), 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${activeCharges[0].currency}`
        : "多币种";
  const hasAnyCost = costs.some(row => !row.voided_at) || orderGifts.some(g => !g.voidedAt);
  const costText = hasAnyCost ? `¥${signedMoney(costCents)}` : "—";
  const diffText = chargeCents !== null || (!activeCharges.length && hasAnyCost)
    ? `¥${signedMoney((chargeCents ?? 0n) - costCents)}`
    : "—";

  const selectedGift = giftInventory.find(g => g.id === giftId) ?? null;
  const parsedGiftQty = Number.parseInt(giftQty, 10);
  const estGiftCostCents = selectedGift && Number.isInteger(parsedGiftQty) && parsedGiftQty > 0
    ? (cents(selectedGift.unitCost) ?? 0n) * BigInt(parsedGiftQty)
    : null;
  const prepayMinor = crmConnected && state && order ? customerPrepayBalanceMinor(state, order.customerId) : 0;
  const effectiveUsePrepay = Boolean(crmConnected && charge.syncPay && charge.usePrepay && prepayMinor > 0);
  const amtInputCents = parseMoney(charge.amount);
  const paidInputCents = parseMoney(charge.paidAmount);
  const overpayCents = charge.syncPay && !effectiveUsePrepay && amtInputCents !== null && amtInputCents > 0n && paidInputCents !== null && paidInputCents > amtInputCents
    ? paidInputCents - amtInputCents
    : 0n;

  async function saveCharge() {
    if (amtInputCents === null || (charge.syncPay && !effectiveUsePrepay && paidInputCents === null)) {
      setError("金额需为最多两位小数的数字");
      return;
    }
    if (charge.syncPay && !effectiveUsePrepay && !charge.channel.trim()) {
      setError("请选择或填写付款方式 / 账户");
      return;
    }
    if (charge.syncPay && !effectiveUsePrepay && !payProof) {
      setError("请先上传客户付款凭证截图");
      return;
    }
    const amt = charge.amount.trim();
    const isOverpay = overpayCents > 0n;
    try {
      if (crmConnected && actor && order && dispatch) {
        const proofUrl = charge.syncPay && !effectiveUsePrepay && payProof ? await fileDataUrl(payProof) : undefined;
        dispatch({
          type: "addOrderCharge",
          actor,
          orderId: order.id,
          label: charge.label.trim(),
          businessDate: charge.businessDate,
          amount: amt,
          itemId: charge.itemId || undefined,
          syncPay: charge.syncPay,
          usePrepay: effectiveUsePrepay,
          paidAmount: charge.syncPay && !effectiveUsePrepay ? charge.paidAmount.trim() : undefined,
          channel: charge.syncPay && !effectiveUsePrepay ? charge.channel.trim() : undefined,
          proofUrl,
          overpayToPrepay: true
        });
        const msg = effectiveUsePrepay
          ? "已登记售后追加收费并使用客户预存余额抵扣（演示）。"
          : charge.syncPay
            ? (isOverpay ? "已登记售后收费与收款，多付部分已立即转入客户预存余额（演示）。" : "已登记售后追加收费与收款（演示）。")
            : "已登记售后追加收费（演示）。";
        onMessage?.(msg);
        toast.success(effectiveUsePrepay ? "已保存并用预存余额抵扣" : charge.syncPay ? (isOverpay ? "已登记收费，多付已转预存" : "售后收费与收款已登记") : "售后追加收费已登记");
      } else {
        setLocalCharges(rows => [...rows, {
          id: nextId(),
          label: charge.label.trim(),
          businessDate: charge.businessDate,
          amount: amt,
          currency: charge.currency,
          amountCny: charge.currency === "CNY" ? amt : "",
          customerAmount: amt,
          itemLabel: orderItems.find(it => it.id === charge.itemId)?.label,
          paidAmount: charge.syncPay ? charge.paidAmount.trim() : "",
          channel: charge.syncPay ? charge.channel.trim() : "",
          context
        }]);
      }
      setCharge(current => ({ ...current, label: "", amount: "", itemId: "", syncPay: true, usePrepay: false, paidAmount: "", channel: DEFAULT_PAYMENT_CHANNEL }));
      setPaidManual(false);
      setPayProof(null);
      setError("");
      setOpen("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存追加收费失败");
    }
  }

  async function changeShipFiles(list: FileList | File[], replaceId = "") {
    const roomCount = replaceId ? 1 : 3 - shipShots.length;
    if (roomCount <= 0) { setError("最多 3 张快递记录截图"); return; }
    const incoming = Array.from(list).slice(0, roomCount);
    const read = await readShippingFiles(incoming);
    if (read.error || (replaceId && !read.shots[0])) { setError(read.error || "请上传图片"); return; }
    if (!replaceId && Array.from(list).length > roomCount) setError("最多 3 张快递记录截图");
    else setError("");
    if (replaceId) {
      const current = shipShots.find(shot => shot.id === replaceId);
      if (current) releaseShippingShot(current);
      setShipShots(shipShots.map(shot => (shot.id === replaceId ? read.shots[0] : shot)));
      return;
    }
    setShipShots([...shipShots, ...read.shots]);
  }

  function removeShip(id: string) {
    const current = shipShots.find(shot => shot.id === id);
    if (current) releaseShippingShot(current);
    setShipShots(shipShots.filter(shot => shot.id !== id));
  }

  async function saveShip() {
    const stored = [];
    for (const shot of shipShots) {
      stored.push({
        id: shot.id,
        name: shot.name,
        url: shot.file && shot.file.size <= 1200000 ? await dataUrl(shot.file) : shot.src
      });
    }
    rememberShippingProofs(orderRef, shipDate, stored);
    setShippedOn(shipDate);
    onSaved?.(shipDate);
    setError("");
    setOpen("");
  }

  return (
    <section className="card as-panel">
      <p className="as-belong">自动归属：<b>{orderRef} · {customerName} · {operator}</b></p>
      <div className="as-sums">
        <div><small>客户收费</small><strong className="pay-num">{chargeText}</strong></div>
        <div><small>公司成本</small><strong className="pay-num">{costText}</strong></div>
        <div><small>本笔差额</small><strong className="pay-num">{diffText}</strong></div>
      </div>
      <div className="as-list">
        {crmCharges.map(row => (
          <article key={row.id} className={row.voidedAt ? "as-line is-void" : "as-line"}>
            <div className="as-line-top">
              <span>
                <em className="as-tag">收费</em>
                {row.label}
                {row.itemLabel ? <em className="order-pill is-muted">{row.itemLabel}</em> : null}
              </span>
              <b className="pay-num">{row.currency === "CNY" ? yuan(row.amountCny) : `${row.customerAmount} ${row.currency}`}</b>
            </div>
            <div className="as-line-sub">
              <small className="pay-num">
                {row.businessDate}
                {row.paidAmount ? ` · 实收 ${row.paidAmount} ${row.currency} · ${row.channel}` : ""}
                {row.voidedAt ? ` · 已作废：${row.voidReason || ""}` : ""}
              </small>
              {!row.voidedAt && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    if (crmConnected && actor && order && dispatch) {
                      dispatch({ type: "voidOrderCharge", actor, orderId: order.id, chargeId: row.id, reason: "客服纠错作废" });
                      onMessage?.("已作废该笔售后追加收费（演示）。");
                    } else {
                      setLocalCharges(rows => rows.filter(item => item.id !== row.id));
                    }
                  }}
                >
                  删除
                </button>
              )}
            </div>
          </article>
        ))}
        {costs.map(row => (
          <CostRecordRow
            key={row.id}
            row={row}
            today={today}
            canEdit
            orderItems={orderItems}
            onChange={(change, done) => {
              changeDemoCost(orderRef, row, change);
              done();
              toast.success(change.type === "void" ? "该笔支出已作废" : "支出修改已保存");
            }}
          />
        ))}
        {orderGifts.map(row => (
          <article key={row.id} className={row.voidedAt ? "as-line is-void" : "as-line cs-gift-line"}>
            <div className="as-line-top">
              <span>
                <em className="as-tag cs-gift-tag">随单赠品</em>
                {row.giftName} × <span className="pay-num">{row.qty}</span> · 售价 ¥0.00
              </span>
              <b className="pay-num">成本 {yuan(centsToYuan(row.totalCostMinor))}</b>
            </div>
            <div className="as-line-sub">
              <small className="pay-num">
                单件成本 {yuan(centsToYuan(row.unitCostMinor))} · 核销进本单毛利
                {row.voidedAt ? ` · 已作废退回库存：${row.voidReason || ""}` : ""}
              </small>
              {crmConnected && !row.voidedAt && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setGiftVoidId(row.id);
                    setGiftVoidReason("");
                  }}
                >
                  作废并退回库存
                </button>
              )}
            </div>
            {giftVoidId === row.id && crmConnected && actor && order && dispatch && (
              <form
                className="as-void cs-gift-void-form"
                onSubmit={event => {
                  event.preventDefault();
                  try {
                    dispatch({ type: "voidOrderGift", actor, orderId: order.id, giftRecordId: row.id, reason: giftVoidReason.trim() });
                    setGiftVoidId("");
                    setGiftVoidReason("");
                    toast.success("已作废赠品并退回库存");
                    onMessage?.("已作废随单赠品并退回赠品库存（演示）。");
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "退库失败");
                  }
                }}
              >
                <input required maxLength={500} placeholder="作废退库原因" value={giftVoidReason} onChange={event => setGiftVoidReason(event.target.value)} />
                <button type="submit">确认退库</button>
                <button type="button" className="secondary" onClick={() => setGiftVoidId("")}>取消</button>
              </form>
            )}
          </article>
        ))}
        {batch && batch.primaryOrderId !== (order?.id ?? orderRef) && (
          <p className="cs-batch-secondary-hint pay-num">
            已随合并发货发出（运费 ¥{centsToYuan(batch.freightMinor)} 已计入主单 {batch.primaryOrderId}，不重复计费）
          </p>
        )}
        {batch && batch.primaryOrderId === (order?.id ?? orderRef) && (
          <p className="cs-batch-primary-hint pay-num">
            合并发货主单 · 共 {batch.orderIds.length} 单于 {batch.shipDate} 同批发出（公用运费 ¥{centsToYuan(batch.freightMinor)} 已计入本单）
          </p>
        )}
        <div className="as-shipped-row">
          <p className="as-shipped">{effectiveShippedOn ? "已发货 " + effectiveShippedOn : "尚未登记发货"}</p>
          {effectiveShippedOn && crmConnected && actor && order && dispatch && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setUnshipReason("");
                toggle("unship");
              }}
            >
              {batch ? "移出批次 / 取消发货" : "取消发货"}
            </button>
          )}
          {!!effectiveShipShots.length && (
            <button type="button" className="text-action" onClick={() => setShipView(0)}>查看快递截图</button>
          )}
          {effectiveShipShots.map((shot, index) => (
            <button type="button" className="ship-proof-mini" key={shot.id} onClick={() => setShipView(index)}>
              <AttachmentThumbnail src={shot.src} alt="" />
            </button>
          ))}
        </div>
        {open === "unship" && crmConnected && actor && order && dispatch && (
          <form
            className="as-void cs-unship-form"
            onSubmit={event => {
              event.preventDefault();
              try {
                dispatch({ type: "unshipOrder", actor, orderId: order.id, reason: unshipReason.trim() || "单笔取消发货" });
                setShippedOn("");
                setShipShots([]);
                setOpen("");
                onSaved?.("");
                toast.success(batch ? "已从合并发货批次移出并取消发货" : "已取消发货");
                onMessage?.(batch ? "已移出合并发货批次；运费已按规则顺延/撤销（演示）。" : "已取消本单发货并通知库房（演示）。");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "取消发货失败");
              }
            }}
          >
            <input maxLength={500} placeholder={batch ? "移出批次 / 取消发货原因（选填）" : "取消发货原因（选填）"} value={unshipReason} onChange={event => setUnshipReason(event.target.value)} />
            <button type="submit">确认取消发货</button>
            <button type="button" className="secondary" onClick={() => setOpen("")}>取消</button>
          </form>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="as-entries">
        <button type="button" className="secondary as-entry-primary" aria-expanded={open === "charge"} onClick={() => toggle("charge")}>
          + 登记售后追加收费（客户付）
        </button>
        {open === "charge" && (
          <form className="cs-aftersales-charge-form" onSubmit={event => event.preventDefault()}>
            {orderItems.length > 1 && (
              <Field label="关联商品（多件订单可选）">
                <select value={charge.itemId} onChange={event => setCharge({ ...charge, itemId: event.target.value })}>
                  <option value="">整笔订单</option>
                  {orderItems.map(item => (
                    <option key={item.id} value={item.id}>
                      {item.label}{item.material_ref ? ` · ${item.material_ref}` : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="as-grid">
              <Field label="收费项目"><input required maxLength={128} value={charge.label} onChange={event => setCharge({ ...charge, label: event.target.value })} /></Field>
              <Field label="发生日期"><input required className="as-num" type="date" min={orderDate} max={today} value={charge.businessDate} onChange={event => setCharge({ ...charge, businessDate: event.target.value })} /></Field>
              <Field label="约定金额"><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.amount} onChange={event => { const nextVal = event.target.value; setCharge(prev => ({ ...prev, amount: nextVal, ...(!paidManual ? { paidAmount: nextVal } : {}) })); }} /></Field>
              <Field label="币种"><select value={charge.currency} onChange={event => setCharge({ ...charge, currency: event.target.value as Currency })}>{Object.entries(currencies).map(([key, label]) => <option key={key} value={key}>{label}（{key}）</option>)}</select></Field>
            </div>
            {charge.currency !== "CNY" && <p className="as-hint">按约定外币计应收，不受结汇汇率影响</p>}
            <label className="as-check"><input type="checkbox" checked={charge.syncPay} onChange={event => { const checked = event.target.checked; setCharge(prev => ({ ...prev, syncPay: checked, usePrepay: checked ? prev.usePrepay : false, ...(checked && !paidManual && !prev.paidAmount ? { paidAmount: prev.amount } : {}) })); }} />同步登记本次收款（默认已收，未付可取消勾选）</label>
            {charge.syncPay && (
              <>
                {crmConnected && prepayMinor > 0 && (
                  <div className="cs-as-prepay-option">
                    <label className="as-check cs-as-prepay-toggle">
                      <input type="checkbox" checked={charge.usePrepay} onChange={event => { setCharge(prev => ({ ...prev, usePrepay: event.target.checked })); setError(""); }} />
                      使用预存余额抵扣（可用 ¥{centsToYuan(prepayMinor)} · 免传新截图）
                    </label>
                    {effectiveUsePrepay && (
                      <p className="cs-as-prepay-note">
                        将优先使用客户可用预存余额内部抵扣本笔售后应收（财务免二次核流水）
                        {amtInputCents !== null && amtInputCents > 0n
                          ? `，预计抵扣 ¥${money(amtInputCents < BigInt(prepayMinor) ? amtInputCents : BigInt(prepayMinor))}`
                          : ""}。
                      </p>
                    )}
                  </div>
                )}
                {!effectiveUsePrepay && (
                  <>
                    <PaymentProofField file={payProof} onChange={next => { setPayProof(next); if (next) setError(""); }} />
                    <div className="as-grid">
                      <Field label="本次实收"><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.paidAmount} onChange={event => { const nextVal = event.target.value; setPaidManual(nextVal !== "" && nextVal !== charge.amount); setCharge(prev => ({ ...prev, paidAmount: nextVal })); }} /></Field>
                      <PaymentChannelField label="付款方式 / 账户" value={charge.channel} onChange={channel => setCharge(prev => ({ ...prev, channel }))} />
                    </div>
                    {overpayCents > 0n && (
                      <div className="cs-overpay-banner" role="status">
                        检测到多付 <strong className="pay-num">{charge.currency === "CNY" ? yuan(money(overpayCents)) : `${money(overpayCents)} ${charge.currency}`}</strong>：提交后将结清本笔售后应收，溢出金额立即转入客户预存余额。
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            <button type="button" onClick={event => { if (event.currentTarget.form?.reportValidity()) void saveCharge(); }}>
              {!charge.syncPay ? "仅保存售后应收" : effectiveUsePrepay ? "保存并用预存余额抵扣" : overpayCents > 0n ? "保存并将多付转入预存" : "保存追加收费并登记收款"}
            </button>
          </form>
        )}
        <button type="button" className="secondary" aria-expanded={open === "cost"} onClick={() => toggle("cost")}>
          + 登记公司成本支出
        </button>
        {open === "cost" && (
          <CostBatchForm
            today={today}
            orderItems={orderItems}
            onSave={(rows, done) => {
              addDemoCosts(orderRef, rows);
              done();
              setOpen("");
              setError("");
              toast.success(`已登记 ${rows.length} 笔公司成本`);
            }}
          />
        )}
        {crmConnected && (
          <button type="button" className="secondary" aria-expanded={open === "gift"} onClick={() => { setGiftDate(today); toggle("gift"); }}>
            + 登记赠品（出库计毛利）
          </button>
        )}
        {open === "gift" && crmConnected && actor && order && dispatch && (
          <form
            className="cs-gift-form"
            onSubmit={event => {
              event.preventDefault();
              if (!giftId || !Number.isInteger(parsedGiftQty) || parsedGiftQty <= 0) return;
              try {
                dispatch({ type: "addOrderGift", actor, orderId: order.id, giftId, qty: parsedGiftQty, businessDate: giftDate });
                setGiftQty("1");
                setError("");
                setOpen("");
                toast.success("随单赠品已登记出库并计入订单毛利");
                onMessage?.("已登记随单赠品出库：售价 ¥0.00，成本已计入订单毛利（演示）。");
              } catch (cause) {
                setError(cause instanceof Error ? cause.message : "登记赠品失败");
              }
            }}
          >
            <div className="as-grid">
              <Field label="选择库存赠品">
                <select required value={giftId} onChange={event => setGiftId(event.target.value)}>
                  <option value="">请选择赠品</option>
                  {giftInventory.map(item => (
                    <option key={item.id} value={item.id} disabled={item.stockQty <= 0}>
                      {item.name}（余 {item.stockQty} 件 · ¥{item.unitCost}/件）
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="赠送数量">
                <input required className="as-num" type="number" min={1} max={selectedGift ? Math.max(1, selectedGift.stockQty) : 999} value={giftQty} onChange={event => setGiftQty(event.target.value)} />
              </Field>
              <Field label="登记日期">
                <input required className="as-num" type="date" min={orderDate} max={today} value={giftDate} onChange={event => setGiftDate(event.target.value)} />
              </Field>
              <Field label="客户售价">
                <input readOnly className="as-num" value="¥0.00（免费赠品）" />
              </Field>
            </div>
            <p className="as-hint pay-num">
              口径 2：本笔出库成本 {estGiftCostCents !== null ? `¥${money(estGiftCostCents)}` : "—"}，仅扣减本单毛利、不重复计营运费用。
            </p>
            <button type="submit" disabled={!giftId || !selectedGift || selectedGift.stockQty < parsedGiftQty}>
              确认登记随单赠品
            </button>
          </form>
        )}
        <button type="button" className="secondary" aria-expanded={open === "ship"} onClick={() => toggle("ship")}>
          登记 / 更新发货日期
        </button>
        {open === "ship" && (
          <form className="as-ship" onSubmit={event => event.preventDefault()}>
            <Field label="发货日期"><input required className="as-num" type="date" min={orderDate} max={today} value={shipDate} onChange={event => setShipDate(event.target.value)} /></Field>
            <ShippingProofEditor shots={shipShots} onAdd={files => void changeShipFiles(files)} onRemove={removeShip} onReplace={(id, file) => void changeShipFiles([file], id)} onOpen={setShipView} />
            <button type="button" onClick={event => { if (event.currentTarget.form?.reportValidity()) void saveShip(); }}>保存</button>
          </form>
        )}
      </div>
      <ShippingProofViewer shots={effectiveShipShots} index={shipView} onClose={() => setShipView(-1)} onIndex={setShipView} />
    </section>
  );
}
