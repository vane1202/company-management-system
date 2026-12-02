import { CostBatchForm, CostRecordRow, addDemoCosts, changeDemoCost, costCategoryLabel, useDemoCosts } from "./OrderCostForms";
import { toast } from "./Toast";
import { AttachmentThumbnail } from "./AttachmentThumbnail";
import { PaymentProofField } from "./PaymentProofField";
import { DEFAULT_PAYMENT_CHANNEL, PaymentChannelField } from "./PaymentChannelField";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, type Currency, type GiftInventoryItem, type OrderRecord } from "./api";
import { cents, currencies, money, newRequestKey, submissionKey } from "./commerceUi";
import { yuan } from "./dashboardDisplay";
import { dataUrl, rememberShippingProofs } from "./demo/shippingProofStore";
import { readShippingFiles, releaseShippingShot, ShippingProofEditor, ShippingProofViewer, type ShippingShot } from "./ShippingProofs";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <label className="row">{label}{children}</label>;
}

function toCents(value: string) {
  return cents(value.trim());
}

function formatCents(value: bigint | null) {
  if (value === null) return "—";
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  return yuan(`${sign}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`);
}

function sumCents(values: string[]) {
  let total = 0n;
  for (const value of values) {
    const next = cents(value);
    if (next === null) return null;
    total += next;
  }
  return total;
}

