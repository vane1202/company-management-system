import { HttpError } from "../types.js";

export const BOSS_ALERT_SETTING = "boss_alert_config_v1";

export type BossAlertRuleKey = "feeRate" | "minMargin" | "missingCost" | "pendingPay";
export type BossBriefTemplateKey = "full" | "brief" | "action";
export type WebhookProvider = "wecom" | "feishu" | "none";

export type BossAlertRuleConfig = {
  enabled: boolean;
  threshold: number;
};

export type BossAlertScheduleConfig = {
  enabled: boolean;
  time: string;
  template: BossBriefTemplateKey;
  channelLabel: string;
};

export type StoredBossAlertConfig = {
  version: number;
  rules: Record<BossAlertRuleKey, BossAlertRuleConfig>;
  schedule: BossAlertScheduleConfig;
  webhookUrl: string;
};

export type PublicBossAlertConfig = {
  version: number;
  rules: Record<BossAlertRuleKey, BossAlertRuleConfig>;
  schedule: BossAlertScheduleConfig;
  hasWebhook: boolean;
  webhookProvider: WebhookProvider;
  maskedWebhookUrl: string;
};

export const DEFAULT_BOSS_ALERT_CONFIG: StoredBossAlertConfig = {
  version: 0,
  rules: {
    feeRate: { enabled: true, threshold: 15 },
    minMargin: { enabled: true, threshold: 25 },
    missingCost: { enabled: true, threshold: 3 },
    pendingPay: { enabled: true, threshold: 10 }
  },
  schedule: {
    enabled: false,
    time: "22:00",
    template: "full",
    channelLabel: "企业微信 · 管理层群"
  },
  webhookUrl: ""
};

const RULE_KEYS: readonly BossAlertRuleKey[] = ["feeRate", "minMargin", "missingCost", "pendingPay"];
const TEMPLATE_KEYS: readonly BossBriefTemplateKey[] = ["full", "brief", "action"];

function cloneDefaultConfig(): StoredBossAlertConfig {
  return {
    version: DEFAULT_BOSS_ALERT_CONFIG.version,
    rules: {
      feeRate: { ...DEFAULT_BOSS_ALERT_CONFIG.rules.feeRate },
      minMargin: { ...DEFAULT_BOSS_ALERT_CONFIG.rules.minMargin },
      missingCost: { ...DEFAULT_BOSS_ALERT_CONFIG.rules.missingCost },
      pendingPay: { ...DEFAULT_BOSS_ALERT_CONFIG.rules.pendingPay }
    },
    schedule: { ...DEFAULT_BOSS_ALERT_CONFIG.schedule },
    webhookUrl: ""
  };
}

/**
 * Strictly validates HTTPS WeCom / Feishu bot webhook endpoints to prevent SSRF.
 * Rejects HTTP, localhost, private IPs, and non-bot domains.
 */
export function detectWebhookProvider(url: string): WebhookProvider {
  const trimmed = url.trim();
  if (!trimmed) return "none";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "none";
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return "none";
  }
  if (parsed.hostname === "qyapi.weixin.qq.com" && parsed.pathname.startsWith("/cgi-bin/webhook/send")) {
    return "wecom";
  }
  if (
    (parsed.hostname === "open.feishu.cn" || parsed.hostname === "open.larksuite.com") &&
    parsed.pathname.startsWith("/open-apis/bot/v2/hook/")
  ) {
    return "feishu";
  }
  return "none";
}

export function maskWebhookUrl(url: string): string {
  const provider = detectWebhookProvider(url);
  if (provider === "none") return "";
  const parsed = new URL(url.trim());
  const tail = url.trim().slice(-4);
  if (provider === "wecom") {
    return `${parsed.hostname}/cgi-bin/webhook/send?key=••••${tail}`;
  }
  return `${parsed.hostname}/open-apis/bot/v2/hook/••••${tail}`;
}

export function parseBossAlertConfig(raw?: string | null): StoredBossAlertConfig {
  const base = cloneDefaultConfig();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredBossAlertConfig>;
    if (!parsed || typeof parsed !== "object") return base;
    if (Number.isInteger(parsed.version) && (parsed.version as number) >= 0) {
      base.version = parsed.version as number;
    }
    if (parsed.rules && typeof parsed.rules === "object") {
      for (const key of RULE_KEYS) {
        const entry = (parsed.rules as Record<string, unknown>)[key] as Partial<BossAlertRuleConfig> | undefined;
        if (!entry || typeof entry !== "object") continue;
        if (typeof entry.enabled === "boolean") base.rules[key].enabled = entry.enabled;
        if (typeof entry.threshold === "number" && Number.isFinite(entry.threshold) && entry.threshold >= 0 && entry.threshold <= 1000) {
          base.rules[key].threshold = entry.threshold;
        }
      }
    }
    if (parsed.schedule && typeof parsed.schedule === "object") {
      if (typeof parsed.schedule.enabled === "boolean") base.schedule.enabled = parsed.schedule.enabled;
      if (typeof parsed.schedule.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(parsed.schedule.time)) {
        base.schedule.time = parsed.schedule.time;
      }
      if (typeof parsed.schedule.template === "string" && TEMPLATE_KEYS.includes(parsed.schedule.template as BossBriefTemplateKey)) {
        base.schedule.template = parsed.schedule.template as BossBriefTemplateKey;
      }
      if (typeof parsed.schedule.channelLabel === "string") {
        base.schedule.channelLabel = parsed.schedule.channelLabel.trim().slice(0, 48) || base.schedule.channelLabel;
      }
    }
    if (typeof parsed.webhookUrl === "string" && detectWebhookProvider(parsed.webhookUrl) !== "none") {
      base.webhookUrl = parsed.webhookUrl.trim();
    }
    return base;
  } catch {
    return base;
  }
}

