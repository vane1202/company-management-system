import { useSyncExternalStore } from "react";

export type DemoGiftInventoryItem = {
  id: string;
  name: string;
  unitCost: string;
  stockQty: number;
  updatedAt: string;
};

const STORAGE_KEY = "cms-demo-gift-inventory-v1";

const DEFAULT_GIFTS: DemoGiftInventoryItem[] = [
  { id: "gift-box-jade", name: "高档翡翠锦盒", unitCost: "15.00", stockQty: 20, updatedAt: "2026-12-01T08:00:00.000Z" },
  { id: "gift-bracelet-red", name: "手工红绳编织手链", unitCost: "8.00", stockQty: 35, updatedAt: "2026-12-01T08:00:00.000Z" },
  { id: "gift-pouch-velvet", name: "绒面玉器保养礼袋", unitCost: "6.50", stockQty: 40, updatedAt: "2026-12-01T08:00:00.000Z" }
];

const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedList: DemoGiftInventoryItem[] = DEFAULT_GIFTS;

function notify() {
  cachedRaw = undefined;
  listeners.forEach((fn) => fn());
}

function moneyToCents(value: string): bigint {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value ?? "").trim());
  if (!m) return 0n;
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? "").padEnd(2, "0"));
}

function centsToMoney(c: bigint): string {
  const safe = c < 0n ? 0n : c;
  return `${safe / 100n}.${String(safe % 100n).padStart(2, "0")}`;
}

export function readDemoGiftInventory(): DemoGiftInventoryItem[] {
  if (typeof window === "undefined") return DEFAULT_GIFTS;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw && cachedList) return cachedList;
    if (!raw) {
      cachedRaw = null;
      cachedList = DEFAULT_GIFTS;
      return cachedList;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedRaw = raw;
      cachedList = DEFAULT_GIFTS;
      return cachedList;
    }
    cachedRaw = raw;
    cachedList = parsed;
    return cachedList;
  } catch {
    return DEFAULT_GIFTS;
  }
}

function writeDemoGiftInventory(items: DemoGiftInventoryItem[]) {
  if (typeof window === "undefined") return;
  try {
    const serialized = JSON.stringify(items);
    window.sessionStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedList = items;
  } catch {
    cachedList = items;
  }
  notify();
}

export function subscribeDemoGiftInventory(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDemoGiftInventory(): DemoGiftInventoryItem[] {
  return useSyncExternalStore(subscribeDemoGiftInventory, readDemoGiftInventory, () => DEFAULT_GIFTS);
}

export function stockInDemoGift(name: string, addQty: number, totalAmountCny: string): DemoGiftInventoryItem {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("请填写赠品名称");
  if (!Number.isInteger(addQty) || addQty <= 0) throw new Error("采购数量须为大于 0 的整数");
  const totalCents = moneyToCents(totalAmountCny);
  if (totalCents <= 0n) throw new Error("采购总金额须大于 0");

  const list = readDemoGiftInventory().slice();
  const idx = list.findIndex((item) => item.name.trim().toLowerCase() === cleanName.toLowerCase());
  const now = new Date().toISOString();
  if (idx >= 0) {
    const existing = list[idx];
    const newQty = existing.stockQty + addQty;
    const totalValue = BigInt(existing.stockQty) * moneyToCents(existing.unitCost) + totalCents;
    const newUnit = (totalValue + BigInt(newQty) / 2n) / BigInt(newQty);
    const updated: DemoGiftInventoryItem = {
      ...existing,
      stockQty: newQty,
      unitCost: centsToMoney(newUnit),
      updatedAt: now
    };
    list[idx] = updated;
    writeDemoGiftInventory(list);
    return updated;
  }
  const newUnit = (totalCents + BigInt(addQty) / 2n) / BigInt(addQty);
  const created: DemoGiftInventoryItem = {
    id: `gift-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    unitCost: centsToMoney(newUnit),
    stockQty: addQty,
    updatedAt: now
  };
  list.unshift(created);
  writeDemoGiftInventory(list);
  return created;
}

export function consumeDemoGift(giftId: string, qty: number): {
  gift: DemoGiftInventoryItem;
  unitCost: string;
  totalCost: string;
} {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error("赠送数量须为大于 0 的整数");
  const list = readDemoGiftInventory().slice();
  const idx = list.findIndex((item) => item.id === giftId);
  if (idx < 0) throw new Error("赠品库存项不存在");
  const target = list[idx];
  if (target.stockQty < qty) throw new Error(`「${target.name}」当前库存不足（剩余 ${target.stockQty} 件）`);
  const unitCents = moneyToCents(target.unitCost);
  const totalCost = centsToMoney(unitCents * BigInt(qty));
  const updated: DemoGiftInventoryItem = {
    ...target,
    stockQty: target.stockQty - qty,
    updatedAt: new Date().toISOString()
  };
  list[idx] = updated;
  writeDemoGiftInventory(list);
  return { gift: updated, unitCost: target.unitCost, totalCost };
}

export function restoreDemoGift(giftId: string, qty: number): void {
  if (!Number.isInteger(qty) || qty <= 0) return;
  const list = readDemoGiftInventory().slice();
  const idx = list.findIndex((item) => item.id === giftId);
  if (idx < 0) return;
  list[idx] = {
    ...list[idx],
    stockQty: list[idx].stockQty + qty,
    updatedAt: new Date().toISOString()
  };
  writeDemoGiftInventory(list);
}