export function OrderAfterSales({ data, today, canFill, busy, action }: {
  data: OrderRecord;
  today: string;
  canFill: boolean;
  busy: boolean;
  action: (fn: () => Promise<unknown>, success: string) => void;
}) {
  const details = data.details;
  const orderCur = (details?.customerCurrency || "CNY") as Currency;
  const [open, setOpen] = useState<"" | "charge" | "cost" | "ship" | "gift" | "unship">("");
  const [charge, setCharge] = useState({ label: "", businessDate: today, amount: "", currency: orderCur, cnyQuote: "", orderDue: "", itemId: "", syncPay: true, usePrepay: false, paidAmount: "", channel: DEFAULT_PAYMENT_CHANNEL });
  const [paidManual, setPaidManual] = useState(false);
  const [payProof, setPayProof] = useState<File | null>(null);
  const [payProofError, setPayProofError] = useState("");
  const [shipDate, setShipDate] = useState(details?.shippedOn || today);
  const demo = import.meta.env.MODE === "demo";
  const [shipDraft, setShipDraft] = useState<ShippingShot[] | null>(null);
  const [shipRemoved, setShipRemoved] = useState<string[]>([]);
  const [shipError, setShipError] = useState("");
  const [shipView, setShipView] = useState(-1);
  const [shipShown, setShipShown] = useState<string | null>(null);
  const [unshipReason, setUnshipReason] = useState("");
  const [voidId, setVoidId] = useState("");
  const [voidReason, setVoidReason] = useState("");
  const [giftInventory, setGiftInventory] = useState<GiftInventoryItem[]>([]);
  const [giftId, setGiftId] = useState("");
  const [giftQty, setGiftQty] = useState("1");
  const [giftDate, setGiftDate] = useState(today);
  const [giftVoidId, setGiftVoidId] = useState("");
  const [giftVoidReason, setGiftVoidReason] = useState("");
  const chargeKey = useRef(submissionKey());
  const payKey = useRef(submissionKey());
  const demoRows = useDemoCosts(demo ? data.order.order_ref : "");
  useEffect(() => {
    if (demo) return;
    let active = true;
    api.giftInventory().then(res => { if (active) setGiftInventory(res.items ?? []); }).catch(() => {});
    return () => { active = false; };
  }, [demo, data.gifts?.length]);
  if (!details) return null;
  const serverShots: ShippingShot[] = (data.attachments ?? []).filter(row => (row.kind ?? "card") === "shipping_proof").map(row => ({ id: row.id, name: row.filename, src: row.url || `/api/order-records/${data.order.id}/attachments/${row.id}`, remote: true }));
  const shipShots = shipDraft ?? serverShots.filter(shot => !shipRemoved.includes(shot.id));
  const shippedLabel = shipShown ?? details.shippedOn;

  const charges = data.charges ?? [];
  const originals = data.expenses ?? [];
  const expenses = demo ? [...new Map([...originals, ...demoRows].map(row => [row.id, row])).values()] : originals;
  const chargeTotal = sumCents(charges.filter(row => !row.voided_at).map(row => row.amount_cny));
  const costTotal = sumCents(expenses.filter(row => !row.voided_at).map(row => row.amount_cny));
  const difference = chargeTotal !== null && costTotal !== null ? chargeTotal - costTotal : null;
  const needCnyQuote = charge.currency !== "CNY";
  const needOrderDue = orderCur !== "CNY" && charge.currency !== orderCur;
  const toggle = (key: "charge" | "cost" | "ship" | "gift" | "unship") => setOpen(current => current === key ? "" : key);
  const orderItems = data.items ?? [];
  const batch = data.shipmentBatch ?? null;
  const gifts = data.gifts ?? [];
  const selectedGift = giftInventory.find(item => item.id === giftId) ?? null;
  const parsedGiftQty = Number.parseInt(giftQty, 10);
  const estGiftCostCents = selectedGift && Number.isInteger(parsedGiftQty) && parsedGiftQty > 0 ? (cents(selectedGift.unitCost) ?? 0n) * BigInt(parsedGiftQty) : null;
  const prepayBalanceText = data.customerPrepayBalance ?? "0.00";
  const prepayAvailCents = cents(prepayBalanceText) ?? 0n;
  const effectiveUsePrepay = charge.syncPay && charge.usePrepay && prepayAvailCents > 0n;
  const amtInputCents = toCents(charge.amount);
  const paidInputCents = toCents(charge.paidAmount);
  const agreedPreviewText = orderCur === "CNY" ? (charge.currency === "CNY" ? charge.amount : charge.cnyQuote) : (charge.currency === orderCur ? charge.amount : charge.orderDue);
  const agreedPreviewCents = toCents(agreedPreviewText);
  const overpayPayCurCents = charge.syncPay && !effectiveUsePrepay && amtInputCents !== null && amtInputCents > 0n && paidInputCents !== null && paidInputCents > amtInputCents ? paidInputCents - amtInputCents : 0n;

  function saveCharge(event: FormEvent) {
    event.preventDefault();
    const amount = charge.amount.trim();
    const quote = charge.currency === "CNY" ? amount : charge.cnyQuote.trim();
    const agreed = orderCur === "CNY" ? quote : charge.currency === orderCur ? amount : charge.orderDue.trim();
    if (toCents(amount) === null || toCents(quote) === null || toCents(agreed) === null) return;
    if (charge.syncPay && !effectiveUsePrepay && toCents(charge.paidAmount) === null) return;
    if (charge.syncPay && !effectiveUsePrepay && !charge.channel.trim()) {
      setPayProofError("请选择或填写付款方式 / 账户");
      return;
    }
    if (charge.syncPay && !effectiveUsePrepay && !payProof) {
      setPayProofError("请先上传客户付款凭证截图");
      return;
    }
    setPayProofError("");
    const note = charge.currency !== "CNY" && charge.currency !== orderCur ? `约定 ${amount} ${charge.currency}` : "";
    const body = { businessDate: charge.businessDate, label: charge.label.trim(), amountCny: quote, customerAmount: agreed, note, ...(charge.itemId ? { itemId: charge.itemId } : {}) };
    const isOverpay = overpayPayCurCents > 0n;
    const payAmtCents = toCents(charge.paidAmount) ?? 0n;
    const rawAmtCents = toCents(amount) ?? 0n;
    const rawAgreedCents = toCents(agreed) ?? 0n;
    const computedCredit = charge.currency === orderCur
      ? charge.paidAmount.trim()
      : (isOverpay && rawAmtCents > 0n && rawAgreedCents > 0n ? money((rawAgreedCents * payAmtCents + rawAmtCents / 2n) / rawAmtCents) : agreed);
    const successMsg = effectiveUsePrepay
      ? "售后收费已登记并用客户预存余额抵扣"
      : charge.syncPay
        ? (isOverpay ? "售后收费和收款已登记，多付部分已转入客户预存余额" : "售后收费和本次收款已登记")
        : "售后追加收费已登记";
    void action(async () => {
      const saved = await api.orderAction(data.order.id, "charges", { ...body, requestKey: chargeKey.current(body) });
      chargeKey.current = submissionKey();
      if (charge.syncPay) {
        if (effectiveUsePrepay) {
          await api.prepayDeduct(data.order.id, { paymentDate: charge.businessDate, afterSaleChargeId: saved.id, requestKey: newRequestKey() });
        } else {
          const payCurrency = charge.currency;
          const creditOver = isOverpay || ((toCents(computedCredit) ?? 0n) > rawAgreedCents);
          const pay = {
            paymentDate: charge.businessDate,
            amount: charge.paidAmount.trim(),
            currency: payCurrency,
            creditAmount: computedCredit,
            purpose: "balance",
            channel: charge.channel.trim(),
            thirdParty: payCurrency !== "CNY",
            afterSaleChargeId: saved.id,
            allowOverpay: creditOver,
            overpayToPrepay: creditOver,
            reference: "",
            note: ""
          };
          if (!payProof) throw new Error("\u8bf7\u5148\u4e0a\u4f20\u5ba2\u6237\u4ed8\u6b3e\u51ed\u8bc1\u622a\u56fe");
          const uploaded = await api.uploadOrderPhoto(data.order.id, payProof, "", "payment_proof");
          await api.orderAction(data.order.id, "payments", { ...pay, proofAttachmentId: uploaded.id, requestKey: payKey.current(pay) });
          setPayProof(null);
          payKey.current = submissionKey();
        }
      }
      setCharge(current => ({ ...current, label: "", amount: "", cnyQuote: "", orderDue: "", itemId: "", syncPay: true, usePrepay: false, paidAmount: "", channel: DEFAULT_PAYMENT_CHANNEL }));
      setPaidManual(false);
      setOpen("");
    }, successMsg);
  }

  async function changeShipFiles(list: FileList | File[], replaceId = "") {
    const base = shipDraft ?? serverShots.filter(shot => !shipRemoved.includes(shot.id));
    const room = replaceId ? 1 : 3 - base.length;
    if (room <= 0) { setShipError("最多 3 张快递记录截图"); return; }
    const incoming = Array.from(list).slice(0, room);
    const read = await readShippingFiles(incoming);
    if (read.error || (replaceId && !read.shots[0])) { setShipError(read.error || "请上传图片"); return; }
    if (!replaceId && Array.from(list).length > room) setShipError("最多 3 张快递记录截图");
    else setShipError("");
    if (replaceId) {
      const current = base.find(shot => shot.id === replaceId);
      if (current?.remote) setShipRemoved(ids => ids.includes(replaceId) ? ids : [...ids, replaceId]);
      if (current) releaseShippingShot(current);
      setShipDraft(base.map(shot => shot.id === replaceId ? read.shots[0] : shot));
      return;
    }
    setShipDraft([...base, ...read.shots]);
  }

  function removeShip(id: string) {
    const base = shipDraft ?? serverShots.filter(shot => !shipRemoved.includes(shot.id));
    const current = base.find(shot => shot.id === id);
    if (current?.remote) setShipRemoved(ids => ids.includes(id) ? ids : [...ids, id]);
    if (current) releaseShippingShot(current);
    setShipDraft(base.filter(shot => shot.id !== id));
  }

  async function saveShip(event: FormEvent) {
    event.preventDefault();
    if (!details || !shipDate) return;
    const shots = shipDraft ?? serverShots.filter(shot => !shipRemoved.includes(shot.id));
    if (demo) {
      const stored = [];
      for (const shot of shots) stored.push({ id: shot.id, name: shot.name, url: shot.file && shot.file.size <= 1200000 ? await dataUrl(shot.file) : shot.src });
      rememberShippingProofs(data.order.id, shipDate, stored);
      setShipShown(shipDate);
      setShipError("");
      setOpen("");
      return;
    }
    void action(async () => {
      await api.orderAction(data.order.id, "shipping", { shippedOn: shipDate });
      for (const id of shipRemoved) await api.deleteOrderAttachment(data.order.id, id);
      for (const shot of shots) if (shot.file) await api.uploadOrderPhoto(data.order.id, shot.file, "", "shipping_proof");
      setShipDraft(null);
      setShipRemoved([]);
      setShipError("");
      setOpen("");
    }, "\u53d1\u8d27\u65e5\u671f " + shipDate + " \u5df2\u4fdd\u5b58");
  }

  return <section className="card as-panel">
    <p className="as-belong">自动归属：<b>{data.order.order_ref} · {data.order.customer_label || "客户"} · {details.operatorName || "经办客服"}</b></p>
    <div className="as-sums">
      <div><small>客户收费</small><strong>{formatCents(chargeTotal)}</strong></div>
      <div><small>公司成本</small><strong>{formatCents(costTotal)}</strong></div>
      <div><small>本笔差额</small><strong>{formatCents(difference)}</strong></div>
    </div>
    <div className="as-list">
      {charges.map(row => <article key={row.id} className={row.voided_at ? "as-line is-void" : "as-line"}>
        <div className="as-line-top"><span><em className="as-tag">收费</em>{row.label}{row.item_label ? <em className="order-pill is-muted">{row.item_label}</em> : null}</span><b>{yuan(row.amount_cny)}</b></div>
        <div className="as-line-sub">
          <small>{row.business_date} · 约定 {orderCur === "CNY" ? yuan(row.customer_amount) : `${row.customer_amount} ${orderCur}`}{row.voided_at ? ` · 已作废：${row.void_reason || ""}` : ""}</small>
          {canFill && !row.voided_at && <span className="as-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => void action(() => api.orderAction(data.order.id, `charges/${row.id}/costs-complete`, { version: details.version, complete: !row.costs_completed_at }), row.costs_completed_at ? "已重新打开成本补录" : "已确认成本录齐")}>{row.costs_completed_at ? "再补成本" : "成本已齐"}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => { setVoidId(row.id); setVoidReason(""); }}>纠错</button>
          </span>}
        </div>
        {voidId === row.id && <form className="as-void" onSubmit={event => { event.preventDefault(); void action(async () => { await api.orderAction(data.order.id, `charges/${row.id}/void`, { reason: voidReason.trim() }); setVoidId(""); }, "错误收费已作废"); }}>
          <input required maxLength={500} placeholder="纠错原因" value={voidReason} onChange={event => setVoidReason(event.target.value)} />
          <button disabled={busy}>作废</button>
          <button type="button" className="secondary" onClick={() => setVoidId("")}>取消</button>
        </form>}
      </article>)}
      {expenses.map(row => <CostRecordRow key={row.id} row={row} today={today} busy={busy} canEdit={canFill} orderItems={orderItems}
        onChange={(change, done) => {
          const message = change.type === "void" ? "该笔支出已作废" : "支出修改已保存";
          if (demo) {
            changeDemoCost(data.order.order_ref, row, change);
            done(); toast.success(message); return;
          }
          void action(async () => {
            const payload = change.type === "void" ? { reason: change.reason } : {
              ...change.fields, label: costCategoryLabel(change.fields.category), reason: change.reason
            };
            await api.orderAction(data.order.id, `expenses/${row.id}/${change.type}`, payload);
            done();
          }, message);
        }} />)}
      {gifts.map(row => <article key={row.id} className={row.voidedAt ? "as-line is-void" : "as-line cs-gift-line"}>
        <div className="as-line-top"><span><em className="as-tag cs-gift-tag">随单赠品</em>{row.giftName} × <span className="pay-num">{row.qty}</span> · 售价 ¥0.00</span><b className="pay-num">成本 {yuan(row.totalCost)}</b></div>
        <div className="as-line-sub">
          <small className="pay-num">单件成本 {yuan(row.unitCost)} · 核销进本单毛利{row.voidedAt ? ` · 已作废退回库存：${row.voidReason || ""}` : ""}</small>
          {canFill && !demo && !row.voidedAt && <button type="button" className="secondary" disabled={busy} onClick={() => { setGiftVoidId(row.id); setGiftVoidReason(""); }}>作废并退回库存</button>}
        </div>
        {giftVoidId === row.id && <form className="as-void cs-gift-void-form" onSubmit={event => { event.preventDefault(); void action(async () => { await api.voidOrderGift(data.order.id, row.id, { reason: giftVoidReason.trim() }); setGiftVoidId(""); const inv = await api.giftInventory(); setGiftInventory(inv.items ?? []); }, "已作废赠品并退回库存"); }}>
          <input required maxLength={500} placeholder="作废退库原因" value={giftVoidReason} onChange={event => setGiftVoidReason(event.target.value)} />
          <button disabled={busy}>确认退库</button>
          <button type="button" className="secondary" onClick={() => setGiftVoidId("")}>取消</button>
        </form>}
      </article>)}
      {batch && !batch.isPrimary && <p className="cs-batch-secondary-hint pay-num">已随合并发货发出（运费 ¥{batch.freightAmount} 已计入主单 {batch.primaryOrderRef}，不重复计费）</p>}
      {batch && batch.isPrimary && <p className="cs-batch-primary-hint pay-num">合并发货主单 · 共 {batch.orderCount} 单于 {batch.shipDate} 同批发出（公用运费 ¥{batch.freightAmount} 已计入本单）</p>}
      <div className="as-shipped-row"><p className="as-shipped">{shippedLabel ? "已发货 " + shippedLabel : "尚未登记发货"}</p>{shippedLabel && canFill && !demo && <button type="button" className="secondary" disabled={busy} onClick={() => { setUnshipReason(""); toggle("unship"); }}>{batch ? "移出批次 / 取消发货" : "取消发货"}</button>}{!!shipShots.length && <button type="button" className="text-action" onClick={() => setShipView(0)}>查看快递截图</button>}{shipShots.map((shot, index) => <button type="button" className="ship-proof-mini" key={shot.id} onClick={() => setShipView(index)} aria-label="查看快递截图"><AttachmentThumbnail src={shot.src} alt="" /></button>)}</div>
      {open === "unship" && !demo && <form className="as-void cs-unship-form" onSubmit={event => { event.preventDefault(); void action(async () => { await api.unshipOrder(data.order.id, { reason: unshipReason.trim() || "单笔取消发货" }); setShipShown(null); setOpen(""); }, batch ? "已从合并发货批次移出并取消发货" : "已取消发货并同步更新库房队列"); }}>
        <input maxLength={500} placeholder={batch ? "移出批次 / 取消发货原因（选填）" : "取消发货原因（选填）"} value={unshipReason} onChange={event => setUnshipReason(event.target.value)} />
        <button disabled={busy}>确认取消发货</button>
        <button type="button" className="secondary" onClick={() => setOpen("")}>取消</button>
      </form>}
    </div>
    {canFill && <div className="as-entries">
      <button type="button" className="secondary as-entry-primary" aria-expanded={open === "charge"} onClick={() => toggle("charge")}>+ 登记售后追加收费（客户付）</button>
      {open === "charge" && <form className="cs-aftersales-charge-form" onSubmit={saveCharge}>
        {orderItems.length > 1 && <Row label="关联商品（多件订单可选）"><select value={charge.itemId} onChange={event => setCharge({ ...charge, itemId: event.target.value })}><option value="">整笔订单</option>{orderItems.map(item => <option key={item.id} value={item.id}>{item.label}{item.material_ref ? ` · ${item.material_ref}` : ""}</option>)}</select></Row>}
        <div className="as-grid">
          <Row label="收费项目"><input required maxLength={128} value={charge.label} onChange={event => setCharge({ ...charge, label: event.target.value })} /></Row>
          <Row label="发生日期"><input required className="as-num" type="date" min={data.order.business_date} max={today} value={charge.businessDate} onChange={event => setCharge({ ...charge, businessDate: event.target.value })} /></Row>
          <Row label="约定金额"><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.amount} onChange={event => { const nextVal = event.target.value; setCharge(prev => ({ ...prev, amount: nextVal, ...(!paidManual ? { paidAmount: nextVal } : {}) })); }} /></Row>
          <Row label="币种"><select value={charge.currency} onChange={event => setCharge({ ...charge, currency: event.target.value as Currency })}>{Object.entries(currencies).map(([key, label]) => <option key={key} value={key}>{label}（{key}）</option>)}</select></Row>
        </div>
        {charge.currency !== "CNY" && <p className="as-hint">按约定外币计应收，不受结汇汇率影响</p>}
        {needCnyQuote && <Row label="人民币报价"><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.cnyQuote} onChange={event => setCharge({ ...charge, cnyQuote: event.target.value })} /></Row>}
        {needOrderDue && <Row label={`订单约定应收 · ${orderCur}`}><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.orderDue} onChange={event => setCharge({ ...charge, orderDue: event.target.value })} /></Row>}
        <label className="as-check"><input type="checkbox" checked={charge.syncPay} onChange={event => { const checked = event.target.checked; setCharge(prev => ({ ...prev, syncPay: checked, usePrepay: checked ? prev.usePrepay : false, ...(checked && !paidManual && !prev.paidAmount ? { paidAmount: prev.amount } : {}) })); if (!checked) setPayProofError(""); }} />同步登记本次收款（默认已收，未付可取消勾选）</label>
        {charge.syncPay && <>
          {prepayAvailCents > 0n && (
            <div className="cs-as-prepay-option">
              <label className="as-check cs-as-prepay-toggle">
                <input type="checkbox" checked={charge.usePrepay} disabled={busy} onChange={event => { setCharge(prev => ({ ...prev, usePrepay: event.target.checked })); setPayProofError(""); }} />
                使用预存余额抵扣（可用 ¥{prepayBalanceText} · 免传新截图）
              </label>
              {effectiveUsePrepay && (
                <p className="cs-as-prepay-note">将优先使用客户可用预存余额内部抵扣本笔售后应收（财务免二次核流水）{orderCur === "CNY" && agreedPreviewCents !== null && agreedPreviewCents > 0n ? `，预计抵扣 ¥${money(agreedPreviewCents < prepayAvailCents ? agreedPreviewCents : prepayAvailCents)}` : ""}。</p>
              )}
            </div>
          )}
          {!effectiveUsePrepay && <>
            <PaymentProofField file={payProof} disabled={busy} onChange={next => { setPayProof(next); if (next) setPayProofError(""); }} />
            {payProofError && <p className="error" role="alert">{payProofError}</p>}
            <div className="as-grid">
              <Row label="本次实收"><input required className="as-num" inputMode="decimal" pattern="[0-9]{1,12}(\.[0-9]{1,2})?" value={charge.paidAmount} onChange={event => { const nextVal = event.target.value; setPaidManual(nextVal !== "" && nextVal !== charge.amount); setCharge(prev => ({ ...prev, paidAmount: nextVal })); }} /></Row>
              <PaymentChannelField label="付款方式 / 账户" value={charge.channel} disabled={busy} onChange={channel => setCharge(prev => ({ ...prev, channel }))} />
            </div>
            {overpayPayCurCents > 0n && <div className="cs-overpay-banner" role="status">检测到多付 <strong className="pay-num">{charge.currency === "CNY" ? yuan(money(overpayPayCurCents)) : `${money(overpayPayCurCents)} ${charge.currency}`}</strong>：提交后将结清本笔售后应收，溢出金额立即转入客户预存余额。</div>}
          </>}
        </>}
        <button disabled={busy}>{busy ? "保存中…" : !charge.syncPay ? "仅保存售后应收" : effectiveUsePrepay ? "保存并用预存余额抵扣" : overpayPayCurCents > 0n ? "保存并将多付转入预存" : "保存追加收费并登记收款"}</button>
      </form>}
      <button type="button" className="secondary" aria-expanded={open === "cost"} onClick={() => toggle("cost")}>+ 登记公司成本支出</button>
      {open === "cost" && <CostBatchForm today={today} busy={busy} orderItems={orderItems} onSave={(rows, done) => {
        const message = `已登记 ${rows.length} 笔公司成本`;
        const finish = () => { done(); setOpen(""); };
        if (demo) {
          addDemoCosts(data.order.order_ref, rows);
          finish(); toast.success(message); return;
        }
        void action(async () => {
          await api.orderAction(data.order.id, "expenses/batch", { rows: rows.map(row => ({ ...row, label: costCategoryLabel(row.category) })) });
          finish();
        }, message);
      }} />}
      {!demo && <button type="button" className="secondary" aria-expanded={open === "gift"} onClick={() => { setGiftDate(today); toggle("gift"); }}>+ 登记赠品（出库计毛利）</button>}
      {open === "gift" && !demo && <form className="cs-gift-form" onSubmit={event => {
        event.preventDefault();
        if (!giftId || !Number.isInteger(parsedGiftQty) || parsedGiftQty <= 0) return;
        void action(async () => {
          await api.addOrderGift(data.order.id, { giftId, qty: parsedGiftQty, businessDate: giftDate });
          const inv = await api.giftInventory();
          setGiftInventory(inv.items ?? []);
          setGiftQty("1");
          setOpen("");
        }, "随单赠品已登记出库并计入订单毛利成本");
      }}>
        <div className="as-grid">
          <Row label="选择库存赠品"><select required value={giftId} onChange={event => setGiftId(event.target.value)}><option value="">请选择赠品</option>{giftInventory.map(item => <option key={item.id} value={item.id} disabled={item.stockQty <= 0}>{item.name}（余 {item.stockQty} 件 · ¥{item.unitCost}/件）</option>)}</select></Row>
          <Row label="赠送数量"><input required className="as-num" type="number" min={1} max={selectedGift ? Math.max(1, selectedGift.stockQty) : 999} value={giftQty} onChange={event => setGiftQty(event.target.value)} /></Row>
          <Row label="登记日期"><input required className="as-num" type="date" min={data.order.business_date} max={today} value={giftDate} onChange={event => setGiftDate(event.target.value)} /></Row>
          <Row label="客户售价"><input readOnly className="as-num" value="¥0.00（免费赠品）" /></Row>
        </div>
        <p className="as-hint pay-num">口径 2：本笔出库成本 {formatCents(estGiftCostCents)}，仅扣减本单毛利、不重复计营运费用。</p>
        <button disabled={busy || !giftId || !selectedGift || selectedGift.stockQty < parsedGiftQty}>{busy ? "登记中…" : "确认登记随单赠品"}</button>
      </form>}
      <button type="button" className="secondary" aria-expanded={open === "ship"} onClick={() => toggle("ship")}>登记 / 更新发货日期</button>
      {open === "ship" && <form className="as-ship" onSubmit={saveShip}>
        <Row label="发货日期"><input required className="as-num" type="date" min={data.order.business_date} max={today} value={shipDate} onChange={event => setShipDate(event.target.value)} /></Row>
        <ShippingProofEditor shots={shipShots} disabled={busy} onAdd={files => void changeShipFiles(files)} onRemove={removeShip} onReplace={(id, file) => void changeShipFiles([file], id)} onOpen={setShipView} />
        {shipError && <p className="error" role="alert">{shipError}</p>}
        <button type="button" disabled={busy} onClick={event => { const form = event.currentTarget.form; if (form?.reportValidity()) void saveShip({ preventDefault() {} } as FormEvent); }}>{busy ? "保存中…" : "保存"}</button>
      </form>}
    </div>}
      <ShippingProofViewer shots={shipShots} index={shipView} onClose={() => setShipView(-1)} onIndex={setShipView} />
  </section>;
}
