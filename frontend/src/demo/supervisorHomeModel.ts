import { isIsoDate, shareLabel, type AssessmentLead, type EmployeeRecord } from "./assessmentFoundation";

export const supervisorTeamIds = ["demo-team-a", "registered-team-qiuju"];

export function openingSnapshot(leads: AssessmentLead[], employees: EmployeeRecord[], period: string | { from: string; to: string }, teamIds?: readonly string[]) {
  const ids = new Set(employees.filter((employee) => teamIds?.includes(employee.teamId)).map((employee) => employee.id));
  const from = typeof period === "string" ? period : period.from;
  const to = typeof period === "string" ? period : period.to;
  const rows = leads.filter((lead) => lead.businessDate >= from && lead.businessDate <= to && (!teamIds || ids.has(lead.employeeId)));
  const replied = rows.filter((lead) => lead.contact === "replied");
  const qualified = replied.filter((lead) => lead.qualified).length;
  return { leadCount: rows.length, replied: replied.length, qualified, rate: replied.length === 0 ? "正常沟通为0" : shareLabel(qualified, replied.length) };
}

export type DeskCustomer = {
  id: string;
  name: string;
  employeeId: string;
  employeeName: string;
  spendTier: "" | "A" | "B" | "C";
  status: "valid" | "dealt" | "invalid";
  pending: boolean;
  sample: boolean;
  createdOn: string;
  need: string;
  attemptContact?: boolean;
};

export type DeskPerson = {
  id: string;
  name: string;
  following: number;
  dealt: number;
  pending: number;
  tiers: { A: number; B: number; C: number };
};

export type CustomerListStatus = "all" | "following" | "dealt" | "pending";

/** Search narrows a period's visible list, never its KPI totals or ownership. */
export function filterCustomerDetails(rows: readonly DeskCustomer[], search: string, status: CustomerListStatus): DeskCustomer[] {
  const needle = search.trim().normalize("NFKC").toLocaleLowerCase();
  return rows.filter((row) => row.status !== "invalid"
    && (!needle || row.name.normalize("NFKC").toLocaleLowerCase().includes(needle))
    && (status === "all" || (status === "following" && row.status === "valid")
      || (status === "dealt" && row.status === "dealt") || (status === "pending" && row.pending)));
}

export function customerDesk(customers: DeskCustomer[], holders: { id: string; name: string }[]): { following: number; dealt: number; pending: number; tiers: DeskPerson["tiers"]; people: DeskPerson[] } {
  const names = new Map<string, string>();
  for (const holder of holders) names.set(holder.id, holder.name);
  for (const customer of customers) names.set(customer.employeeId, customer.employeeName);
  const people = [...names].map(([id, name]) => {
    const rows = customers.filter((customer) => customer.employeeId === id);
    const active = rows.filter((customer) => customer.status !== "invalid");
    return {
      id,
      name,
      following: active.length,
      dealt: rows.filter((customer) => customer.status === "dealt").length,
      pending: rows.filter((customer) => customer.pending && customer.status !== "invalid").length,
      tiers: { A: active.filter((customer) => customer.spendTier === "A").length, B: active.filter((customer) => customer.spendTier === "B").length, C: active.filter((customer) => customer.spendTier === "C").length }
    };
  }).sort((a, b) => b.following - a.following || b.pending - a.pending || a.name.localeCompare(b.name, "zh"));
  const active = customers.filter((customer) => customer.status !== "invalid");
  return {
    following: active.length,
    dealt: customers.filter((customer) => customer.status === "dealt").length,
    pending: customers.filter((customer) => customer.pending && customer.status !== "invalid").length,
    tiers: { A: active.filter((customer) => customer.spendTier === "A").length, B: active.filter((customer) => customer.spendTier === "B").length, C: active.filter((customer) => customer.spendTier === "C").length },
    people
  };
}

export function topBookers<T extends { name: string; count: number; turnover: bigint }>(rows: T[]): T[] {
  return rows.filter((row) => row.count > 0).sort((a, b) => (a.turnover === b.turnover ? a.name.localeCompare(b.name, "zh") : a.turnover < b.turnover ? 1 : -1)).slice(0, 3);
}

