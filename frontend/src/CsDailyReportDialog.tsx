import { useEffect, useRef, useState } from "react";
import { DashboardIcon } from "./DashboardIcon";
import { toErrorMessage } from "./errors";
import { toast } from "./Toast";
import "./cs-daily-report.css";

type Props = {
  kind: "fans" | "orders" | "editor";
  today: string;
  initialDate?: string;
  buttonLabel?: string;
  openRequestTick?: number;
  generate: (date: string, includeCosts: boolean) => string | Promise<string>;
};

const REPORT_LABELS: Record<Props["kind"], string> = {
  fans: "加粉日报",
  orders: "开单日报",
  editor: "拍剪日报",
};

export async function copyReportText(
  text: string,
  fallbackField?: HTMLTextAreaElement | null
): Promise<boolean> {
  if (!text) return false;
  try {
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (fallbackField?.isConnected) {
      try {
        fallbackField.focus();
        fallbackField.select();
        fallbackField.setSelectionRange(0, fallbackField.value.length);
        return document.execCommand("copy");
      } catch {
        return false;
      }
    }
    if (typeof document === "undefined" || !document.body) return false;
    const temp = document.createElement("textarea");
    temp.value = text;
    temp.setAttribute("readonly", "true");
    temp.style.position = "fixed";
    temp.style.top = "-9999px";
    temp.style.left = "-9999px";
    temp.style.opacity = "0";
    temp.style.fontSize = "16px";
    document.body.appendChild(temp);
    try {
      temp.focus();
      temp.select();
      temp.setSelectionRange(0, text.length);
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      temp.remove();
    }
  }
}

export function CsDailyReportButton(props: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = REPORT_LABELS[props.kind];
  const openTick = props.openRequestTick ?? 0;

  useEffect(() => {
    if (openTick > 0) setOpen(true);
  }, [openTick]);

  return <>
    <button ref={trigger} type="button" className="secondary cs-daily-report-trigger"
      aria-label={`生成今日${label}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <DashboardIcon name="teamReimbursements" />
      <span>{props.buttonLabel ?? <><span className="cs-daily-report-kind">{label.slice(0, 2)}</span>日报</>}</span>
    </button>
    {open && <ReportDialog {...props} onClose={() => { setOpen(false); trigger.current?.focus(); }} />}
  </>;
}

function ReportDialog({ kind, today, initialDate, generate, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const loader = useRef(generate);
  loader.current = generate;
  const [date, setDate] = useState(initialDate && initialDate <= today ? initialDate : today);
  const [includeCosts, setIncludeCosts] = useState(true);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const title = REPORT_LABELS[kind];

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  useEffect(() => {
    let active = true;
    setReport("");
    setCopied(false);
    setError("");
    if (!date || date > today) {
      setLoading(false);
      setError("请选择今天或更早的业务日期。");
      return;
    }
    setLoading(true);
    Promise.resolve().then(() => loader.current(date, includeCosts)).then(text => {
      if (active) setReport(text);
    }).catch(cause => {
      if (active) setError(toErrorMessage(cause, "日报生成失败，请重试"));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [date, includeCosts, revision, today]);

  async function copy() {
    const ok = await copyReportText(report, textarea.current);
    if (ok) {
      toast.success("日报已复制，可粘贴到微信群");
      setCopied(true);
      setError("");
    } else {
      toast.error("自动复制未成功，请长按已选中的日报文字复制");
      setError("自动复制未成功，请长按已选中的日报文字复制。");
    }
  }

  return <dialog ref={dialog} className="cs-daily-report" aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="cs-daily-report-head"><h2>{title}</h2><button type="button" className="secondary" onClick={onClose}>关闭</button></div>
    <div className="cs-daily-report-fields">
      <label>业务日期<input type="date" value={date} max={today} onChange={event => setDate(event.target.value)} /></label>
      {kind === "orders" && <label className="cs-daily-report-check"><input type="checkbox" checked={includeCosts}
        onChange={event => setIncludeCosts(event.target.checked)} />附带逐项成本与成本合计</label>}
    </div>
    {loading && <p role="status">正在生成日报…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {copied && <p role="status">日报已复制，可粘贴到微信群</p>}
    <label className="cs-daily-report-preview">日报正文（可编辑）
      <textarea rows={12} ref={textarea} value={report} onChange={event => { setReport(event.target.value); setCopied(false); }}
        disabled={loading || (!report && Boolean(error))} spellCheck={false} />
    </label>
    <footer className="cs-daily-report-actions">
      <button type="button" className="secondary" disabled={loading || !date} onClick={() => setRevision(value => value + 1)}>↻ 重新按系统生成</button>
      <button type="button" disabled={loading || !report.trim()} onClick={() => void copy()}>一键复制发微信群</button>
    </footer>
  </dialog>;
}
