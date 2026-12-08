export function bookingCancelledSql(orderId: string) {
  return `EXISTS (
    SELECT 1 FROM order_cancellations cancellation
    WHERE cancellation.order_id=${orderId} AND cancellation.voided_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM order_deposit_transfers transfer WHERE transfer.cancellation_id=cancellation.id)
  )`;
}

export const depositPerformanceEventsSql = `
  SELECT transfer.id, transfer.source_order_id, transfer.target_order_id,
    event.business_date, event.kind, event.amount_cny,
    transfer.amount AS transferred_amount, transfer.currency
  FROM order_deposit_transfers transfer
  JOIN order_cancellations cancellation ON cancellation.id=transfer.cancellation_id
  CROSS JOIN LATERAL (VALUES
    (transfer.business_date, 'transfer', -cancellation.base_amount_cny),
    (transfer.revoked_on, 'revoke', cancellation.base_amount_cny)
  ) event(business_date, kind, amount_cny)
  WHERE event.business_date IS NOT NULL`;

export function transferredAtSql(orderId: string, date: string) {
  return `EXISTS (SELECT 1 FROM order_deposit_transfers transfer WHERE transfer.source_order_id=${orderId}
    AND transfer.business_date <= ${date} AND (transfer.revoked_on IS NULL OR transfer.revoked_on > ${date}))`;
}

export function depositCreditAtSql(orderId: string, date: string) {
  return `COALESCE((SELECT SUM(transfer.amount) FROM order_deposit_transfers transfer WHERE transfer.target_order_id=${orderId}
    AND transfer.business_date <= ${date} AND (transfer.revoked_on IS NULL OR transfer.revoked_on > ${date})),0)`;
}
