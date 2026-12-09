export type DeactivationTarget = {
  id: string;
  name: string;
  isActive: boolean;
};

export type BlockingEmployee = {
  id: string;
  displayName: string;
};

export type DeactivationValidationResult =
  | { ok: true; unchanged: boolean }
  | { ok: false; status: number; error: string };

/**
 * Validate whether a CS team can be deactivated without leaving in-service CS staff
 * unattached or turning off the final active team in the system.
 */
export function validateTeamDeactivation(input: {
  targetTeam: DeactivationTarget | null;
  activeTeamCount: number;
  blockingEmployees: BlockingEmployee[];
}): DeactivationValidationResult {
  const { targetTeam, activeTeamCount, blockingEmployees } = input;
  if (!targetTeam) {
    return { ok: false, status: 404, error: "小组不存在" };
  }
  if (!targetTeam.isActive) {
    return { ok: true, unchanged: true };
  }
  if (blockingEmployees.length > 0) {
    const names = blockingEmployees
      .slice(0, 3)
      .map((emp) => emp.displayName)
      .filter(Boolean)
      .join("、");
    const suffix = blockingEmployees.length > 3 ? " 等" : "";
    const namesPart = names ? `（${names}${suffix}）` : "";
    return {
      ok: false,
      status: 409,
      error: `该小组下仍有 ${blockingEmployees.length} 名在职员工${namesPart}，请先在员工账号中调组或停用后再关闭小组`,
    };
  }
  if (activeTeamCount <= 1) {
    return {
      ok: false,
      status: 409,
      error: "系统中至少保留一个启用中的小组，不能停用最后一个小组",
    };
  }
  return { ok: true, unchanged: false };
}

/**
 * Active teams always remain visible in comparative breakdowns; inactive teams are
 * shown only when they have activity in the selected period.
 */
export function shouldShowTeamInBreakdown(row: {
  isActive: boolean;
  orderCount: number;
  spendCents: bigint;
  fansCount: number;
}): boolean {
  if (row.isActive) return true;
  return row.orderCount > 0 || row.spendCents > 0n || row.fansCount > 0;
}
