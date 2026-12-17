import { describe, expect, it } from "vitest";
import { earliestIsoDate, resolveBossComparisonPeriod, resolveBossPrevTrendRange } from "../src/lib/bossComparison.js";

describe("bossComparison", () => {
  it("resolves day comparison period (preset=day or implicit single day)", () => {
    expect(resolveBossComparisonPeriod("day", "2026-12-16", "2026-12-16")).toEqual({
      from: "2026-12-15",
      to: "2026-12-15",
      label: "较昨日同期"
    });
    expect(resolveBossComparisonPeriod(undefined, "2026-03-01", "2026-03-01")).toEqual({
      from: "2026-02-28",
      to: "2026-02-28",
      label: "较昨日同期"
    });
  });

  it("resolves week comparison period shifted by 7 days", () => {
    expect(resolveBossComparisonPeriod("week", "2026-12-14", "2026-12-16")).toEqual({
      from: "2026-12-07",
      to: "2026-12-09",
      label: "较上周同期"
    });
  });

  it("resolves month comparison period with year rollover and month-end clamping", () => {
    expect(resolveBossComparisonPeriod("month", "2026-01-01", "2026-01-15")).toEqual({
      from: "2025-12-01",
      to: "2025-12-15",
      label: "较上月同期"
    });
    expect(resolveBossComparisonPeriod("month", "2026-03-01", "2026-03-31")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
      label: "较上月同期"
    });
    expect(resolveBossComparisonPeriod("month", "2024-03-01", "2024-03-31")).toEqual({
      from: "2024-02-01",
      to: "2024-02-29",
      label: "较上月同期"
    });
  });

  it("resolves custom multi-day span to immediately preceding equal span", () => {
    expect(resolveBossComparisonPeriod("custom", "2026-12-10", "2026-12-14")).toEqual({
      from: "2026-12-05",
      to: "2026-12-09",
      label: "较上期"
    });
    expect(resolveBossComparisonPeriod(undefined, "2026-12-10", "2026-12-14")).toEqual({
      from: "2026-12-05",
      to: "2026-12-09",
      label: "较上期"
    });
  });

  it("picks the earliest ISO date", () => {
    expect(earliestIsoDate("2026-12-10", "2026-11-30", "2026-12-01")).toBe("2026-11-30");
  });

  it("resolves prior trend date range for single-day 7-day expansion and multi-day spans", () => {
    expect(
      resolveBossPrevTrendRange("2026-12-16", "2026-12-16", { from: "2026-12-15", to: "2026-12-15" })
    ).toEqual({
      from: "2026-12-03",
      to: "2026-12-09"
    });
    expect(
      resolveBossPrevTrendRange("2026-12-01", "2026-12-16", { from: "2026-11-01", to: "2026-11-16" })
    ).toEqual({
      from: "2026-11-01",
      to: "2026-11-16"
    });
  });
});
