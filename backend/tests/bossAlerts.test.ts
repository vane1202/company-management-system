import { describe, expect, it } from "vitest";
import {
  buildWebhookPayload,
  DEFAULT_BOSS_ALERT_CONFIG,
  detectWebhookProvider,
  maskWebhookUrl,
  parseBossAlertConfig,
  toPublicBossAlertConfig,
  validateAndMergeBossAlertPatch
} from "../src/lib/bossAlerts.js";

describe("bossAlerts", () => {
  it("falls back safely to default config when raw setting is empty or invalid", () => {
    expect(parseBossAlertConfig(null)).toEqual(DEFAULT_BOSS_ALERT_CONFIG);
    expect(parseBossAlertConfig("not-json")).toEqual(DEFAULT_BOSS_ALERT_CONFIG);
  });

  it("strictly validates WeCom / Feishu HTTPS webhook allowlist and blocks SSRF targets", () => {
    const wecom = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=secret-token-1234";
    const feishu = "https://open.feishu.cn/open-apis/bot/v2/hook/secret-hook-9876";

    expect(detectWebhookProvider(wecom)).toBe("wecom");
    expect(detectWebhookProvider(feishu)).toBe("feishu");
    expect(detectWebhookProvider("")).toBe("none");
    expect(detectWebhookProvider("http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=1")).toBe("none");
    expect(detectWebhookProvider("https://127.0.0.1/cgi-bin/webhook/send")).toBe("none");
    expect(detectWebhookProvider("https://evil.example.com/open-apis/bot/v2/hook/abc")).toBe("none");
    expect(detectWebhookProvider("https://qyapi.weixin.qq.com:8443/cgi-bin/webhook/send")).toBe("none");

    const maskedWecom = maskWebhookUrl(wecom);
    expect(maskedWecom).toContain("qyapi.weixin.qq.com");
    expect(maskedWecom).not.toContain("secret-token");
    expect(maskedWecom).toMatch(/1234$/);

    const maskedFeishu = maskWebhookUrl(feishu);
    expect(maskedFeishu).toContain("open.feishu.cn");
    expect(maskedFeishu).not.toContain("secret-hook");
    expect(maskedFeishu).toMatch(/9876$/);
  });

  it("merges valid patches, increments version, preserves/clears webhook, and rejects conflicts", () => {
    const wecom = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=alpha-5678";
    const updated = validateAndMergeBossAlertPatch(DEFAULT_BOSS_ALERT_CONFIG, {
      version: 0,
      rules: {
        feeRate: { enabled: true, threshold: 18 },
        minMargin: { enabled: false, threshold: 20 }
      },
      schedule: {
        enabled: true,
        time: "21:30",
        template: "brief",
        channelLabel: "企微 · 老板驾驶舱"
      },
      webhookUrl: wecom
    });

    expect(updated.version).toBe(1);
    expect(updated.rules.feeRate).toEqual({ enabled: true, threshold: 18 });
    expect(updated.rules.minMargin).toEqual({ enabled: false, threshold: 20 });
    expect(updated.rules.missingCost).toEqual({ enabled: true, threshold: 3 });
    expect(updated.webhookUrl).toBe(wecom);

    const pub = toPublicBossAlertConfig(updated);
    expect(pub.hasWebhook).toBe(true);
    expect(pub.webhookProvider).toBe("wecom");
    expect(pub.maskedWebhookUrl).not.toContain("alpha-");
    expect("webhookUrl" in pub).toBe(false);

    // Omitting webhookUrl preserves existing webhook
    const preserved = validateAndMergeBossAlertPatch(updated, {
      version: 1,
      rules: { pendingPay: { enabled: true, threshold: 12 } }
    });
    expect(preserved.version).toBe(2);
    expect(preserved.webhookUrl).toBe(wecom);

    // clearWebhook clears stored webhook
    const cleared = validateAndMergeBossAlertPatch(preserved, {
      version: 2,
      clearWebhook: true
    });
    expect(cleared.webhookUrl).toBe("");
    expect(toPublicBossAlertConfig(cleared).hasWebhook).toBe(false);

    // Version conflict throws 409; disallowed URL throws 400
    expect(() => validateAndMergeBossAlertPatch(cleared, { version: 0 })).toThrow();
    expect(() =>
      validateAndMergeBossAlertPatch(cleared, {
        version: 3,
        webhookUrl: "http://127.0.0.1/hook"
      })
    ).toThrow();
  });

  it("builds formatted WeCom and Feishu payloads", () => {
    expect(buildWebhookPayload("wecom", "测试标题", ["第一行", "第二行"])).toEqual({
      msgtype: "markdown",
      markdown: {
        content: "### 测试标题\n> 第一行\n> 第二行"
      }
    });
    expect(buildWebhookPayload("feishu", "测试标题", ["第一行"])).toEqual({
      msg_type: "text",
      content: {
        text: "测试标题\n第一行"
      }
    });
  });
});
