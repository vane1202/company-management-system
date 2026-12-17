import { describe, expect, it } from "vitest";
import {
  buildBossShareUrl,
  buildSparklineGeometry,
  computeDelta,
  formatSparklineDate,
  readBossFilterFromUrl,
  syncBossUrl
} from "./bossPhase1";

describe("bossPhase1", () => {
  it("computes positive, negative, and flat deltas", () => {
    expect(computeDelta(120, 100)).toEqual({
      direction: "up",
      tone: "good",
      text: "↑ +20.0%",
      pct: 20
    });
    expect(computeDelta(80, 100)).toEqual({
      direction: "down",
      tone: "bad",
      text: "↓ -20.0%",
      pct: -20
    });
    expect(computeDelta(100.01, 100)).toEqual({
      direction: "flat",
      tone: "flat",
      text: "→ 0.0%",
      pct: 0
    });
  });

  it("applies inverseGood semantics for cost cards", () => {
    expect(computeDelta(85, 100, { inverseGood: true })).toEqual({
      direction: "down",
      tone: "good",
      text: "↓ -15.0%",
      pct: -15
    });
    expect(computeDelta(115, 100, { inverseGood: true })).toEqual({
      direction: "up",
      tone: "bad",
      text: "↑ +15.0%",
      pct: 15
    });
  });

  it("handles missing previous data, zero baseline, loss-to-profit recovery, and >999% cap", () => {
    expect(computeDelta(500, 0, { hasPrevious: false })).toEqual({
      direction: "none",
      tone: "flat",
      text: "上期无数据",
      pct: null
    });
    expect(computeDelta(0, 0, { hasPrevious: true })).toEqual({
      direction: "flat",
      tone: "flat",
      text: "→ 0.0%",
      pct: 0
    });
    expect(computeDelta(500, 0, { hasPrevious: true })).toEqual({
      direction: "none",
      tone: "flat",
      text: "上期 ¥0",
      pct: null
    });
    expect(computeDelta(50, -100)).toEqual({
      direction: "up",
      tone: "good",
      text: "↑ +150.0%",
      pct: 150
    });
    expect(computeDelta(2000, 100)).toEqual({
      direction: "up",
      tone: "good",
      text: "↑ >999%",
      pct: 1900
    });
    expect(computeDelta(-1500, 100)).toEqual({
      direction: "down",
      tone: "bad",
      text: "↓ <-999%",
      pct: -1600
    });
  });

  it("formats sparkline date and builds geometry without interpolating gaps", () => {
    expect(formatSparklineDate("2026-12-16", "2026-12-16")).toBe("今日");
    expect(formatSparklineDate("2026-12-15", "2026-12-16")).toBe("12-15");

    const empty = buildSparklineGeometry([{ date: "2026-12-15", value: null }, { date: "2026-12-16", value: null }]);
    expect(empty.hasData).toBe(false);
    expect(empty.polylines).toHaveLength(0);

    const single = buildSparklineGeometry([{ date: "2026-12-16", value: 120 }]);
    expect(single.hasData).toBe(true);
    expect(single.polylines).toHaveLength(0);
    expect(single.dots).toHaveLength(1);
    expect(single.dots[0].isLatest).toBe(true);

    const gapped = buildSparklineGeometry([
      { date: "2026-12-12", value: 100 },
      { date: "2026-12-13", value: 200 },
      { date: "2026-12-14", value: null },
      { date: "2026-12-15", value: -50 },
      { date: "2026-12-16", value: 150 }
    ]);
    expect(gapped.hasData).toBe(true);
    expect(gapped.polylines).toHaveLength(2);
    expect(gapped.areaPolygons).toHaveLength(2);
    expect(gapped.zeroLineY).not.toBeNull();
    expect(gapped.dots.find((d) => d.date === "2026-12-15")?.isNegative).toBe(true);
    expect(gapped.hitRects).toHaveLength(5);
  });

  it("reads, builds, and syncs BOSS URL filter state safely", () => {
    expect(readBossFilterFromUrl("https://nanzhaoarts.work/?role=boss&period=month&team=demo-team-a", "2026-12-16")).toEqual({
      preset: "month",
      teamId: "demo-team-a"
    });
    expect(
      readBossFilterFromUrl("https://nanzhaoarts.work/?from=2026-12-01&to=2026-12-10&team=team_1", "2026-12-16")
    ).toEqual({
      preset: null,
      custom: { from: "2026-12-01", to: "2026-12-10" },
      teamId: "team_1"
    });
    // Rejects future dates and malformed team ids
    expect(
      readBossFilterFromUrl("https://nanzhaoarts.work/?from=2026-12-01&to=2026-12-20&team=bad%20id!", "2026-12-16")
    ).toBeNull();

    expect(
      buildBossShareUrl("https://demo.nanzhaoarts.com/?role=boss&page=orders&order=123#frag", {
        preset: "week",
        teamId: "demo-team-a"
      })
    ).toBe("https://demo.nanzhaoarts.com/?role=boss&period=week&team=demo-team-a");

    expect(
      buildBossShareUrl("https://nanzhaoarts.work/", {
        preset: "month",
        custom: { from: "2026-12-01", to: "2026-12-10" },
        teamId: ""
      })
    ).toBe("https://nanzhaoarts.work/?from=2026-12-01&to=2026-12-10");

    expect(
      syncBossUrl("https://demo.nanzhaoarts.com/?role=boss&page=orders", { preset: "day", teamId: "demo-team-a" })
    ).toBeNull();
    expect(
      syncBossUrl("https://demo.nanzhaoarts.com/?role=boss", { preset: "month", teamId: "demo-team-a" })
    ).toBe("/?role=boss&period=month&team=demo-team-a");
  });
});
