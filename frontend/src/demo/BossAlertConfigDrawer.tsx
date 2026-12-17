import { useEffect, useMemo, useState } from "react";
import { requestInner } from "../api";
import { toast } from "../Toast";
import type { BossPriorityData } from "./BossPriority";
import type { DayDetailTab, DayOrderFilter } from "./BossDayDetailDrawer";
import {
  bossAlertsApi,
  evaluateBossAlerts,
  formatBossWechatBriefing,
  type BossAlertConfig,
  type BossAlertRuleKey,
  type WechatBriefTemplate
} from "./bossPhase3";

type RuleMeta = {
  key: BossAlertRuleKey;
  title: string;
  desc: string;
  unit: string;
  step: number;
};

const RULE_METAS: RuleMeta[] = [
  {
    key: "feeRate",
    title: "单日投流费比上限",
    desc: "任一日投流折合人民币占当日有效业绩超过该比例即触发告警",
    unit: "%",
    step: 0.5
  },
  {
    key: "minMargin",
    title: "单日经营毛利率下限",
    desc: "任一日综合毛利率低于该下限即提示排查低毛利或料本漏录",
    unit: "%",
    step: 0.5
  },
  {
    key: "missingCost",
    title: "待补本价订单堆积",
    desc: "所选周期内缺失料子本价的有效订单达到该单数即提醒库房补价",
    unit: "单",
    step: 1
  },
  {
    key: "pendingPay",
    title: "财务待确认收款积压",
    desc: "待财务核认的客户收款笔数达到该阈值即提醒财务及时核对",
    unit: "笔",
    step: 1
  }
];

function cloneAlertConfig(src: BossAlertConfig): BossAlertConfig {
  return {
    version: src.version,
    rules: {
      feeRate: { ...src.rules.feeRate },
      minMargin: { ...src.rules.minMargin },
      missingCost: { ...src.rules.missingCost },
      pendingPay: { ...src.rules.pendingPay }
    },
    schedule: { ...src.schedule },
    hasWebhook: src.hasWebhook,
    webhookProvider: src.webhookProvider,
    maskedWebhookUrl: src.maskedWebhookUrl
  };
}

