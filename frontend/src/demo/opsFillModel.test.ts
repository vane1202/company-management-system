import { describe, expect, it } from "vitest";
import {
  computeConsultCostUsd,
  countLowBalanceAccounts,
  isAdAccountLowBalance,
  resolveOpsConsultCostUpdate,
  restoreOpsConsultCost,
} from "./opsFillModel";

describe("opsFillModel", () => {
  it("evaluates low-balance alerts only for active accounts below threshold", () => {
    expect(isAdAccountLowBalance({ balance_usd: "20.00" })).toBe(true); // defaults to 50.00 threshold
    expect(isAdAccountLowBalance({ balance_usd: "50.00", low_balance_threshold_usd: "50.00" })).toBe(false);
    expect(isAdAccountLowBalance({ balance_usd: "49.99", low_balance_threshold_usd: "50.00", is_active: true })).toBe(true);
    expect(isAdAccountLowBalance({ balance_usd: "10.00", low_balance_threshold_usd: "50.00", is_active: false })).toBe(false);

    expect(
      countLowBalanceAccounts([
        { code: "A", name: "A", opened_on: "2026-11-01", opening_usd: "100", topped_usd: "0", spent_usd: "0", balance_usd: "100.00", low_balance_threshold_usd: "50.00", is_active: true },
        { code: "B", name: "B", opened_on: "2026-11-01", opening_usd: "20", topped_usd: "0", spent_usd: "0", balance_usd: "20.00", low_balance_threshold_usd: "50.00", is_active: true },
        { code: "C", name: "C", opened_on: "2026-11-01", opening_usd: "5", topped_usd: "0", spent_usd: "0", balance_usd: "5.00", low_balance_threshold_usd: "50.00", is_active: false },
      ])
    ).toBe(1);
  });

  it("auto-calculates consultCostUsd and preserves manual overrides", () => {
    expect(computeConsultCostUsd("25", "4")).toBe("6.25");
    expect(computeConsultCostUsd("25", "0")).toBe("");
    expect(computeConsultCostUsd("abc", "2")).toBe("");

    let state = resolveOpsConsultCostUpdate(
      { spendUsd: "", consultCount: "", consultCostUsd: "", mode: "none" },
      { spendUsd: "30.00" }
    );
    expect(state.mode).toBe("none");

    state = resolveOpsConsultCostUpdate(state, { consultCount: "4" });
    expect(state.mode).toBe("auto");
    expect(state.consultCostUsd).toBe("7.50");

    state = resolveOpsConsultCostUpdate(state, { consultCount: "0" });
    expect(state.mode).toBe("none");
    expect(state.consultCostUsd).toBe("");

    state = resolveOpsConsultCostUpdate(state, { consultCount: "5" });
    expect(state.consultCostUsd).toBe("6.00");

    // Manual override
    state = resolveOpsConsultCostUpdate(state, { consultCostUsd: "9.99" });
    expect(state.mode).toBe("manual");
    expect(state.consultCostUsd).toBe("9.99");

    state = resolveOpsConsultCostUpdate(state, { spendUsd: "100" });
    expect(state.mode).toBe("manual");
    expect(state.consultCostUsd).toBe("9.99");

    const restored = restoreOpsConsultCost(state.spendUsd, state.consultCount);
    expect(restored.mode).toBe("auto");
    expect(restored.consultCostUsd).toBe("20.00");
  });
});
