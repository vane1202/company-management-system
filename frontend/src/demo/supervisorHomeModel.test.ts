import { describe, expect, it } from "vitest";
import type { AssessmentLead, EmployeeRecord } from "./assessmentFoundation";
import { shareLabel } from "./assessmentFoundation";
import {
  buildCustomerMonthOptions,
  buildCustomerWeekOptions,
  customerDesk,
  filterCustomerDetails,
  filterCustomersByPeriod,
  groupCustomerDetails,
  monthBounds,
  openingSnapshot,
  periodDaySpan,
  resolveCustomerPeriodRange,
  shiftYearMonth,
  stableCustomerRoster,
  topBookers,
  weekBounds,
  weekStartMonday,
  type DeskCustomer
} from "./supervisorHomeModel";

const employee = (id: string, teamId: string): EmployeeRecord => ({ id, code: id, name: id, status: "active", teamId });
const lead = (employeeId: string, contact: AssessmentLead["contact"], qualified = false): AssessmentLead => ({ id: employeeId + contact + qualified, accountId: "a", businessDate: "2026-11-15", employeeId, pageName: "page", channel: "ms", contact, qualified, invalidReason: "" });
const customer = (id: string, employeeId: string, status: DeskCustomer["status"], tier: DeskCustomer["spendTier"] = "", pending = false): DeskCustomer => ({ id, name: id, employeeId, employeeName: employeeId, spendTier: tier, status, pending, sample: false, createdOn: "2026-11-15", need: "" });

