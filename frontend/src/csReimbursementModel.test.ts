import { describe, expect, it } from "vitest";
import {
  claimProofCount,
  countActiveStaffFilters,
  formatStaffProofLabel,
  invalidFieldOrFallback,
  staffClaimCostAttribution,
  staffReimbursementTone,
  validateStaffFilterRange,
} from "./csReimbursementModel";

describe("csReimbursementModel", () => {
  it("maps all 8 staff reimbursement statuses and historical stage to semantic tones", () => {
    expect(staffReimbursementTone("已报销")).toBe("emerald");
    expect(staffReimbursementTone("主管已退回")).toBe("danger");
    expect(staffReimbursementTone("财务已退回")).toBe("danger");

    for (const status of ["待主管提交", "待财务核对", "待报销", "部分报销", "历史待核实"]) {
      expect(staffReimbursementTone(status)).toBe("amber");
    }
  });

  it("reads proof count from either proofIds or proofs", () => {
    expect(claimProofCount({ proofIds: ["p1", "p2"] })).toBe(2);
    expect(claimProofCount({ proofs: ["data:image/png;base64,abc"] })).toBe(1);
    expect(claimProofCount({ proofIds: [], proofs: [] })).toBe(0);
    expect(claimProofCount({})).toBe(0);
  });

  it("formats proof count label for regular and historical claims", () => {
    expect(formatStaffProofLabel(2)).toBe("凭证 2 张");
    expect(formatStaffProofLabel(1, "historical")).toBe("凭证 1 张");
    expect(formatStaffProofLabel(0, "historical")).toBe("无截图");
    expect(formatStaffProofLabel(0, "supervisor")).toBe("无凭证");
    expect(formatStaffProofLabel(0)).toBe("无凭证");
  });

  it("validates staff filter date range against reversed dates and today", () => {
    expect(validateStaffFilterRange("2026-12-01", "2026-12-02", "2026-12-02")).toEqual({});
    expect(validateStaffFilterRange("2026-12-05", "2026-12-02", "2026-12-02")).toEqual({
      from: "开始日期不能晚于今天",
      to: "结束日期不能早于开始日期",
    });
    expect(validateStaffFilterRange("2026-12-01", "2026-12-08", "2026-12-02")).toEqual({
      to: "结束日期不能晚于今天",
    });
    expect(validateStaffFilterRange("2026-12-02", "2026-12-01", "2026-12-02")).toEqual({
      to: "结束日期不能早于开始日期",
    });
  });

  it("counts active advanced staff filters without status or search", () => {
    expect(countActiveStaffFilters({ claimType: "", category: "", from: "", to: "" })).toBe(0);
    expect(countActiveStaffFilters({ claimType: "business", category: "advance", from: "2026-12-01", to: "" })).toBe(3);
  });

  it("describes cost attribution for every claim type and stage", () => {
    expect(staffClaimCostAttribution({ stage: "historical", claimType: "live_room" })).toBe("历史导入单（以原始记录与财务核对为准）");
    expect(staffClaimCostAttribution({ expenseId: "exp-1", claimType: "business" })).toBe("关联原费用，不重复计入成本");
    expect(staffClaimCostAttribution({ claimType: "live_room" })).toBe("不计入单笔订单成本");
    expect(staffClaimCostAttribution({ claimType: "business", postedExpenseId: "reim-exp-1" })).toBe("已计入该订单成本");
    expect(staffClaimCostAttribution({ claimType: "business", postedExpenseId: "" })).toBe("财务确认后计入该订单成本");
    expect(staffClaimCostAttribution({ claimType: "welfare", status: "approved" })).toBe("已从当月订单总净利润扣除（开单后可转绑）");
    expect(staffClaimCostAttribution({ claimType: "welfare", status: "pending" })).toBe("财务确认后从当月订单总净利润扣除");
    expect(staffClaimCostAttribution({ claimType: "office" })).toBe("不计入订单成本");
  });

  it("returns fallback label for empty or whitespace invalid lead fields", () => {
    expect(invalidFieldOrFallback("  语言不通  ")).toBe("语言不通");
    expect(invalidFieldOrFallback("   ")).toBe("未记录");
    expect(invalidFieldOrFallback(null)).toBe("未记录");
  });
});