export function BossAlertConfigDrawer({
  open,
  config,
  priorityData,
  period,
  scopeLabel,
  cashReceived,
  cashPending,
  cashUnpaid,
  onSaved,
  onJumpDay,
  onClose
}: {
  open: boolean;
  config: BossAlertConfig;
  priorityData: BossPriorityData | null;
  period: { from: string; to: string };
  scopeLabel: string;
  cashReceived: string;
  cashPending: string;
  cashUnpaid: string;
  onSaved: (next: BossAlertConfig) => void;
  onJumpDay?: (date: string, tab: DayDetailTab, filter: DayOrderFilter) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"rules" | "schedule">("rules");
  const [draft, setDraft] = useState<BossAlertConfig>(() => cloneAlertConfig(config));
  const [webhookInput, setWebhookInput] = useState("");
  const [clearWebhook, setClearWebhook] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [testMessage, setTestMessage] = useState("");

  useEffect(() => {
    if (open) {
      setDraft(cloneAlertConfig(config));
      setWebhookInput("");
      setClearWebhook(false);
      setError("");
      setTestMessage("");
    }
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const liveEval = useMemo(() => evaluateBossAlerts(draft, priorityData), [draft, priorityData]);

  const schedulePreviewText = useMemo(
    () =>
      formatBossWechatBriefing({
        template: draft.schedule.template,
        priorityData,
        period,
        scopeLabel,
        cashReceived,
        cashPending,
        cashUnpaid,
        evaluatedAlerts: liveEval.triggered,
        includeTeams: true,
        includeAlerts: true,
        maskProfit: false
      }),
    [
      draft.schedule.template,
      priorityData,
      period,
      scopeLabel,
      cashReceived,
      cashPending,
      cashUnpaid,
      liveEval.triggered
    ]
  );

  if (!open) return null;

  function updateRule(key: BossAlertRuleKey, patch: Partial<{ enabled: boolean; threshold: number }>) {
    setDraft((prev) => ({
      ...prev,
      rules: {
        ...prev.rules,
        [key]: { ...prev.rules[key], ...patch }
      }
    }));
  }

  async function handleTestSend(title: string, lines: string[]) {
    setTesting(true);
    setError("");
    setTestMessage("");
    try {
      const res = await requestInner<{ ok: boolean; simulated: boolean; message: string }>(
        `${bossAlertsApi}/test`,
        {
          method: "POST",
          body: JSON.stringify({ title, lines })
        }
      );
      setTestMessage(res.message);
      toast.success(res.message);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "测试推送失败";
      setError(msg);
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        version: config.version,
        rules: draft.rules,
        schedule: draft.schedule
      };
      if (clearWebhook) {
        payload.clearWebhook = true;
      } else if (webhookInput.trim()) {
        payload.webhookUrl = webhookInput.trim();
      }
      const saved = await requestInner<BossAlertConfig>(bossAlertsApi, {
        method: "PUT",
        body: JSON.stringify(payload)
      });
      onSaved(saved);
      toast.success("告警与推送配置已保存");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "配置保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="bp-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="异常告警与定时推送配置"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bp-sheet">
        <div className="bp-sheet-handle" aria-hidden="true" />
        <header className="bp-sheet-head">
          <div className="bp-sheet-title-wrap">
            <div className="bp-sheet-title-row">
              <h3>异常告警与定时推送配置</h3>
              <span className="bp-scope-badge is-company">全盘风控规则</span>
            </div>
          </div>
          <button
            type="button"
            className="bp-sheet-close"
            aria-label="关闭告警配置"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="bp-sheet-body">
          <div className="bp-drawer-tabs" role="tablist" aria-label="告警与推送分页">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rules"}
              onClick={() => setTab("rules")}
            >
              异常告警规则 ({liveEval.triggered.length} 触发)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "schedule"}
              onClick={() => setTab("schedule")}
            >
              定时经营简报推送
            </button>
          </div>

          {tab === "rules" && (
            <>
              <div className="bp-rule-list">
                {RULE_METAS.map((meta) => {
                  const rule = draft.rules[meta.key];
                  const status = liveEval.items.find((i) => i.key === meta.key);
                  return (
                    <div className="bp-rule-card" key={meta.key}>
                      <div className="bp-rule-main">
                        <div className="bp-rule-title-row">
                          <strong>{meta.title}</strong>
                          {status && (
                            <span
                              className={
                                "bp-badge " +
                                (!rule.enabled ? "is-muted" : status.triggered ? "is-danger" : "is-ok")
                              }
                            >
                              {!rule.enabled
                                ? "已关闭"
                                : status.triggered
                                  ? `已触发 · 当前 ${status.currentText}`
                                  : `正常 · 当前 ${status.currentText}`}
                            </span>
                          )}
                        </div>
                        <p className="bp-rule-desc">{meta.desc}</p>
                      </div>
                      <div className="bp-rule-controls">
                        <label className="bp-inline-toggle">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={(e) => updateRule(meta.key, { enabled: e.target.checked })}
                          />
                          <span>开启监控</span>
                        </label>
                        <div className="bp-rule-threshold">
                          <input
                            type="number"
                            min={0}
                            max={1000}
                            step={meta.step}
                            value={rule.threshold}
                            aria-label={`${meta.title}阈值`}
                            onChange={(e) => {
                              const next = Number(e.target.value);
                              if (Number.isFinite(next) && next >= 0 && next <= 1000) {
                                updateRule(meta.key, { threshold: next });
                              }
                            }}
                          />
                          <span>{meta.unit}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="bp-bot-preview">
                <div className="bp-bot-preview-head">
                  <strong>企微 / 飞书卡片实时预览</strong>
                  <button
                    type="button"
                    className="secondary"
                    disabled={testing}
                    onClick={() =>
                      void handleTestSend(
                        "翠管家 · 经营告警测试通知",
                        liveEval.triggered.length > 0
                          ? liveEval.triggered.map((a) => a.pillText)
                          : ["当前所有已启用经营阈值均处于正常区间。"]
                      )
                    }
                  >
                    {testing ? "发送中…" : "发送测试告警"}
                  </button>
                </div>
                {liveEval.triggered.length === 0 ? (
                  <p className="bp-bot-ok">当前所有已启用阈值均正常，未触发异常告警。</p>
                ) : (
                  <ul className="bp-bot-list">
                    {liveEval.triggered.map((a) => (
                      <li key={a.key}>
                        <span>{a.pillText}</span>
                        {onJumpDay && a.targetDate && (
                          <button
                            type="button"
                            className="bp-card-action-btn"
                            onClick={() => {
                              onJumpDay(a.targetDate!, a.targetTab, a.targetFilter ?? "all");
                              onClose();
                            }}
                          >
                            查看当日明细 ›
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {tab === "schedule" && (
            <>
              <label className="bp-check-row bp-schedule-switch">
                <input
                  type="checkbox"
                  checked={draft.schedule.enabled}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      schedule: { ...prev.schedule, enabled: e.target.checked }
                    }))
                  }
                />
                <span>开启每日定时推送简报</span>
              </label>

              <div className="bp-form-grid">
                <label className="bp-field">
                  <span>每日发送时间</span>
                  <select
                    value={draft.schedule.time}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        schedule: { ...prev.schedule, time: e.target.value }
                      }))
                    }
                  >
                    {["20:00", "21:00", "22:00", "22:30", "23:00"].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="bp-field">
                  <span>推送简报模板</span>
                  <select
                    value={draft.schedule.template}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        schedule: {
                          ...prev.schedule,
                          template: e.target.value as WechatBriefTemplate
                        }
                      }))
                    }
                  >
                    <option value="full">晚间经营日报</option>
                    <option value="brief">极简核心版</option>
                    <option value="action">异常催办版</option>
                  </select>
                </label>

                <label className="bp-field">
                  <span>推送群名称备注</span>
                  <input
                    type="text"
                    maxLength={48}
                    value={draft.schedule.channelLabel}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        schedule: { ...prev.schedule, channelLabel: e.target.value }
                      }))
                    }
                  />
                </label>

                <label className="bp-field bp-field-full">
                  <span>企业微信 / 飞书群机器人 Webhook 地址</span>
                  <input
                    type="url"
                    value={webhookInput}
                    placeholder={
                      draft.hasWebhook && !clearWebhook
                        ? `已绑定：${draft.maskedWebhookUrl}（留空保持不变）`
                        : "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..."
                    }
                    onChange={(e) => {
                      setWebhookInput(e.target.value);
                      if (e.target.value.trim()) setClearWebhook(false);
                    }}
                  />
                </label>
              </div>

              {draft.hasWebhook && !clearWebhook && (
                <div className="bp-webhook-bound">
                  <span>
                    已绑定{draft.webhookProvider === "wecom" ? "企业微信" : "飞书"}机器人：
                    <code>{draft.maskedWebhookUrl}</code>
                  </span>
                  <button
                    type="button"
                    className="bp-card-action-btn"
                    onClick={() => {
                      setClearWebhook(true);
                      setWebhookInput("");
                    }}
                  >
                    清除已绑定地址
                  </button>
                </div>
              )}

              <div className="bp-bot-preview">
                <div className="bp-bot-preview-head">
                  <strong>推送正文实时预览（{draft.schedule.channelLabel || "未命名群"}）</strong>
                  <button
                    type="button"
                    className="secondary"
                    disabled={testing}
                    onClick={() =>
                      void handleTestSend(
                        `翠管家 · ${draft.schedule.time} 经营简报试发`,
                        schedulePreviewText.split("\n").slice(0, 10)
                      )
                    }
                  >
                    {testing ? "试发中…" : "立即试发一条"}
                  </button>
                </div>
                <pre className="bp-wechat-preview">{schedulePreviewText}</pre>
              </div>
            </>
          )}

          {testMessage && (
            <p className="bp-test-result" role="status">
              {testMessage}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="bp-sheet-foot">
          <div className="bp-sheet-foot-actions">
            <button
              type="button"
              className="primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "保存中…" : "保存配置"}
            </button>
            <button type="button" className="secondary" onClick={onClose}>
              取消
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
