export type BasicTeam = {
  id: string;
  name: string;
  isActive?: boolean;
};

export type PerformanceTeamOption = {
  id: string;
  name: string;
  label: string;
  isActive: boolean;
};

export function formatTeamDisplayName(name: string | null | undefined, isActive?: boolean | null): string {
  const clean = String(name ?? "").trim();
  if (!clean) return "";
  return isActive === false ? `${clean}（已停用）` : clean;
}

/**
 * Build selectable team options for creating or editing an order.
 * Active teams appear with their normal names; if editing a historical order whose
 * current team was deactivated, prepend it as a fallback option labeled "（已停用）"
 * so saving unrelated edits does not lose or overwrite the historical team assignment.
 */
export function buildPerformanceTeamOptions(
  activeTeams: readonly BasicTeam[],
  current?: { id?: string | null; name?: string | null; isActive?: boolean | null } | null
): PerformanceTeamOption[] {
  const options: PerformanceTeamOption[] = [];
  const seen = new Set<string>();
  const currentId = String(current?.id ?? "").trim();

  if (currentId && !activeTeams.some((team) => team.id === currentId)) {
    const fallbackName = String(current?.name ?? "").trim() || "原归属小组";
    const isInactive = current?.isActive === false || !activeTeams.some((team) => team.id === currentId);
    seen.add(currentId);
    options.push({
      id: currentId,
      name: fallbackName,
      label: isInactive ? `${fallbackName}（已停用）` : fallbackName,
      isActive: !isInactive,
    });
  }

  for (const team of activeTeams) {
    if (!team.id || seen.has(team.id) || team.isActive === false) continue;
    seen.add(team.id);
    options.push({
      id: team.id,
      name: team.name,
      label: team.name,
      isActive: true,
    });
  }

  return options;
}

/**
 * Keep active teams always visible in breakdown views; auto-hide inactive teams
 * when they have zero orders, zero spend, and zero fans in the selected date range.
 */
export function filterBreakdownTeams<
  T extends {
    isActive?: boolean;
    orderCount: number;
    fansCount?: number;
    spendCents?: bigint;
    spendAmount?: number;
  }
>(rows: T[]): T[] {
  return rows.filter((row) => {
    if (row.isActive !== false) return true;
    const hasOrders = row.orderCount > 0;
    const hasFans = (row.fansCount ?? 0) > 0;
    const hasSpend = row.spendCents != null ? row.spendCents > 0n : (row.spendAmount ?? 0) > 0;
    return hasOrders || hasFans || hasSpend;
  });
}
