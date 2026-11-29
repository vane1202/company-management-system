import type { AdAccount } from "../api";

export const AD_PLATFORMS = ["Facebook", "TikTok", "Google", "Instagram", "YouTube", "其他"] as const;
export const DEFAULT_LOW_BALANCE_THRESHOLD = "50.00";

export type ConsultCostMode = "none" | "auto" | "manual";

export function normalizeThresholdUsd(value: unknown, fallback = DEFAULT_LOW_BALANCE_THRESHOLD): string {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num.toFixed(2) : fallback;
}

/**
 * Only active ad accounts whose balance is strictly below their threshold trigger low-balance alerts.
 */
export function isAdAccountLowBalance(account: {
  balance_usd?: string | null;
  low_balance_threshold_usd?: string | null;
  is_active?: boolean | null;
}): boolean {
  if (account.is_active === false) return false;
  if (account.balance_usd == null || account.balance_usd === "") return false;
  const balance = Number(account.balance_usd);
  const threshold = Number(account.low_balance_threshold_usd ?? DEFAULT_LOW_BALANCE_THRESHOLD);
  if (!Number.isFinite(balance) || !Number.isFinite(threshold)) return false;
  return balance < threshold;
}

export function countLowBalanceAccounts(accounts: readonly AdAccount[] | null | undefined): number {
  if (!accounts?.length) return 0;
  return accounts.filter(isAdAccountLowBalance).length;
}

/**
 * Compute per-consultation cost in USD: (spendUsd / consultCount).toFixed(2) when consultCount > 0.
 */
export function computeConsultCostUsd(spendUsd: string, consultCount: string): string {
  const s = spendUsd.trim();
  const c = consultCount.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return "";
  if (!/^[1-9]\d*$/.test(c)) return "";
  const spendNum = Number(s);
  const consultNum = Number(c);
  if (!Number.isFinite(spendNum) || !Number.isFinite(consultNum) || consultNum <= 0) return "";
  return (spendNum / consultNum).toFixed(2);
}

export function resolveOpsConsultCostUpdate(
  current: { spendUsd: string; consultCount: string; consultCostUsd: string; mode: ConsultCostMode },
  patch: Partial<{ spendUsd: string; consultCount: string; consultCostUsd: string }>
): { spendUsd: string; consultCount: string; consultCostUsd: string; mode: ConsultCostMode } {
  const next = { ...current, ...patch };
  if (patch.consultCostUsd !== undefined) {
    return { ...next, mode: patch.consultCostUsd.trim() === "" ? "none" : "manual" };
  }
  if (next.mode !== "manual" && (patch.spendUsd !== undefined || patch.consultCount !== undefined)) {
    const computed = computeConsultCostUsd(next.spendUsd, next.consultCount);
    if (computed !== "") {
      return { ...next, consultCostUsd: computed, mode: "auto" };
    }
    if (current.mode === "auto") {
      return { ...next, consultCostUsd: "", mode: "none" };
    }
  }
  return next;
}

export function restoreOpsConsultCost(
  spendUsd: string,
  consultCount: string
): { consultCostUsd: string; mode: ConsultCostMode } {
  const computed = computeConsultCostUsd(spendUsd, consultCount);
  return { consultCostUsd: computed, mode: computed ? "auto" : "none" };
}
