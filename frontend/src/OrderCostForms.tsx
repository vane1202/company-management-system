import { useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "./Toast";
import type { ExpenseRecord } from "./api";
import { cents, displayExpenseName, expenseLabels, submissionKey } from "./commerceUi";
import { yuan } from "./dashboardDisplay";
import "./order-cost-forms.css";

export type OrderItemOption = { id: string; label: string; material_ref?: string; kind?: string };
export type CostFields = { category: string; amountCny: string; counterparty: string; businessDate: string; itemId?: string };
export type CostDraft = CostFields & { requestKey: string };
export type CostChange = { type: "edit"; fields: CostFields; reason: string } | { type: "void"; reason: string };
type DraftLine = Omit<CostDraft, "businessDate">;
const costCategories = ["design", "labor", "sourcing", "shipping", "certificate", "box", "other"] as const;
const costLabels: Record<string, string> = {
  ...expenseLabels, design: "雕刻加工费", labor: "镶嵌加工费", box: "包装辅料", other: "其他"
};
export const costCategoryLabel = (category: string) => costLabels[category];
const amountOnly = (category: string) => category === "shipping" || category === "certificate";
const newLine = (category: string): DraftLine => ({
  category, amountCny: "", counterparty: "", itemId: "", requestKey: submissionKey()({ category })
});
const validAmount = (value: string) => /^[0-9]{1,12}(\.[0-9]{1,2})?$/.test(value.trim()) && (cents(value.trim()) ?? 0n) > 0n;
const clean = (fields: CostFields): CostFields => ({
  ...fields,
  amountCny: fields.amountCny.trim(),
  counterparty: fields.counterparty.trim(),
  ...(fields.itemId ? { itemId: fields.itemId } : {})
});

function CostField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="row">{label}{children}</label>;
}

function itemOptionLabel(item: OrderItemOption) {
  const ref = item.material_ref ? ` · ${item.material_ref}` : "";
  return `${item.label}${ref}`;
}

