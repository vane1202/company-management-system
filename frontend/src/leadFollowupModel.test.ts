import { describe, expect, it } from "vitest";
import {
  addDaysIso,
  applyNeedSummaryChange,
  applyStageChange,
  deriveInitialStage,
  finalizeFollowupDates,
  type FollowupDateDraft
} from "./leadFollowupModel";

const blankDraft = (): FollowupDateDraft => ({
  contactStatus: "unread",
  repliedOn: "",
  qualifiedOn: "",
  needSummary: "",
  invalidReasonCode: "",
  invalidReason: "",
  lossReason: "",
  nextFollowup: "2026-12-02"
});

describe("leadFollowupModel", () => {
  it("auto-fills repliedOn and qualifiedOn without overwriting existing historical dates", () => {
    const today = "2026-12-01";
    const s1 = applyStageChange(blankDraft(), "replied", today);
    expect(s1.contactStatus).toBe("replied");
    expect(s1.repliedOn).toBe("2026-12-01");
    expect(s1.qualifiedOn).toBe("");

    const s2 = applyStageChange(s1, "qualified", today);
    expect(s2.qualifiedOn).toBe("2026-12-01");

    const historical: FollowupDateDraft = {
      ...blankDraft(),
      contactStatus: "replied",
      repliedOn: "2026-11-20",
      qualifiedOn: "2026-11-21",
      needSummary: "白冰手镯"
    };
    const s3 = applyStageChange(historical, "qualified", today);
    expect(s3.repliedOn).toBe("2026-11-20");
    expect(s3.qualifiedOn).toBe("2026-11-21");
  });

  it("auto-fills qualifiedOn when needSummary is entered without overwriting history", () => {
    const today = "2026-12-01";
    const next = applyNeedSummaryChange(blankDraft(), "冰种平安扣", "replied", today);
    expect(next.contactStatus).toBe("replied");
    expect(next.repliedOn).toBe("2026-12-01");
    expect(next.qualifiedOn).toBe("2026-12-01");

    const withHistory = applyNeedSummaryChange(
      { ...blankDraft(), contactStatus: "replied", repliedOn: "2026-11-18", qualifiedOn: "2026-11-19" },
      "改口预算5000",
      "qualified",
      today
    );
    expect(withHistory.repliedOn).toBe("2026-11-18");
    expect(withHistory.qualifiedOn).toBe("2026-11-19");
  });

  it("clears nextFollowup for dealt, lost, and invalid stages", () => {
    const today = "2026-12-01";
    for (const stage of ["dealt", "lost", "invalid"] as const) {
      const next = applyStageChange(blankDraft(), stage, today);
      expect(next.nextFollowup).toBe("");
      expect(finalizeFollowupDates(blankDraft(), stage, today).nextFollowup).toBe("");
    }
    expect(addDaysIso(today, 1)).toBe("2026-12-02");
    expect(addDaysIso(today, 3)).toBe("2026-12-04");
    expect(addDaysIso(today, 7)).toBe("2026-12-08");
  });

  it("derives initial stage cleanly from existing lead facts", () => {
    expect(deriveInitialStage({ contactStatus: "replied", hasDeal: true })).toBe("dealt");
    expect(deriveInitialStage({ contactStatus: "replied", lossReason: "预算不足" })).toBe("lost");
    expect(deriveInitialStage({ contactStatus: "replied", qualifiedOn: "2026-11-25" })).toBe("qualified");
    expect(deriveInitialStage({ contactStatus: "unread", invalidReasonCode: "no_chinese", invalidReviewStatus: "approved" })).toBe("invalid");
  });
});