describe("supervisor home", () => {
  it("combines a period scope, fuzzy customer search and status without changing KPI inputs", () => {
    const rows = [customer("Alice", "a", "valid"), customer("ALICE-复购", "a", "dealt", "A", true), customer("无效Alice", "a", "invalid", "", true)];
    expect(filterCustomerDetails(rows, " alice ", "all").map(r => r.id)).toEqual(["Alice", "ALICE-复购"]);
    expect(filterCustomerDetails(rows, "ａｌｉｃｅ", "pending").map(r => r.id)).toEqual(["ALICE-复购"]);
    expect(filterCustomerDetails(rows, "", "following").map(r => r.id)).toEqual(["Alice"]);
    expect(filterCustomerDetails(rows, "Alice", "dealt").map(r => r.id)).toEqual(["ALICE-复购"]);
    expect(filterCustomerDetails(rows, "不存在", "all")).toEqual([]);
    expect(rows).toHaveLength(3);
    const scoped = filterCustomersByPeriod(rows, { from: "2026-12-01", to: "2026-12-06" });
    expect(filterCustomerDetails(scoped, "Alice", "all")).toEqual([]);
  });
  it("counts only this team's replied leads from today", () => {
    const rows = openingSnapshot([
      lead("jia", "replied", true), lead("jia", "replied"), lead("jia", "invalid"), lead("yi", "replied", true), lead("old", "replied", true)
    ].map((item, index) => index === 4 ? { ...item, businessDate: "2026-11-14" } : item), [employee("jia", "team-a"), employee("yi", "team-b")], "2026-11-15", ["team-a"]);
    expect(rows.replied).toBe(2);
    expect(rows.qualified).toBe(1);
    expect(rows.rate).toBe(shareLabel(1, 2));
  });
  it("groups current customers and leaves confirmed invalid leads out", () => {
    const desk = customerDesk([
      customer("a", "rong", "valid", "A"), customer("b", "rong", "dealt", "B"), customer("c", "rong", "invalid", "C", true), customer("d", "jie", "valid", "", true)
    ], [{ id: "qiu", name: "qiu" }]);
    expect(desk.following).toBe(3);
    expect(desk.dealt).toBe(1);
    expect(desk.pending).toBe(1);
    expect(desk.tiers).toEqual({ A: 1, B: 1, C: 0 });
    expect(desk.people.map((person) => [person.name, person.following, person.pending])).toEqual([["rong", 2, 0], ["jie", 1, 1], ["qiu", 0, 0]]);
  });
  it("ranks only people with bookings", () => {
    const rows = topBookers([{ name: "yi", count: 1, turnover: 10n }, { name: "jia", count: 2, turnover: 30n }, { name: "bing", count: 0, turnover: 0n }, { name: "ding", count: 1, turnover: 30n }]);
    expect(rows.map((row) => row.name)).toEqual(["ding", "jia", "yi"]);
  });

  it("computes natural Monday-Sunday weeks and calendar months across boundaries", () => {
    expect(weekStartMonday("2026-12-06")).toBe("2026-11-30");
    expect(weekStartMonday("2026-11-30")).toBe("2026-11-30");
    expect(weekBounds("2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(weekBounds("2027-01-01")).toEqual({ from: "2026-12-28", to: "2027-01-03" });

    expect(monthBounds("2024-02")).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(shiftYearMonth("2026-01", -1)).toBe("2025-12");
    expect(periodDaySpan("2026-11-30", "2026-12-06")).toBe(7);
  });

  it("filters customers by week or month while keeping zero-count roster members and excluding confirmed invalid", () => {
    const rows: DeskCustomer[] = [
      { ...customer("c1", "yezi", "valid"), employeeName: "叶子", createdOn: "2026-12-05" },
      { ...customer("c2", "yezi", "dealt"), employeeName: "叶子", createdOn: "2026-11-30" },
      { ...customer("c3", "yezi", "invalid", "", true), employeeName: "叶子", createdOn: "2026-12-04" },
      { ...customer("c4", "xiaoj", "valid"), employeeName: "小江", createdOn: "2026-11-25" }
    ];
    const roster = stableCustomerRoster(rows, [{ id: "qiu", name: "秋菊" }]);
    const weekRange = resolveCustomerPeriodRange("week", "2026-11-30", "2026-12");
    const weekRows = filterCustomersByPeriod(rows, weekRange);
    const weekDesk = customerDesk(weekRows, roster);
    expect(weekDesk.following).toBe(2);
    expect(weekDesk.dealt).toBe(1);
    expect(weekDesk.pending).toBe(0);
    expect(weekDesk.people.map((person) => [person.name, person.following, person.dealt])).toEqual([
      ["叶子", 2, 1],
      ["秋菊", 0, 0],
      ["小江", 0, 0]
    ]);

    const monthRange = resolveCustomerPeriodRange("month", "2026-11-30", "2026-12");
    const monthDesk = customerDesk(filterCustomersByPeriod(rows, monthRange), roster);
    expect(monthDesk.following).toBe(1);
    expect(monthDesk.dealt).toBe(0);
  });

  it("builds week and month dropdown options covering historical dates in descending order", () => {
    const rows: DeskCustomer[] = [
      { ...customer("old", "yezi", "valid"), employeeName: "叶子", createdOn: "2025-12-18" },
      { ...customer("cur", "yezi", "valid"), employeeName: "叶子", createdOn: "2026-12-04" }
    ];
    const weeks = buildCustomerWeekOptions("2026-12-06", rows, 2);
    expect(weeks.map((opt) => opt.value)).toEqual(["2026-11-30", "2026-11-23", "2025-12-15"]);
    expect(weeks[0].label).toContain("本周");
    expect(weeks[1].label).toContain("上周");
    expect(weeks[2].label).toContain("2025/");

    const months = buildCustomerMonthOptions("2026-12-06", rows, 2);
    expect(months.map((opt) => opt.value)).toEqual(["2026-12", "2026-11", "2025-12"]);
    expect(months[0].label).toBe("2026年12月（本月）");
    expect(months[1].label).toBe("2026年11月（上月）");
    expect(months[2].label).toBe("2025年12月");
  });

  it("groups single-CS customer details by natural week or month with counts and descending order", () => {
    const rows: DeskCustomer[] = [
      { ...customer("a", "yezi", "valid"), employeeName: "叶子", createdOn: "2026-11-30" },
      { ...customer("b", "yezi", "dealt"), employeeName: "叶子", createdOn: "2026-12-04" },
      { ...customer("c", "yezi", "valid", "", true), employeeName: "叶子", createdOn: "2026-11-26" }
    ];
    const byWeek = groupCustomerDetails(rows, "week", "2026-12-06");
    expect(byWeek.map((g) => [g.key, g.tag, g.following, g.dealt, g.pending])).toEqual([
      ["2026-11-30", "本周", 2, 1, 0],
      ["2026-11-23", "上周", 1, 0, 1]
    ]);
    expect(byWeek[0].items.map((item) => item.id)).toEqual(["b", "a"]);

    const byMonth = groupCustomerDetails(rows, "month", "2026-12-06");
    expect(byMonth.map((g) => [g.key, g.tag, g.following, g.dealt, g.pending])).toEqual([
      ["2026-12", "本月", 1, 1, 0],
      ["2026-11", "上月", 2, 0, 1]
    ]);
  });
});
