export type StaffReimTone = "emerald" | "amber" | "danger";

export function staffReimbursementTone(status: string): StaffReimTone {
  if (status === "已报销") return "emerald";
  if (status === "主管已退回" || status === "财务已退回") return "danger";
  return "amber";
}

export function claimProofCount(claim: { proofIds?: readonly string[]; proofs?: readonly string[] }): number {
  return claim.proofIds?.length || claim.proofs?.length || 0;
}

export function formatStaffProofLabel(count: number, stage?: string): string {
  if (count > 0) return `凭证 ${count} 张`;
  return stage === "historical" ? "无截图" : "无凭证";
}

export function validateStaffFilterRange(from: string, to: string, today: string): { from?: string; to?: string } {
  const errors: { from?: string; to?: string } = {};
  if (from && from > today) {
    errors.from = "开始日期不能晚于今天";
  }
  if (to && to > today) {
    errors.to = "结束日期不能晚于今天";
  } else if (from && to && from > to) {
    errors.to = "结束日期不能早于开始日期";
  }
  return errors;
}

export function countActiveStaffFilters(filters: {
  claimType: string;
  category: string;
  from: string;
  to: string;
}): number {
  return [filters.claimType, filters.category, filters.from, filters.to].filter(Boolean).length;
}

export function staffClaimCostAttribution(claim: {
  stage?: string;
  expenseId?: string;
  claimType: string;
  postedExpenseId?: string;
  status?: string;
}): string {
  if (claim.stage === "historical") return "历史导入单（以原始记录与财务核对为准）";
  if (claim.expenseId) return "关联原费用，不重复计入成本";
  if (claim.claimType === "live_room") return "不计入单笔订单成本";
  if (claim.claimType === "business") {
    return claim.postedExpenseId ? "已计入该订单成本" : "财务确认后计入该订单成本";
  }
  if (claim.claimType === "welfare") {
    return claim.status === "approved"
      ? "已从当月订单总净利润扣除（开单后可转绑）"
      : "财务确认后从当月订单总净利润扣除";
  }
  return "不计入订单成本";
}

export function invalidFieldOrFallback(value?: string | null): string {
  return value?.trim() ? value.trim() : "未记录";
}