export function toPublicBossAlertConfig(stored: StoredBossAlertConfig): PublicBossAlertConfig {
  const provider = detectWebhookProvider(stored.webhookUrl);
  return {
    version: stored.version,
    rules: {
      feeRate: { ...stored.rules.feeRate },
      minMargin: { ...stored.rules.minMargin },
      missingCost: { ...stored.rules.missingCost },
      pendingPay: { ...stored.rules.pendingPay }
    },
    schedule: { ...stored.schedule },
    hasWebhook: provider !== "none",
    webhookProvider: provider,
    maskedWebhookUrl: maskWebhookUrl(stored.webhookUrl)
  };
}

export function validateAndMergeBossAlertPatch(current: StoredBossAlertConfig, body: unknown): StoredBossAlertConfig {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "告警配置请求体无效");
  }
  const input = body as Record<string, unknown>;
  const version = input.version;
  if (!Number.isInteger(version) || (version as number) < 0) {
    throw new HttpError(400, "配置版本号无效");
  }
  if (version !== current.version) {
    throw new HttpError(409, "告警配置已被更新，请刷新后重试");
  }

  const next = parseBossAlertConfig(JSON.stringify(current));
  next.version = current.version + 1;

  if (input.rules !== undefined) {
    if (!input.rules || typeof input.rules !== "object" || Array.isArray(input.rules)) {
      throw new HttpError(400, "告警规则格式无效");
    }
    for (const [key, val] of Object.entries(input.rules as Record<string, unknown>)) {
      if (!RULE_KEYS.includes(key as BossAlertRuleKey) || !val || typeof val !== "object" || Array.isArray(val)) {
        throw new HttpError(400, "包含未知或无效的告警规则");
      }
      const ruleObj = val as Record<string, unknown>;
      if (typeof ruleObj.enabled !== "boolean") {
        throw new HttpError(400, "规则开关必须是布尔值");
      }
      const threshold = Number(ruleObj.threshold);
      if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1000) {
        throw new HttpError(400, "告警阈值须在 0 到 1000 之间");
      }
      next.rules[key as BossAlertRuleKey] = {
        enabled: ruleObj.enabled,
        threshold: Math.round(threshold * 10) / 10
      };
    }
  }

  if (input.schedule !== undefined) {
    if (!input.schedule || typeof input.schedule !== "object" || Array.isArray(input.schedule)) {
      throw new HttpError(400, "定时推送配置格式无效");
    }
    const sched = input.schedule as Record<string, unknown>;
    if (typeof sched.enabled !== "boolean") {
      throw new HttpError(400, "定时推送开关无效");
    }
    const time = String(sched.time ?? "").trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new HttpError(400, "发送时间格式须为 HH:MM");
    }
    const template = String(sched.template ?? "");
    if (!TEMPLATE_KEYS.includes(template as BossBriefTemplateKey)) {
      throw new HttpError(400, "简报模板类型无效");
    }
    const channelLabel = String(sched.channelLabel ?? "").trim();
    if (!channelLabel || channelLabel.length > 48) {
      throw new HttpError(400, "推送群名称须为 1 至 48 个字符");
    }
    next.schedule = {
      enabled: sched.enabled,
      time,
      template: template as BossBriefTemplateKey,
      channelLabel
    };
  }

  if (input.clearWebhook === true) {
    next.webhookUrl = "";
  } else if (typeof input.webhookUrl === "string") {
    const trimmed = input.webhookUrl.trim();
    if (trimmed) {
      if (trimmed.length > 300 || detectWebhookProvider(trimmed) === "none") {
        throw new HttpError(400, "仅支持企业微信或飞书官方 HTTPS Webhook 地址");
      }
      next.webhookUrl = trimmed;
    }
  }

  return next;
}

export function buildWebhookPayload(
  provider: "wecom" | "feishu",
  title: string,
  lines: string[]
): Record<string, unknown> {
  const safeTitle = title.trim() || "翠管家 · 经营告警通知";
  const safeLines = lines.map((l) => l.trim()).filter(Boolean);
  if (provider === "wecom") {
    return {
      msgtype: "markdown",
      markdown: {
        content: [`### ${safeTitle}`, ...safeLines.map((l) => `> ${l}`)].join("\n")
      }
    };
  }
  return {
    msg_type: "text",
    content: {
      text: [safeTitle, ...safeLines].join("\n")
    }
  };
}
