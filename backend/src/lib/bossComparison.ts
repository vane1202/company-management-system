import { addDays, daysInMonth, diffDays } from "./dates.js";

export type BossComparisonPeriod = {
  from: string;
  to: string;
  label: string;
};

/**
 * Resolves the baseline comparison window matching the active period preset
 * (or equivalent custom day span), with month-end clamping for shorter prior months.
 */
export function resolveBossComparisonPeriod(
  preset: string | undefined,
  from: string,
  to: string
): BossComparisonPeriod {
  if (preset === "day" || (!preset && from === to)) {
    return {
      from: addDays(from, -1),
      to: addDays(to, -1),
      label: "较昨日同期"
    };
  }
  if (preset === "week") {
    return {
      from: addDays(from, -7),
      to: addDays(to, -7),
      label: "较上周同期"
    };
  }
  if (preset === "month") {
    const [year, month, day] = from.split("-").map(Number);
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevPrefix = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
    const prevMaxDay = daysInMonth(`${prevPrefix}-01`);
    const startDay = Math.min(day, prevMaxDay);
    const endDay = Math.min(Number(to.slice(8, 10)), prevMaxDay);
    return {
      from: `${prevPrefix}-${String(startDay).padStart(2, "0")}`,
      to: `${prevPrefix}-${String(Math.max(startDay, endDay)).padStart(2, "0")}`,
      label: "较上月同期"
    };
  }
  const span = diffDays(from, to) + 1;
  return {
    from: addDays(from, -span),
    to: addDays(from, -1),
    label: "较上期"
  };
}

/**
 * Resolves the daily trend range for the prior comparison baseline:
 * single-day selections expand trend to 7 days ending at `to`, so the
 * prior trend shifts back 7 days (`[to-13 .. to-7]`); multi-day selections
 * match `prevPeriod`.
 */
export function resolveBossPrevTrendRange(
  from: string,
  to: string,
  prevPeriod: { from: string; to: string }
): { from: string; to: string } {
  if (from === to) {
    return { from: addDays(to, -13), to: addDays(to, -7) };
  }
  return { from: prevPeriod.from, to: prevPeriod.to };
}

/** Returns the earliest ISO date among non-empty arguments. */
export function earliestIsoDate(...dates: string[]): string {
  const valid = dates.filter(Boolean);
  if (!valid.length) throw new Error("至少需要一个日期");
  return valid.reduce((min, cur) => (cur < min ? cur : min), valid[0]);
}
