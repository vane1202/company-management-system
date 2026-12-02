import { useEffect, useMemo, useState } from "react";
import { readShippingFiles, releaseShippingShot, ShippingProofEditor, ShippingProofViewer, type ShippingShot } from "./ShippingProofs";
import { dataUrl } from "./demo/shippingProofStore";
import { cents, money } from "./commerceUi";
import type { Currency } from "./api";

export type MergeShipCandidate = {
  id: string;
  orderRef: string;
  businessDate: string;
  amount: string;
  customerCurrency?: Currency;
  statusLabel?: string;
};

export function selectPrimaryCandidate(candidates: MergeShipCandidate[]): MergeShipCandidate | null {
  if (!candidates.length) return null;
  return candidates.slice().sort((a, b) => {
    const byDate = b.businessDate.localeCompare(a.businessDate);
    if (byDate !== 0) return byDate;
    return b.orderRef.localeCompare(a.orderRef);
  })[0];
}

export function MergeShipDrawer({
  open,
  customerName,
  orders,
  today,
  busy = false,
  onClose,
  onSubmit
}: {
  open: boolean;
  customerName: string;
  orders: MergeShipCandidate[];
  today: string;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    orderIds: string[];
    shipDate: string;
    freightAmount: string;
    proofs: { id: string; name: string; url: string }[];
  }) => Promise<void> | void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shipDate, setShipDate] = useState(today);
  const [freight, setFreight] = useState("0.00");
  const [shots, setShots] = useState<ShippingShot[]>([]);
  const [shotIdx, setShotIdx] = useState(-1);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(orders.map(o => o.id));
    setShipDate(today);
    setFreight("0.00");
    setError("");
    setShotIdx(-1);
    setShots(prev => {
      prev.forEach(releaseShippingShot);
      return [];
    });
  }, [open, orders, today]);

  useEffect(() => () => {
    shots.forEach(releaseShippingShot);
  }, [shots]);

  const selectedOrders = useMemo(
    () => orders.filter(o => selectedIds.includes(o.id)),
    [orders, selectedIds]
  );

  const primaryOrder = useMemo(() => selectPrimaryCandidate(selectedOrders), [selectedOrders]);
  const latestOrderDate = useMemo(
    () => selectedOrders.map(o => o.businessDate).sort().at(-1) ?? "",
    [selectedOrders]
  );

  if (!open) return null;

  const toggleOrder = (id: string) => {
    setError("");
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const handleAddFiles = async (files: FileList | File[]) => {
    setError("");
    const result = await readShippingFiles(files);
    if (result.error) {
      setError(result.error);
      return;
    }
    setShots(prev => {
      const available = Math.max(0, 3 - prev.length);
      const added = result.shots.slice(0, available);
      result.shots.slice(available).forEach(releaseShippingShot);
      return [...prev, ...added];
    });
  };

  const handleReplaceFile = async (id: string, file: File) => {
    setError("");
    const result = await readShippingFiles([file]);
    if (result.error) {
      setError(result.error);
      return;
    }
    const nextShot = result.shots[0];
    if (!nextShot) return;
    setShots(prev => prev.map(item => {
      if (item.id !== id) return item;
      releaseShippingShot(item);
      return nextShot;
    }));
  };

  const handleRemoveShot = (id: string) => {
    setShots(prev => prev.filter(item => {
      if (item.id === id) {
        releaseShippingShot(item);
        return false;
      }
      return true;
    }));
  };

  const freightCents = cents(freight.trim() || "0");
  const freightDisplay = freightCents !== null ? money(freightCents) : "0.00";
  const effectiveShipMonth = (shipDate || today).slice(0, 7);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    if (selectedOrders.length < 2) {
      setError("合并发货至少需要勾选 2 笔未发货订单");
      return;
    }
    if (!shipDate || shipDate > today) {
      setError("请选择有效的实际发货日期（不能晚于今日）");
      return;
    }
    if (latestOrderDate && shipDate < latestOrderDate) {
      setError(`实际发货日期不能早于所选订单的最晚开单日（${latestOrderDate}）`);
      return;
    }
    if (freightCents === null) {
      setError("请填写正确的公用运费金额（最多两位小数，可填 0.00）");
      return;
    }
    if (shots.length < 1 || shots.length > 3) {
      setError("合并发货请上传 1 至 3 张快递记录截图");
      return;
    }
    setSubmitting(true);
    try {
      const serializedProofs = await Promise.all(
        shots.map(async shot => ({
          id: shot.id,
          name: shot.name,
          url: shot.file ? await dataUrl(shot.file) : shot.src
        }))
      );
      await onSubmit({
        orderIds: selectedOrders.map(o => o.id),
        shipDate,
        freightAmount: freightDisplay,
        proofs: serializedProofs
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "合并发货失败");
    } finally {
      setSubmitting(false);
    }
  };

  const working = busy || submitting;

  return (
    <div className="cs-ms-backdrop" role="presentation" onClick={event => { if (event.target === event.currentTarget && !working) onClose(); }}>
      <aside className="cs-ms-drawer" role="dialog" aria-modal="true" aria-labelledby="cs-ms-title">
        <header className="cs-ms-head">
          <div>
            <h3 id="cs-ms-title">多笔订单合并发货</h3>
            <p className="cs-ms-sub">{customerName} · 同一快递跨月集中发出，仅计一次发货月运费</p>
          </div>
          <button type="button" className="text-action" disabled={working} onClick={onClose}>关闭</button>
        </header>

        <form className="cs-merge-ship-form" onSubmit={e => void handleSubmit(e)}>
          <div className="cs-ms-body">
            <div className="cs-ms-section">
              <div className="cs-ms-section-head">
                <strong>选择待合并订单（已选 {selectedOrders.length} / {orders.length} 笔）</strong>
                <span className="cs-ms-hint">至少勾选 2 笔</span>
              </div>
              <div className="cs-ms-order-list">
                {orders.map(item => {
                  const checked = selectedIds.includes(item.id);
                  const isPri = checked && primaryOrder?.id === item.id;
                  return (
                    <label key={item.id} className={`cs-ms-order-row ${checked ? "is-checked" : ""}`}>
                      <input type="checkbox" checked={checked} disabled={working} onChange={() => toggleOrder(item.id)} />
                      <span className="cs-ms-order-main">
                        <span className="cs-ms-order-top">
                          <strong className="pay-num">{item.orderRef}</strong>
                          {isPri && <span className="cs-ms-primary-pill">自动主单 · 承担运费</span>}
                          {checked && !isPri && <span className="cs-ms-secondary-pill">从单 · ¥0.00</span>}
                        </span>
                        <small className="pay-num">开单日 {item.businessDate} · 应收 ¥{item.amount}{item.statusLabel ? ` · ${item.statusLabel}` : ""}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {primaryOrder && (
              <div className="cs-ms-rule-callout">
                <strong>跨月运费防错归属</strong>
                <p>
                  系统已自动选中最新开单主单 <strong className="pay-num">{primaryOrder.orderRef}</strong>（{primaryOrder.businessDate}）：
                  公用运费 <strong className="pay-num">¥{freightDisplay}</strong> 将按发货日期归入{" "}
                  <strong className="pay-num">{effectiveShipMonth}</strong> 月，其余{" "}
                  <span className="pay-num">{Math.max(0, selectedOrders.length - 1)}</span> 笔从单仅标记同步发出、不重复计费。
                </p>
              </div>
            )}

            <div className="cs-ms-grid">
              <label className="cs-ms-field">
                <span>实际发货日期</span>
                <input
                  required
                  type="date"
                  className="pay-num"
                  min={latestOrderDate || undefined}
                  max={today}
                  value={shipDate}
                  disabled={working}
                  onChange={e => setShipDate(e.target.value)}
                />
              </label>
              <label className="cs-ms-field">
                <span>公用运费（元）</span>
                <input
                  required
                  type="text"
                  inputMode="decimal"
                  className="pay-num"
                  placeholder="0.00"
                  value={freight}
                  disabled={working}
                  onChange={e => setFreight(e.target.value)}
                />
              </label>
            </div>

            <div className="cs-ms-section">
              <div className="cs-ms-section-head">
                <strong>快递记录截图（必传 1–3 张）</strong>
                <span className="cs-ms-hint">共享关联至本批所有订单及库房待结账</span>
              </div>
              <ShippingProofEditor
                shots={shots}
                disabled={working}
                onAdd={files => void handleAddFiles(files)}
                onRemove={handleRemoveShot}
                onReplace={(id, file) => void handleReplaceFile(id, file)}
                onOpen={setShotIdx}
              />
            </div>

            {error && <p className="error cs-ms-error" role="alert">{error}</p>}
          </div>

          <footer className="cs-ms-foot">
            <button type="button" className="secondary" disabled={working} onClick={onClose}>取消</button>
            <button type="submit" disabled={working || selectedOrders.length < 2}>
              {working ? "提交合并发货…" : `确认合并发货（${selectedOrders.length} 单）`}
            </button>
          </footer>
        </form>
        <ShippingProofViewer shots={shots} index={shotIdx} onIndex={setShotIdx} onClose={() => setShotIdx(-1)} />
      </aside>
    </div>
  );
}
