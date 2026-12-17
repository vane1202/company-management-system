import { useEffect, useMemo, useState } from "react";
import { toast } from "../Toast";
import type { BossPriorityData } from "./BossPriority";
import {
  copyToClipboard,
  formatBossWechatBriefing,
  type EvaluatedBossAlert,
  type WechatBriefTemplate
} from "./bossPhase3";

const TEMPLATE_LABELS: { key: WechatBriefTemplate; label: string }[] = [
  { key: "full", label: "晚间经营日报" },
  { key: "brief", label: "极简核心版" },
  { key: "action", label: "异常催办版" }
];

export function BossWechatBriefModal({
  open,
  priorityData,
  period,
  scopeLabel,
  cashReceived,
  cashPending,
  cashUnpaid,
  evaluatedAlerts,
  onClose
}: {
  open: boolean;
  priorityData: BossPriorityData | null;
  period: { from: string; to: string };
  scopeLabel: string;
  cashReceived: string;
  cashPending: string;
  cashUnpaid: string;
  evaluatedAlerts: EvaluatedBossAlert[];
  onClose: () => void;
}) {
  const [template, setTemplate] = useState<WechatBriefTemplate>("full");
  const [includeTeams, setIncludeTeams] = useState(true);
  const [includeAlerts, setIncludeAlerts] = useState(true);
  const [maskProfit, setMaskProfit] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const previewText = useMemo(
    () =>
      formatBossWechatBriefing({
        template,
        priorityData,
        period,
        scopeLabel,
        cashReceived,
        cashPending,
        cashUnpaid,
        evaluatedAlerts,
        includeTeams,
        includeAlerts,
        maskProfit
      }),
    [
      template,
      priorityData,
      period,
      scopeLabel,
      cashReceived,
      cashPending,
      cashUnpaid,
      evaluatedAlerts,
      includeTeams,
      includeAlerts,
      maskProfit
    ]
  );

  if (!open) return null;

  async function handleCopy() {
    const ok = await copyToClipboard(previewText);
    if (ok) toast.success("已复制经营简报，可直接粘贴到微信");
    else toast.error("复制失败，请手动全选下方内容复制");
  }

  return (
    <div
      className="bp-overlay is-center"
      role="dialog"
      aria-modal="true"
      aria-label="生成经营简报发微信"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bp-sheet is-modal">
        <div className="bp-sheet-handle" aria-hidden="true" />
        <header className="bp-sheet-head">
          <div className="bp-sheet-title-wrap">
            <div className="bp-sheet-title-row">
              <h3>一键生成经营简报发微信</h3>
              <span className="bp-scope-badge is-company">{scopeLabel}</span>
            </div>
          </div>
          <button
            type="button"
            className="bp-sheet-close"
            aria-label="关闭简报弹窗"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="bp-sheet-body">
          <div className="bp-filter-pills" role="group" aria-label="简报模板">
            {TEMPLATE_LABELS.map((opt) => (
              <button
                type="button"
                key={opt.key}
                aria-pressed={template === opt.key}
                onClick={() => setTemplate(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="bp-check-group">
            <label className="bp-check-row">
              <input
                type="checkbox"
                checked={includeTeams}
                onChange={(e) => setIncludeTeams(e.target.checked)}
              />
              <span>包含各客服小组对比</span>
            </label>
            <label className="bp-check-row">
              <input
                type="checkbox"
                checked={includeAlerts}
                onChange={(e) => setIncludeAlerts(e.target.checked)}
              />
              <span>包含异常预警与待办</span>
            </label>
            <label className="bp-check-row">
              <input
                type="checkbox"
                checked={maskProfit}
                onChange={(e) => setMaskProfit(e.target.checked)}
              />
              <span>隐藏料本与净利（业务群脱敏版）</span>
            </label>
          </div>

          <pre className="bp-wechat-preview">{previewText}</pre>
        </div>

        <footer className="bp-sheet-foot">
          <div className="bp-sheet-foot-actions">
            <button type="button" className="primary" onClick={() => void handleCopy()}>
              一键复制到剪贴板
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              关闭
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
