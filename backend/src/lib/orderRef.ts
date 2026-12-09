import type { PoolClient } from "pg";
import { HttpError } from "../types.js";
import { businessToday, isIsoDate } from "./dates.js";

export type OrderRefPrefix = "ZBJ" | "ST" | "ORD";

export const ORDER_REF_MAX_RETRIES = 5;

export function resolveOrderRefPrefix(dealChannel: unknown): OrderRefPrefix {
  const normalized = typeof dealChannel === "string" ? dealChannel.trim().toLowerCase() : "";
  if (normalized === "live") return "ZBJ";
  if (normalized === "private") return "ST";
  return "ORD";
}

export function normalizeOrderRefDate(businessDate: unknown, timezone: string): string {
  const raw =
    businessDate === undefined || businessDate === null || String(businessDate).trim() === ""
      ? businessToday(new Date(), timezone)
      : String(businessDate).trim();
  if (!isIsoDate(raw)) {
    throw new HttpError(400, "日期无效");
  }
  return raw.replaceAll("-", "");
}

export function formatOrderRef(prefix: OrderRefPrefix, yyyymmdd: string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) {
    throw new Error(`Invalid order sequence: ${seq}`);
  }
  return `${prefix}-${yyyymmdd}-${String(seq).padStart(3, "0")}`;
}

export function parseOrderRefSeq(
  orderRef: string,
  prefix: OrderRefPrefix,
  yyyymmdd: string
): number | null {
  const head = `${prefix}-${yyyymmdd}-`;
  if (!orderRef.startsWith(head)) return null;
  const suffix = orderRef.slice(head.length);
  if (!/^\d{1,9}$/.test(suffix)) return null;
  const parsed = Number.parseInt(suffix, 10);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export async function queryMaxOrderRefSeq(
  client: Pick<PoolClient, "query">,
  prefix: OrderRefPrefix,
  yyyymmdd: string
): Promise<number> {
  const headLike = `${prefix}-${yyyymmdd}-%`;
  const seqRegex = `^${prefix}-${yyyymmdd}-[0-9]{1,9}$`;
  const { rows } = await client.query<{ max_seq: string }>(
    `SELECT COALESCE(
        MAX(CASE WHEN order_ref ~ $2 THEN CAST(split_part(order_ref, '-', 3) AS BIGINT) ELSE NULL END),
        0
      )::text AS max_seq
       FROM orders
      WHERE order_ref LIKE $1`,
    [headLike, seqRegex]
  );
  const parsed = Number.parseInt(rows[0]?.max_seq ?? "0", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export function isOrderRefUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  if ((error as { code?: unknown }).code !== "23505") return false;
  const constraint =
    "constraint" in error && typeof (error as { constraint?: unknown }).constraint === "string"
      ? (error as { constraint: string }).constraint
      : "";
  return !constraint || constraint === "orders_order_ref_key";
}

export type GenerateOrderRefOptions = {
  dealChannel: unknown;
  businessDate?: unknown;
  timezone: string;
  explicitOrderRef?: string;
  maxRetries?: number;
};

export async function insertOrderWithGeneratedRef<T>(
  client: Pick<PoolClient, "query">,
  options: GenerateOrderRefOptions,
  insertFn: (orderRef: string) => Promise<T>
): Promise<{ orderRef: string; result: T }> {
  const explicit = typeof options.explicitOrderRef === "string" ? options.explicitOrderRef.trim() : "";
  if (explicit) {
    const result = await insertFn(explicit);
    return { orderRef: explicit, result };
  }

  const prefix = resolveOrderRefPrefix(options.dealChannel);
  const yyyymmdd = normalizeOrderRefDate(options.businessDate, options.timezone);
  const maxRetries = Math.max(1, options.maxRetries ?? ORDER_REF_MAX_RETRIES);

  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    `order-ref:${prefix}-${yyyymmdd}`
  ]);

  let minNextSeq = 1;
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const currentMax = await queryMaxOrderRefSeq(client, prefix, yyyymmdd);
    const nextSeq = Math.max(currentMax + 1, minNextSeq);
    const candidateRef = formatOrderRef(prefix, yyyymmdd, nextSeq);

    await client.query("SAVEPOINT order_ref_alloc");
    try {
      const result = await insertFn(candidateRef);
      await client.query("RELEASE SAVEPOINT order_ref_alloc");
      return { orderRef: candidateRef, result };
    } catch (error) {
      await client.query("ROLLBACK TO SAVEPOINT order_ref_alloc");
      await client.query("RELEASE SAVEPOINT order_ref_alloc");
      if (isOrderRefUniqueViolation(error)) {
        if (attempt < maxRetries) {
          minNextSeq = nextSeq + 1;
          continue;
        }
        throw new HttpError(409, "订单编号并发冲突，请稍后重试");
      }
      throw error;
    }
  }

  throw new HttpError(409, "订单编号并发冲突，请稍后重试");
}
