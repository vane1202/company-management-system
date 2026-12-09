import { describe, expect, it } from "vitest";
import { shouldShowTeamInBreakdown, validateTeamDeactivation } from "../src/lib/teamLifecycle.js";

describe("validateTeamDeactivation", () => {
  const activeTeam = { id: "t-1", name: "志伟组", isActive: true };

  it("blocks deactivation when sole-team active CS employees remain", () => {
    const result = validateTeamDeactivation({
      targetTeam: activeTeam,
      activeTeamCount: 3,
      blockingEmployees: [
        { id: "u-1", displayName: "阿伟" },
        { id: "u-2", displayName: "小芳" },
        { id: "u-3", displayName: "阿明" },
        { id: "u-4", displayName: "小玉" },
      ],
    });
    expect(result).toEqual({
      ok: false,
      status: 409,
      error: "该小组下仍有 4 名在职员工（阿伟、小芳、阿明 等），请先在员工账号中调组或停用后再关闭小组",
    });
  });

  it("blocks deactivation of the last remaining active team", () => {
    const result = validateTeamDeactivation({
      targetTeam: activeTeam,
      activeTeamCount: 1,
      blockingEmployees: [],
    });
    expect(result).toEqual({
      ok: false,
      status: 409,
      error: "系统中至少保留一个启用中的小组，不能停用最后一个小组",
    });
  });

  it("allows deactivation when blockingEmployees is empty and another active team remains", () => {
    const result = validateTeamDeactivation({
      targetTeam: activeTeam,
      activeTeamCount: 2,
      blockingEmployees: [],
    });
    expect(result).toEqual({ ok: true, unchanged: false });
  });

  it("returns unchanged=true when target team is already inactive", () => {
    const result = validateTeamDeactivation({
      targetTeam: { id: "t-3", name: "客服三组", isActive: false },
      activeTeamCount: 1,
      blockingEmployees: [{ id: "u-1", displayName: "不应拦截已停用组" }],
    });
    expect(result).toEqual({ ok: true, unchanged: true });
  });

  it("returns 404 when target team does not exist", () => {
    const result = validateTeamDeactivation({
      targetTeam: null,
      activeTeamCount: 2,
      blockingEmployees: [],
    });
    expect(result).toEqual({ ok: false, status: 404, error: "小组不存在" });
  });
});

describe("shouldShowTeamInBreakdown", () => {
  it("always shows active teams even with zero metrics", () => {
    expect(shouldShowTeamInBreakdown({ isActive: true, orderCount: 0, spendCents: 0n, fansCount: 0 })).toBe(true);
  });

  it("hides inactive teams when orders, spend, and fans are all zero", () => {
    expect(shouldShowTeamInBreakdown({ isActive: false, orderCount: 0, spendCents: 0n, fansCount: 0 })).toBe(false);
  });

  it("shows inactive teams when any historical metric is positive", () => {
    expect(shouldShowTeamInBreakdown({ isActive: false, orderCount: 1, spendCents: 0n, fansCount: 0 })).toBe(true);
    expect(shouldShowTeamInBreakdown({ isActive: false, orderCount: 0, spendCents: 500n, fansCount: 0 })).toBe(true);
    expect(shouldShowTeamInBreakdown({ isActive: false, orderCount: 0, spendCents: 0n, fansCount: 3 })).toBe(true);
  });
});