export function CostBatchForm({ today, busy, orderItems, onSave }: {
  today: string;
  busy?: boolean;
  orderItems?: OrderItemOption[];
  onSave: (rows: CostDraft[], done: () => void) => void;
}) {
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState<DraftLine[]>([]);
  const [validated, setValidated] = useState(false);
  const itemsList = orderItems ?? [];
  const showItemPicker = itemsList.length > 1;
  const displayRows = [...rows.filter(row => amountOnly(row.category)), ...rows.filter(row => !amountOnly(row.category))];
  const total = rows.reduce((sum, row) => sum + (validAmount(row.amountCny) ? cents(row.amountCny.trim())! : 0n), 0n);
  const update = (id: string, change: Partial<DraftLine>) => setRows(current => current.map(row => row.requestKey === id ? { ...row, ...change } : row));
  return <form className="as-cost-form" onSubmit={event => {
    event.preventDefault();
    setValidated(true);
    if (busy || !rows.length || rows.some(row => !validAmount(row.amountCny))) return;
    onSave(rows.map(row => ({ ...row, ...clean({ ...row, businessDate: date }) })), () => {
      setRows([]);
      setValidated(false);
    });
  }}>
    <fieldset disabled={busy} className="as-cost-fields">
      <CostField label="发生日期"><input type="date" required max={today} value={date} onChange={e => setDate(e.target.value)} /></CostField>
      <div className="as-cost-pills" role="group" aria-label="费用类别，可多选">
        {costCategories.map(category => {
          const selected = rows.some(row => row.category === category);
          return <button key={category} type="button" className="secondary" aria-pressed={selected}
            disabled={!selected && rows.length >= 30}
            onClick={() => setRows(current => selected ? current.filter(row => row.category !== category) : [...current, newLine(category)])}>{costCategoryLabel(category)}</button>;
        })}
      </div>
      <div className="as-cost-grid">{displayRows.map((row, index) => {
        const invalid = validated && !validAmount(row.amountCny);
        const compact = amountOnly(row.category);
        return <div className={compact ? "as-cost-row is-amount-only" : "as-cost-row"} data-invalid={invalid || undefined} key={row.requestKey}>
          <div className="as-line-top"><strong>{costCategoryLabel(row.category)} · 第 {index + 1} 笔</strong>
            <div className="as-cost-pills">
              <button type="button" className="text-action" disabled={rows.length >= 30} onClick={() => {
                const next = newLine(row.category);
                setRows(current => current.flatMap(item => item.requestKey === row.requestKey ? [item, next] : [item]));
              }}>+ 同类加一笔</button>
              <button type="button" className="text-action" onClick={() => setRows(current => current.filter(item => item.requestKey !== row.requestKey))}>✕ 移除</button>
            </div>
          </div>
          <div className="as-grid">
            <CostField label="支出金额 (¥)"><input inputMode="decimal" aria-invalid={invalid || undefined} value={row.amountCny} onChange={e => update(row.requestKey, { amountCny: e.target.value })} /></CostField>
            {!compact && <CostField label="供货 / 服务方（选填）"><input maxLength={128} value={row.counterparty} onChange={e => update(row.requestKey, { counterparty: e.target.value })} /></CostField>}
            {showItemPicker && !compact && (
              <CostField label="关联商品（选填）">
                <select aria-label="关联商品" value={row.itemId ?? ""} onChange={e => update(row.requestKey, { itemId: e.target.value })}>
                  <option value="">整笔订单</option>
                  {itemsList.map(item => (
                    <option key={item.id} value={item.id}>{itemOptionLabel(item)}</option>
                  ))}
                </select>
              </CostField>
            )}
          </div>
          {invalid && <small className="error" role="alert">请填写大于 0、最多两位小数的金额。</small>}
        </div>;
      })}</div>
      <div className="as-line-top as-cost-total"><strong>本次 {rows.length} 笔 · 合计 {yuan(`${total / 100n}.${String(total % 100n).padStart(2,"0")}`)}</strong>
        <button disabled={!rows.length}>{busy ? "保存中…" : `保存全部（${rows.length} 笔）`}</button>
      </div>
    </fieldset>
  </form>;
}

