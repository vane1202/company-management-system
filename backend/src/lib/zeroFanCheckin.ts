import type { PoolClient } from "pg";
import { writeAudit } from "../audit.js";

export const zeroFanPage = "今日零进粉";

// Serialize check-ins, withdrawals and lead creation within an account's business day.
export async function lockZeroFanDay(client: PoolClient, userId: string, date: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`fan-zero:${userId}:${date}`]);
}

export async function removeZeroFanCheckin(client: PoolClient, userId: string, date: string, action: string, ip?: string) {
  const { rows } = await client.query<{ id: string }>(
    "DELETE FROM fan_reports WHERE user_id = $1 AND business_date = $2::date AND page_name = $3 AND added_count = 0 RETURNING id",
    [userId, date, zeroFanPage]
  );
  for (const row of rows) {
    await writeAudit(client, {
      actorId: userId, action, entityType: "fan_report", entityId: row.id,
      before: { businessDate: date, addedCount: 0, pageName: zeroFanPage }, ip
    });
  }
}
