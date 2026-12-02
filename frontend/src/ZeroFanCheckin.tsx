import { useRef, useState, type ReactNode } from "react";
import { toErrorMessage } from "./errors";
import { toast } from "./Toast";

export function ZeroFanCheckin({ available, checked, onChange, children }: {
  available: boolean;
  checked: boolean;
  onChange: (checked: boolean) => Promise<boolean> | boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const [action, setAction] = useState<"checkin" | "withdraw">("checkin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const withdrawing = action === "withdraw";

  function open(next: typeof action) {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAction(next);
    setError("");
    dialog.current?.showModal();
  }

  function restoreFocus() {
    const opener = openerRef.current;
    if (opener && opener.isConnected) {
      window.requestAnimationFrame(() => opener.focus());
    }
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const checkedNow = await onChange(!withdrawing);
      dialog.current?.close();
      toast.success(withdrawing ? "已撤回今日 0 粉打卡" : checkedNow
        ? "已记录今日零进粉打卡"
        : "今日已有客户线索登记，无需零进粉打卡");
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="cs-split-actions">
      {children}
      {available && (checked
        ? <span className="cs-quiet-btn">今日已打卡</span>
        : <button type="button" className="secondary" onClick={() => open("checkin")}>今日 0 粉打卡</button>)}
    </div>
    {available && checked && <div className="zero-fan-notice">
      <span role="status">已记录今日零进粉打卡，加粉日报将同步显示已报</span>
      <button type="button" className="secondary" onClick={() => open("withdraw")}>撤回打卡</button>
    </div>}
    <dialog ref={dialog} className="zero-fan-confirm" aria-labelledby="zero-fan-title" aria-describedby="zero-fan-description"
      onCancel={event => { if (busy) event.preventDefault(); }} onClose={restoreFocus}>
      <h3 id="zero-fan-title">{withdrawing ? "确认撤回今日 0 粉打卡？" : "确认今日零进粉打卡？"}</h3>
      <p id="zero-fan-description">{withdrawing ? "撤回后，若今日仍无客资登记，加粉日报将恢复为未报。" : "确认后加粉日报将同步标记今日已报（0 粉）；若误触或后续有新进粉，当日可随时撤回。"}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="zero-fan-confirm-actions">
        <button type="button" className="secondary" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
        <button type="button" disabled={busy} onClick={() => void confirm()}>{busy ? "处理中…" : withdrawing ? "确认撤回" : "确认打卡"}</button>
      </div>
    </dialog>
  </>;
}