export type CustomerPeriodMode = "all" | "week" | "month";
export type CustomerDetailGroupBy = "none" | "week" | "month";
export type CustomerPeriodOption = { value: string; label: string; from: string; to: string };
export type CustomerDetailGroup = {
  key: string;
  title: string;
  tag: string;
  isCurrent: boolean;
  following: number;
  dealt: number;
  pending: number;
  items: DeskCustomer[];
};

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function addIsoDays(iso: string, days: number): string {
  if (!isIsoDate(iso)) return iso;
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function weekStartMonday(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  const [year, month, day] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const diff = (dt.getUTCDay() + 6) % 7;
  return addIsoDays(iso, -diff);
}

export function weekBounds(mondayIso: string): { from: string; to: string } {
  const start = weekStartMonday(mondayIso);
  return { from: start, to: addIsoDays(start, 6) };
}

export function shiftYearMonth(ym: string, delta: number): string {
  if (!YEAR_MONTH_RE.test(ym)) return ym;
  const [year, month] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthBounds(ym: string): { from: string; to: string } {
  if (!YEAR_MONTH_RE.test(ym)) return { from: ym, to: ym };
  const [year, month] = ym.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, "0")}`
  };
}

export function periodDaySpan(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) return 0;
  return Math.floor((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000) + 1;
}

function formatWeekOptionLabel(from: string, to: string, todayYear: string, currentWeek: string, lastWeek: string): string {
  const startText = from.slice(0, 4) !== todayYear ? from.replaceAll("-", "/") : from.slice(5).replace("-", "/");
  const endText = to.slice(0, 4) !== todayYear && to.slice(0, 4) !== from.slice(0, 4)
    ? to.replaceAll("-", "/")
    : to.slice(5).replace("-", "/");
  const tag = from === currentWeek ? "（本周）" : from === lastWeek ? "（上周）" : "";
  return `${startText} ~ ${endText}${tag}`;
}

export function buildCustomerWeekOptions(today: string, customers: readonly DeskCustomer[], minRecentWeeks = 12): CustomerPeriodOption[] {
  if (!isIsoDate(today)) return [];
  const currentWeek = weekStartMonday(today);
  const lastWeek = addIsoDays(currentWeek, -7);
  const todayYear = today.slice(0, 4);
  const weekStarts = new Set<string>();
  for (let i = 0; i < Math.max(1, minRecentWeeks); i += 1) {
    weekStarts.add(addIsoDays(currentWeek, -7 * i));
  }
  for (const customer of customers) {
    if (!isIsoDate(customer.createdOn)) continue;
    const monday = weekStartMonday(customer.createdOn);
    if (monday <= currentWeek) weekStarts.add(monday);
  }
  return [...weekStarts]
    .sort((a, b) => b.localeCompare(a))
    .map((monday) => {
      const { from, to } = weekBounds(monday);
      return {
        value: from,
        label: formatWeekOptionLabel(from, to, todayYear, currentWeek, lastWeek),
        from,
        to
      };
    });
}

export function buildCustomerMonthOptions(today: string, customers: readonly DeskCustomer[], minRecentMonths = 6): CustomerPeriodOption[] {
  if (!isIsoDate(today)) return [];
  const currentMonth = today.slice(0, 7);
  const lastMonth = shiftYearMonth(currentMonth, -1);
  const months = new Set<string>();
  for (let i = 0; i < Math.max(1, minRecentMonths); i += 1) {
    months.add(shiftYearMonth(currentMonth, -i));
  }
  for (const customer of customers) {
    if (!isIsoDate(customer.createdOn)) continue;
    const ym = customer.createdOn.slice(0, 7);
    if (YEAR_MONTH_RE.test(ym) && ym <= currentMonth) months.add(ym);
  }
  return [...months]
    .sort((a, b) => b.localeCompare(a))
    .map((ym) => {
      const { from, to } = monthBounds(ym);
      const [year, month] = ym.split("-");
      const tag = ym === currentMonth ? "（本月）" : ym === lastMonth ? "（上月）" : "";
      return {
        value: ym,
        label: `${year}年${Number(month)}月${tag}`,
        from,
        to
      };
    });
}

export function resolveCustomerPeriodRange(mode: CustomerPeriodMode, weekStart: string, month: string): { from: string; to: string } | null {
  if (mode === "all") return null;
  if (mode === "week") return isIsoDate(weekStart) ? weekBounds(weekStart) : null;
  return YEAR_MONTH_RE.test(month) ? monthBounds(month) : null;
}

export function filterCustomersByPeriod(customers: readonly DeskCustomer[], range: { from: string; to: string } | null): DeskCustomer[] {
  if (!range) return [...customers];
  return customers.filter((customer) => customer.createdOn >= range.from && customer.createdOn <= range.to);
}

export function stableCustomerRoster(customers: readonly DeskCustomer[], holders: readonly { id: string; name: string }[]): { id: string; name: string }[] {
  const names = new Map<string, string>();
  for (const holder of holders) {
    if (holder.id) names.set(holder.id, holder.name);
  }
  for (const customer of customers) {
    if (customer.employeeId) names.set(customer.employeeId, customer.employeeName);
  }
  return [...names].map(([id, name]) => ({ id, name }));
}

export function groupCustomerDetails(
  rows: readonly DeskCustomer[],
  groupBy: Exclude<CustomerDetailGroupBy, "none">,
  today: string
): CustomerDetailGroup[] {
  const currentWeek = isIsoDate(today) ? weekStartMonday(today) : "";
  const lastWeek = currentWeek ? addIsoDays(currentWeek, -7) : "";
  const currentMonth = isIsoDate(today) ? today.slice(0, 7) : "";
  const lastMonth = currentMonth ? shiftYearMonth(currentMonth, -1) : "";

  const sorted = [...rows].sort((a, b) => b.createdOn.localeCompare(a.createdOn) || a.id.localeCompare(b.id));
  const grouped = new Map<string, CustomerDetailGroup>();

  for (const row of sorted) {
    const validDate = isIsoDate(row.createdOn);
    const key = !validDate
      ? "unknown"
      : groupBy === "week"
        ? weekStartMonday(row.createdOn)
        : row.createdOn.slice(0, 7);

    let group = grouped.get(key);
    if (!group) {
      let title = "日期未登记";
      let tag = "";
      if (key !== "unknown") {
        if (groupBy === "week") {
          const bounds = weekBounds(key);
          title = `${bounds.from} ~ ${bounds.to}`;
          if (key === currentWeek) tag = "本周";
          else if (key === lastWeek) tag = "上周";
        } else {
          const [year, month] = key.split("-");
          title = `${year}年${Number(month)}月`;
          if (key === currentMonth) tag = "本月";
          else if (key === lastMonth) tag = "上月";
        }
      }
      group = {
        key,
        title,
        tag,
        isCurrent: tag === "本周" || tag === "本月",
        following: 0,
        dealt: 0,
        pending: 0,
        items: []
      };
      grouped.set(key, group);
    }

    group.items.push(row);
    group.following += 1;
    if (row.status === "dealt") group.dealt += 1;
    if (row.pending) group.pending += 1;
  }

  return [...grouped.values()].sort((a, b) => {
    if (a.key === "unknown") return 1;
    if (b.key === "unknown") return -1;
    return b.key.localeCompare(a.key);
  });
}
