export type FollowupStage =
  | "unread"
  | "read_no_reply"
  | "replied"
  | "qualified"
  | "dealt"
  | "lost"
  | "invalid";

export const FOLLOWUP_STAGE_OPTIONS: Array<{ value: FollowupStage; label: string }> = [
  { value: "unread", label: "未回复／阅读情况未知" },
  { value: "read_no_reply", label: "已读不回" },
  { value: "replied", label: "已回复" },
  { value: "qualified", label: "已明确需求" },
  { value: "dealt", label: "已成交" },
  { value: "lost", label: "已流失" },
  { value: "invalid", label: "无效" }
];

export type FollowupDateDraft = {
  contactStatus: string;
  repliedOn: string;
  qualifiedOn: string;
  needSummary: string;
  invalidReasonCode: string;
  invalidReason: string;
  lossReason: string;
  nextFollowup: string;
};

export function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

export function stageToContactStatus(
  stage: FollowupStage,
  fallback: string = "unread"
): "unread" | "read_no_reply" | "replied" {
  if (stage === "unread" || stage === "read_no_reply") return stage;
  if (stage === "invalid") {
    return fallback === "replied" || fallback === "read_no_reply" ? fallback : "unread";
  }
  return "replied";
}

export function stageNeedsRepliedDate(stage: FollowupStage): boolean {
  return stage === "replied" || stage === "qualified" || stage === "dealt" || stage === "lost";
}

export function stageHidesFollowup(stage: FollowupStage): boolean {
  return stage === "dealt" || stage === "lost" || stage === "invalid";
}

export function deriveInitialStage(input: {
  contactStatus?: string;
  qualifiedOn?: string | null;
  needSummary?: string;
  lossReason?: string;
  invalidReason?: string;
  invalidReasonCode?: string;
  invalidReviewStatus?: string;
  hasDeal?: boolean;
}): FollowupStage {
  const hasInvalid =
    Boolean(input.invalidReasonCode || input.invalidReason?.trim()) &&
    input.invalidReviewStatus !== "rejected" &&
    input.invalidReviewStatus !== "restored";
  if (hasInvalid) return "invalid";
  if (input.lossReason?.trim()) return "lost";
  if (input.hasDeal) return "dealt";
  if (input.qualifiedOn || input.needSummary?.trim()) return "qualified";
  if (input.contactStatus === "replied") return "replied";
  if (input.contactStatus === "read_no_reply") return "read_no_reply";
  return "unread";
}

export function applyStageChange<T extends FollowupDateDraft>(
  prev: T,
  nextStage: FollowupStage,
  today: string
): T {
  const contactStatus = stageToContactStatus(nextStage, prev.contactStatus);
  const repliedOn = stageNeedsRepliedDate(nextStage) ? prev.repliedOn || today : prev.repliedOn;
  let qualifiedOn = prev.qualifiedOn;
  if (nextStage === "qualified") {
    qualifiedOn = prev.qualifiedOn || today;
  } else if (nextStage === "dealt" && prev.needSummary.trim()) {
    qualifiedOn = prev.qualifiedOn || today;
  } else if (nextStage === "invalid") {
    qualifiedOn = "";
  }
  const nextFollowup = stageHidesFollowup(nextStage) ? "" : prev.nextFollowup;
  const invalidReasonCode = nextStage === "invalid" ? prev.invalidReasonCode : "";
  const invalidReason = nextStage === "invalid" ? prev.invalidReason : "";
  return {
    ...prev,
    contactStatus,
    repliedOn,
    qualifiedOn,
    nextFollowup,
    invalidReasonCode,
    invalidReason
  };
}

export function applyNeedSummaryChange<T extends FollowupDateDraft>(
  prev: T,
  nextSummary: string,
  stage: FollowupStage,
  today: string
): T {
  if (!nextSummary.trim() || stage === "invalid") {
    return { ...prev, needSummary: nextSummary };
  }
  const nextContact =
    prev.contactStatus === "unread" || prev.contactStatus === "read_no_reply"
      ? "replied"
      : prev.contactStatus;
  return {
    ...prev,
    needSummary: nextSummary,
    contactStatus: nextContact,
    repliedOn: prev.repliedOn || today,
    qualifiedOn: prev.qualifiedOn || today
  };
}

export function finalizeFollowupDates<T extends FollowupDateDraft>(
  form: T,
  stage: FollowupStage,
  today: string
): T {
  const isInvalid = stage === "invalid" || Boolean(form.invalidReasonCode || form.invalidReason.trim());
  const contactStatus = stageToContactStatus(stage, form.contactStatus);
  let repliedOn = form.repliedOn;
  if (stageNeedsRepliedDate(stage) && !repliedOn) {
    repliedOn = today;
  }
  let qualifiedOn = form.qualifiedOn;
  if (isInvalid) {
    qualifiedOn = "";
  } else if ((stage === "qualified" || form.needSummary.trim()) && !qualifiedOn) {
    repliedOn = repliedOn || today;
    qualifiedOn = today;
  }
  const nextFollowup = stageHidesFollowup(stage) || isInvalid ? "" : form.nextFollowup;
  return {
    ...form,
    contactStatus,
    repliedOn,
    qualifiedOn,
    nextFollowup
  };
}
