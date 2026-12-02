import { describe, expect, it } from "vitest";
import { archiveChannelLabel, demoCustomerArchiveStatus, formalCustomerArchiveStatus } from "./csArchiveStatus";
import type { CustomerLead } from "./leadApi";

function makeLead(overrides: Partial<CustomerLead> = {}): CustomerLead {
  return {
    id: "l1",
    accountId: "a1",
    wechatId: "WA-01",
    teamId: "t1",
    teamName: "一组",
    receivedOn: "2026-12-02",
    pageName: "主页",
    personaCode: "",
    operatorName: "客服",
    channel: "ws",
    customerLabel: "陈先生",
    customerRef: "",
    contactStatus: "unread",
    repliedOn: null,
    qualifiedOn: null,
    needSummary: "",
    invalidReason: "",
    lossReason: "",
    nextFollowup: null,
    note: "",
    version: 1,
    voidedAt: null,
    voidReason: null,
    reviewedAt: null,
    lastOrderStatus: null,
    lastOrderCancelled: false,
    order_count: 0,
    ...overrides,
  };
}

describe("formalCustomerArchiveStatus", () => {
  it("prioritizes pending invalid review and approved invalid mark", () => {
    expect(formalCustomerArchiveStatus(makeLead({ invalidReviewStatus: "pending", order_count: 2 }))).toEqual({
      label: "待复核",
      tone: "amber",
    });
    expect(formalCustomerArchiveStatus(makeLead({ invalidReviewStatus: "approved" }))).toEqual({
      label: "无效标记",
      tone: "neutral",
    });
  });

  it("maps repeat, dealt, qualified, replied, read_no_reply, and unread", () => {
    expect(formalCustomerArchiveStatus(makeLead({ order_count: 3 }))).toEqual({ label: "复购", tone: "amber" });
    expect(formalCustomerArchiveStatus(makeLead({ order_count: 1 }))).toEqual({ label: "已成交", tone: "emerald" });
    expect(formalCustomerArchiveStatus(makeLead({ lastOrderStatus: "placed", lastOrderCancelled: false }))).toEqual({
      label: "已成交",
      tone: "emerald",
    });
    expect(formalCustomerArchiveStatus(makeLead({ lastOrderStatus: "placed", lastOrderCancelled: true, contactStatus: "replied" }))).toEqual({
      label: "已回复",
      tone: "info",
    });
    expect(formalCustomerArchiveStatus(makeLead({ qualifiedOn: "2026-12-02", contactStatus: "replied" }))).toEqual({
      label: "已明确需求",
      tone: "info",
    });
    expect(formalCustomerArchiveStatus(makeLead({ contactStatus: "replied" }))).toEqual({
      label: "已回复",
      tone: "info",
    });
    expect(formalCustomerArchiveStatus(makeLead({ contactStatus: "read_no_reply" }))).toEqual({
      label: "已读不回",
      tone: "neutral",
    });
    expect(formalCustomerArchiveStatus(makeLead({ contactStatus: "unread" }))).toEqual({
      label: "未回复",
      tone: "neutral",
    });
  });
});

describe("demoCustomerArchiveStatus", () => {
  it("preserves Demo CRM tag hierarchy and fallback stages", () => {
    expect(demoCustomerArchiveStatus(["有效", "待复核"], {})).toEqual({ label: "待复核", tone: "amber" });
    expect(demoCustomerArchiveStatus(["无效"], {})).toEqual({ label: "无效标记", tone: "neutral" });
    expect(demoCustomerArchiveStatus(["已成交", "A档", "复购"], {})).toEqual({ label: "复购", tone: "amber" });
    expect(demoCustomerArchiveStatus(["已成交", "B档"], {})).toEqual({ label: "已成交", tone: "emerald" });
    expect(demoCustomerArchiveStatus(["有效", "尝试沟通"], {})).toEqual({ label: "尝试沟通", tone: "info" });
    expect(demoCustomerArchiveStatus(["有效"], { qualifiedOn: "2026-12-01" })).toEqual({ label: "已明确需求", tone: "info" });
    expect(demoCustomerArchiveStatus(["有效"], { contact: "replied" })).toEqual({ label: "已回复", tone: "info" });
    expect(demoCustomerArchiveStatus(["有效"], { contact: "read_no_reply" })).toEqual({ label: "已读不回", tone: "neutral" });
    expect(demoCustomerArchiveStatus(["有效"], { contact: "unread" })).toEqual({ label: "未回复", tone: "neutral" });
  });
});

describe("archiveChannelLabel", () => {
  it("formats ws, ms, and fallback channels", () => {
    expect(archiveChannelLabel("ws")).toBe("WhatsApp");
    expect(archiveChannelLabel("ms")).toBe("Messenger");
    expect(archiveChannelLabel(undefined, "演练样本")).toBe("演练样本");
    expect(archiveChannelLabel(null)).toBe("—");
  });
});