export function CostRecordRow({ row, today, busy, canEdit, orderItems, onChange }: {
  row: ExpenseRecord; today: string; busy?: boolean; canEdit: boolean;
  orderItems?: OrderItemOption[];
  onChange: (change: CostChange, done: () => void) => void;
}) {
  const [draft, setDraft] = useState<CostFields | null>(null);
  const [reason, setReason] = useState("");
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [error, setError] = useState("");
  const itemsList = orderItems ?? [];
  const linkedItem = row.item_id ? itemsList.find(item => item.id === row.item_id) : undefined;
  const effectiveLock = row.lock_reason || (row.category === "gift" ? "随单赠品成本请在赠品区作废" : "");
  function open() {
    if (effectiveLock) { toast.error(effectiveLock); return; }
    setDraft(draft ? null : {
      category: row.category,
      amountCny: row.amount_cny,
      businessDate: row.business_date.slice(0, 10),
      counterparty: row.counterparty ?? "",
      itemId: row.item_id ?? ""
    });
    setReason(""); setConfirmVoid(false); setError("");
  }
  const close = () => { setDraft(null); setConfirmVoid(false); };
  return <article className={row.voided_at ? "as-line is-void" : "as-line"}>
    <div className="as-line-top">
      <span>
        <em className={row.category === "gift" ? "as-tag is-gift" : "as-tag is-cost"}>{row.category === "gift" ? "赠品" : "成本"}</em>
        {row.category === "sourcing" ? expenseLabels.sourcing : displayExpenseName(row.label || expenseLabels[row.category] || row.category)}
        {linkedItem && <span className="cs-item-link-chip">{itemOptionLabel(linkedItem)}</span>}
      </span>
      <b>{yuan(row.amount_cny)}</b>
    </div>
    <div className="as-line-sub">
      <small className="as-num">
        {row.business_date.slice(0, 10)} · {row.counterparty || (row.category === "gift" ? "赠品库存出库" : "供货方待补")}
        {row.voided_at ? ` · 已作废：${row.void_reason || ""}` : ""}
      </small>
      {canEdit && !row.voided_at && row.category !== "gift" && (
        <button type="button" className="secondary" disabled={busy} aria-expanded={!!draft} onClick={open}>纠错</button>
      )}
    </div>
    {draft && canEdit && !row.voided_at && <form className="as-cost-form as-cost-row" onSubmit={e => {
      e.preventDefault();
      if (busy || confirmVoid) return;
      if (!validAmount(draft.amountCny)) { setError("请填写大于 0、最多两位小数的金额。"); return; }
      onChange({ type: "edit", fields: clean(draft), reason: reason.trim() }, close);
    }}>
      <fieldset disabled={busy} className="as-cost-fields">
        <div className="as-cost-origin">
          原金额 <strong>{yuan(row.amount_cny)}</strong> · 发生日期 <strong>{row.business_date.slice(0, 10)}</strong>
        </div>
        {!confirmVoid && <div className="as-grid">
          <CostField label="费用类别"><select value={draft.category} onChange={e => {
            const category = e.target.value;
            setDraft({ ...draft, category, counterparty: amountOnly(category)
              ? (category === row.category ? row.counterparty ?? "" : "") : draft.counterparty });
          }}>
            {!expenseLabels[row.category] && <option value={row.category}>{displayExpenseName(row.label)}</option>}
            {Object.entries(costLabels).filter(([v]) => v !== "gift").map(([value,label]) => <option key={value} value={value}>{value === row.category && row.label && value !== "sourcing" ? displayExpenseName(row.label) : label}</option>)}
          </select></CostField>
          <CostField label="发生日期"><input required type="date" max={today} value={draft.businessDate} onChange={e => setDraft({ ...draft, businessDate: e.target.value })} /></CostField>
          <CostField label="支出金额 (¥)"><input inputMode="decimal" aria-invalid={!!error || undefined} value={draft.amountCny} onChange={e => { setError(""); setDraft({ ...draft, amountCny: e.target.value }); }} /></CostField>
          {!amountOnly(draft.category) && <CostField label="供货 / 服务方（选填）"><input maxLength={128} value={draft.counterparty} onChange={e => setDraft({ ...draft, counterparty: e.target.value })} /></CostField>}
          {itemsList.length > 1 && !amountOnly(draft.category) && (
            <CostField label="关联商品（选填）">
              <select aria-label="关联商品" value={draft.itemId ?? ""} onChange={e => setDraft({ ...draft, itemId: e.target.value })}>
                <option value="">整笔订单</option>
                {itemsList.map(item => (
                  <option key={item.id} value={item.id}>{itemOptionLabel(item)}</option>
                ))}
              </select>
            </CostField>
          )}
        </div>}
        <CostField label={confirmVoid ? "作废原因（必填）" : "纠错原因（选填）"}><input maxLength={500} value={reason} onChange={e => setReason(e.target.value)} /></CostField>
        {!confirmVoid && error && <p className="error" role="alert">{error}</p>}
        {confirmVoid && <p role="alert">确认作废这笔 {yuan(row.amount_cny)} 的支出？作废后将从成本合计扣除。</p>}
        <div className="actions">
          {confirmVoid ? <><button type="button" disabled={!reason.trim()} onClick={() => onChange({ type: "void", reason: reason.trim() }, close)}>确认作废</button>
            <button type="button" className="secondary" onClick={() => setConfirmVoid(false)}>返回编辑</button></> :
            <><button type="submit">保存修改</button><button type="button" className="secondary as-void-trigger" onClick={() => setConfirmVoid(true)}>作废该笔</button>
            <button type="button" className="secondary" onClick={close}>取消</button></>}
        </div>
      </fieldset>
    </form>}
  </article>;
}

