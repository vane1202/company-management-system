import { describe, expect, it } from "vitest";
import { buildPerformanceTeamOptions, filterBreakdownTeams, formatTeamDisplayName } from "./teamLifecycle";

describe("formatTeamDisplayName", () => {
  it("appends inactive tag only when isActive is explicitly false", () => {
    expect(formatTeamDisplayName("客服三组", false)).toBe("客服三组（已停用）");
    expect(formatTeamDisplayName("客服一组", true)).toBe("客服一组");
    expect(formatTeamDisplayName("志伟组")).toBe("志伟组");
    expect(formatTeamDisplayName("", false)).toBe("");
  });
});

describe("buildPerformanceTeamOptions", () => {
  const active = [
    { id: "t-1", name: "客服一组", isActive: true },
    { id: "t-2", name: "志伟组", isActive: true },
    { id: "t-inactive-ignored", name: "已停用组", isActive: false },
  ];

  it("shows only active teams for new orders", () => {
    expect(buildPerformanceTeamOptions(active)).toEqual([
      { id: "t-1", name: "客服一组", label: "客服一组", isActive: true },
      { id: "t-2", name: "志伟组", label: "志伟组", isActive: true },
    ]);
  });

  it("preserves inactive current team at top as a fallback option when editing old orders", () => {
    expect(
      buildPerformanceTeamOptions(active, {
        id: "t-3",
        name: "客服三组",
        isActive: false,
      })
    ).toEqual([
      { id: "t-3", name: "客服三组", label: "客服三组（已停用）", isActive: false },
      { id: "t-1", name: "客服一组", label: "客服一组", isActive: true },
      { id: "t-2", name: "志伟组", label: "志伟组", isActive: true },
    ]);
  });

  it("does not duplicate current team if it is still active", () => {
    expect(
      buildPerformanceTeamOptions(active, {
        id: "t-2",
        name: "志伟组",
        isActive: true,
      })
    ).toEqual([
      { id: "t-1", name: "客服一组", label: "客服一组", isActive: true },
      { id: "t-2", name: "志伟组", label: "志伟组", isActive: true },
    ]);
  });
});

describe("filterBreakdownTeams", () => {
  it("keeps active teams at zero and hides inactive teams only when all metrics are zero", () => {
    const rows = [
      { id: "t-1", isActive: true, orderCount: 0, fansCount: 0, spendAmount: 0 },
      { id: "t-3", isActive: false, orderCount: 0, fansCount: 0, spendAmount: 0 },
      { id: "t-4", isActive: false, orderCount: 1, fansCount: 0, spendAmount: 0 },
      { id: "t-5", isActive: false, orderCount: 0, fansCount: 2, spendAmount: 0 },
      { id: "t-6", isActive: false, orderCount: 0, fansCount: 0, spendCents: 100n },
    ];
    expect(filterBreakdownTeams(rows).map((r) => r.id)).toEqual(["t-1", "t-4", "t-5", "t-6"]);
  });
});
