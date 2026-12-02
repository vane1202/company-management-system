import type { CustomerLead } from "./leadApi";

export type ArchiveStatusTone = "amber" | "emerald" | "info" | "neutral";
export type ArchiveStatusBadge = { label: string; tone: ArchiveStatusTone };

/** Maps a persisted formal customer lead to its single primary status pill. */
export function formalCustomerArchiveStatus(row: CustomerLead): ArchiveStatusBadge {
  if (row.invalidReviewStatus === "pending") return { label: "待复核", tone: "amber" };
  if (row.invalidReviewStatus === "approved") return { label: "无效标记", tone: "neutral" };
  if ((row.order_count ?? 0) >= 2) return { label: "复购", tone: "amber" };
  if ((row.order_count ?? 0) > 0 || (row.lastOrderStatus && !row.lastOrderCancelled)) {
    return { label: "已成交", tone: "emerald" };
  }
  if (row.qualifiedOn) return { label: "已明确需求", tone: "info" };
  if (row.contactStatus === "replied") return { label: "已回复", tone: "info" };
  if (row.contactStatus === "read_no_reply") return { label: "已读不回", tone: "neutral" };
  return { label: "未回复", tone: "neutral" };
}

/** Maps Demo CRM tags and followup stage to the matching primary archive status pill. */
export function demoCustomerArchiveStatus(
  tags: readonly string[],
  row: { contact?: string; qualifiedOn?: string | null },
): ArchiveStatusBadge {
  if (tags.includes("待复核")) return { label: "待复核", tone: "amber" };
  if (tags.includes("无效")) return { label: "无效标记", tone: "neutral" };
  if (tags.includes("复购")) return { label: "复购", tone: "amber" };
  if (tags.includes("已成交")) return { label: "已成交", tone: "emerald" };
  if (tags.includes("尝试沟通")) return { label: "尝试沟通", tone: "info" };
  if (row.qualifiedOn) return { label: "已明确需求", tone: "info" };
  if (row.contact === "replied") return { label: "已回复", tone: "info" };
  if (row.contact === "read_no_reply") return { label: "已读不回", tone: "neutral" };
  return { label: "未回复", tone: "neutral" };
}

/** Formats internal channel codes into user-facing labels. */
export function archiveChannelLabel(channel?: string | null, fallback?: string): string {
  if (channel === "ws") return "WhatsApp";
  if (channel === "ms") return "Messenger";
  return fallback || "—";
}