const DEMO_COSTS_KEY = "cms-demo-order-costs-v1";
const demoCosts = new Map<string, ExpenseRecord[]>();
const listeners = new Set<() => void>();
const empty: ExpenseRecord[] = [];
let hydrated = false;

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = window.sessionStorage.getItem(DEMO_COSTS_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, ExpenseRecord[]>;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (Array.isArray(v)) demoCosts.set(k, v);
      }
    }
  } catch { /* ignore */ }
}

function persistDemoCosts() {
  if (typeof window === "undefined") return;
  try {
    const obj: Record<string, ExpenseRecord[]> = {};
    for (const [k, v] of demoCosts.entries()) {
      obj[k] = v;
    }
    window.sessionStorage.setItem(DEMO_COSTS_KEY, JSON.stringify(obj));
  } catch { /* ignore */ }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function readAllDemoCosts(): Record<string, ExpenseRecord[]> {
  ensureHydrated();
  const out: Record<string, ExpenseRecord[]> = {};
  for (const [k, v] of demoCosts.entries()) out[k] = v;
  return out;
}

export function useDemoCosts(orderRef: string) {
  ensureHydrated();
  return useSyncExternalStore(subscribe, () => {
    ensureHydrated();
    return demoCosts.get(orderRef) ?? empty;
  }, () => empty);
}

function setDemoCosts(orderRef: string, rows: ExpenseRecord[]) {
  ensureHydrated();
  demoCosts.set(orderRef, rows);
  persistDemoCosts();
  listeners.forEach(listener => listener());
}

export function addDemoCosts(orderRef: string, rows: CostDraft[]) {
  ensureHydrated();
  const current = demoCosts.get(orderRef) ?? empty;
  const added = rows.filter(row => !current.some(item => item.id === row.requestKey)).map(row => ({
    id: row.requestKey,
    category: row.category,
    label: costCategoryLabel(row.category),
    business_date: row.businessDate,
    amount_cny: row.amountCny,
    counterparty: row.counterparty,
    item_id: row.itemId || undefined,
    voided_at: null
  }));
  setDemoCosts(orderRef, [...current, ...added]);
}

export function changeDemoCost(orderRef: string, original: ExpenseRecord, change: CostChange) {
  ensureHydrated();
  const row = change.type === "void" ? { ...original, voided_at: new Date().toISOString(), void_reason: change.reason } : {
    ...original,
    label: change.fields.category === original.category ? original.label : costCategoryLabel(change.fields.category) || original.label,
    category: change.fields.category,
    business_date: change.fields.businessDate,
    counterparty: change.fields.counterparty,
    item_id: change.fields.itemId !== undefined ? (change.fields.itemId || undefined) : original.item_id,
    amount_cny: change.fields.amountCny
  };
  setDemoCosts(orderRef, [...(demoCosts.get(orderRef) ?? empty).filter(item => item.id !== row.id), row]);
}

export function upsertDemoBatchFreight(orderRef: string, entry: {
  id: string;
  businessDate: string;
  amountCny: string;
  label: string;
  note?: string;
}) {
  ensureHydrated();
  const current = (demoCosts.get(orderRef) ?? empty).filter(item => item.id !== entry.id);
  const record: ExpenseRecord = {
    id: entry.id,
    category: "shipping",
    label: entry.label,
    business_date: entry.businessDate,
    amount_cny: entry.amountCny,
    counterparty: "",
    note: entry.note ?? "",
    voided_at: null
  };
  setDemoCosts(orderRef, [...current, record]);
}

export function removeDemoBatchFreight(orderRef: string, expenseId: string, voidReason?: string) {
  ensureHydrated();
  const current = demoCosts.get(orderRef) ?? empty;
  if (!current.some(item => item.id === expenseId)) return;
  if (voidReason) {
    setDemoCosts(orderRef, current.map(item => item.id === expenseId ? { ...item, voided_at: new Date().toISOString(), void_reason: voidReason } : item));
  } else {
    setDemoCosts(orderRef, current.filter(item => item.id !== expenseId));
  }
}
