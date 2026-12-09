import type { PoolClient } from 'pg';
import { addMoney } from './money.js';
import { textField } from './commerce.js';

export function depositCreditSql(orderIdSql: string) {
  return `COALESCE((SELECT sum(dt.amount) FROM order_deposit_transfers dt
    WHERE dt.target_order_id=${orderIdSql} AND dt.revoked_at IS NULL),0)`;
}

export async function orderPaid(c: PoolClient, id: string) {
  const { rows: [row] } = await c.query<{ paid: string }>(`
    SELECT (COALESCE((SELECT sum(credit_amount) FROM customer_payments
      WHERE order_id=$1 AND voided_at IS NULL AND verify_status <> 'rejected'),0)
      + ${depositCreditSql("$1")})::text AS paid`, [id]);
  return row.paid;
}

export function orderIdentity(b: Record<string, unknown>) {
  const isPrivate = b.dealChannel === 'private';
  return {
    personaCode: textField(b.personaCode ?? '', '人设ID', 64, false),
    liveRoomCode: isPrivate ? '' : textField(b.liveRoomCode ?? '', '直播间编号', 64, true),
    hostName: isPrivate ? '' : textField(b.hostName ?? '', '主播姓名', 64, true),
    customerCode: textField(b.customerCode ?? '', '客户ID', 64, false)
  };
}
export async function effectiveDue(c: PoolClient, id: string, base: string): Promise<string> {
  const row = (await c.query("SELECT COALESCE(sum(customer_amount),0)::text AS total FROM order_charges WHERE order_id=$1 AND voided_at IS NULL", [id])).rows[0];
  return addMoney([base, row.total]);
}
export async function syncOrderAmounts(c: PoolClient, id: string) {
  await c.query(`UPDATE orders SET amount=(SELECT COALESCE(sum(price_cny+buying_fee_cny),0) FROM order_items WHERE order_id=$1)+(SELECT COALESCE(sum(amount_cny),0) FROM order_charges WHERE order_id=$1 AND voided_at IS NULL),updated_at=now(),review_version=review_version+1 WHERE id=$1`, [id]);
  await c.query('UPDATE order_details SET version=version+1 WHERE order_id=$1', [id]);
}
