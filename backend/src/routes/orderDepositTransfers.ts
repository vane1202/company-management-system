import express, { type Request, type Router } from "express";
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { writeAudit } from "../audit.js";
import { withTransaction } from "../db.js";
import { amount, cancellationOrder, hashPayload, textField, uuid, visibleOrder, writeOrder } from "../lib/commerce.js";
import { businessToday } from "../lib/dates.js";
import { assertDepositTransferReversible, planDepositTransfer, transferableDeposit, type TransferOrderSnapshot } from "../lib/depositTransferPolicy.js";
import { centsToMoney, moneyToCents } from "../lib/money.js";
import { depositCreditSql } from "../lib/orderLifecycle.js";
import { HttpError, type PublicUser } from "../types.js";

type LockedOrder = Awaited<ReturnType<typeof writeOrder>>;
type CreateOrder = (client: PoolClient, req: Request, body: Record<string, unknown>) => Promise<{ id: string; orderRef?: string; itemIds?: string[] }>;
type TouchOrder = (client: PoolClient, id: string) => Promise<void>;

const photoParser = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" });
const activeDeposit = (orderSql: string) => `EXISTS(SELECT 1 FROM order_deposit_transfers dt
  WHERE dt.source_order_id=${orderSql} AND dt.revoked_at IS NULL)`;
const proofColumn = `(SELECT a.id FROM order_attachments a WHERE a.payment_id=p.id
  AND a.kind='payment_proof' ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS proof_id`;

async function requestLock(c: PoolClient, key: string) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('deposit-transfer:' || $1,0))", [key]);
}

async function payments(c: PoolClient, id: string) {
  return (await c.query(`
    SELECT p.id,p.amount,p.currency,p.credit_amount,p.purpose,p.verify_status,p.voided_at,p.payment_date,
           p.after_sale_charge_id,p.is_prepay_deduction,p.prepay_overpay_cny,${proofColumn}
    FROM customer_payments p WHERE p.order_id=$1 ORDER BY p.id`, [id])).rows;
}

async function lockPayments(c: PoolClient, ids: string[]) {
  await c.query("SELECT id FROM customer_payments WHERE order_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE", [ids]);
}

async function financeSettlementIds(c: PoolClient, ids: string[]) {
  const { rows } = await c.query<{id:string}>(`
    SELECT DISTINCT f.id FROM settlement_allocations a
    JOIN customer_payments p ON p.id=a.payment_id JOIN finance_settlements f ON f.id=a.settlement_id
    WHERE p.order_id=ANY($1::uuid[]) AND f.voided_at IS NULL ORDER BY f.id`, [ids]);
  return rows.map(row => row.id);
}

function receiptView(row: Record<string, any>, orderId: string) {
  return {
    id: row.id, amount: row.amount, currency: row.currency, date: row.payment_date, status: row.verify_status,
    proofId: row.proof_id, proofUrl: row.proof_id ? `/api/order-records/${orderId}/attachments/${row.proof_id}` : null
  };
}

function receiptSnapshot(row: Record<string, any>) {
  return {
    id: row.id, purpose: row.purpose, currency: row.currency, creditAmount: row.credit_amount,
    status: row.verify_status, voided: Boolean(row.voided_at),
    internalCredit: Boolean(row.is_prepay_deduction || row.after_sale_charge_id),
    consumed: moneyToCents(row.prepay_overpay_cny ?? "0") > 0n
  };
}

async function orderSnapshot(c: PoolClient, data: LockedOrder): Promise<TransferOrderSnapshot> {
  const { order, details } = data;
  const { rows: [row] } = await c.query(`
    SELECT ${activeDeposit("$1")} AS transferred,
      (COALESCE((SELECT sum(credit_amount) FROM customer_payments
         WHERE order_id=$1 AND after_sale_charge_id IS NULL AND voided_at IS NULL AND verify_status <> 'rejected'),0)
       + ${depositCreditSql("$1")})::text AS paid`, [order.id]);
  return {
    id: order.id, customerId: order.customer_lead_id, currency: details.customer_currency,
    cancelled: order.cancelled, refunded: order.status === "refunded",
    shipped: Boolean(details.shipped_on || order.shipment_batch_id || order.status === "shipped"),
    transferred: row.transferred, originalDue: details.customer_due, originalPaid: row.paid
  };
}

async function settlementExists(c: PoolClient, ids: string[]) {
  const { rows: [row] } = await c.query(`
    SELECT EXISTS (SELECT 1 FROM warehouse_bills WHERE order_id=ANY($1::uuid[]) AND status <> 'rejected')
        OR EXISTS (SELECT 1 FROM warehouse_lines WHERE order_id=ANY($1::uuid[]) AND batch_id IS NOT NULL)
        OR EXISTS (SELECT 1 FROM supplier_payments p JOIN order_expenses e ON e.id=p.expense_id
                    WHERE e.order_id=ANY($1::uuid[]) AND p.voided_at IS NULL) AS settled`, [ids]);
  return Boolean(row.settled);
}

async function sourceRestrictions(c: PoolClient, id: string) {
  if (await settlementExists(c, [id])) throw new HttpError(409, "原订单已关联结算，请交财务处理");
  if ((await c.query("SELECT 1 FROM order_charges WHERE order_id=$1 AND voided_at IS NULL", [id])).rowCount) {
    throw new HttpError(409, "原订单有追加收费，请交财务处理");
  }
}

async function addOrderLink(c: PoolClient, target: LockedOrder, parent: LockedOrder, actorId: string) {
  if (parent.order.cancelled || parent.order.status === "refunded") throw new HttpError(409, "关联原订单已取消或退款");
  if (target.order.customer_lead_id !== parent.order.customer_lead_id) throw new HttpError(409, "关联原订单必须属于同一客户档案");
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('order-addon:' || $1,0))", [target.order.customer_lead_id]);
  const { rows: [existing] } = await c.query("SELECT parent_order_id FROM order_addon_links WHERE target_order_id=$1", [target.order.id]);
  if (existing?.parent_order_id === parent.order.id) return;
  if (existing) throw new HttpError(409, "目标订单已关联另一笔原订单");
  const cycle = await c.query(`
    WITH RECURSIVE ancestors(id) AS (
      SELECT $2::uuid UNION SELECT l.parent_order_id FROM order_addon_links l JOIN ancestors ON l.target_order_id=ancestors.id
    ) SELECT 1 FROM ancestors WHERE id=$1`, [target.order.id, parent.order.id]);
  if (cycle.rowCount) throw new HttpError(409, "订单的加购关系不能形成循环");
  await c.query("INSERT INTO order_addon_links(target_order_id,parent_order_id,created_by) VALUES($1,$2,$3)",
    [target.order.id, parent.order.id, actorId]);
}

async function attachStagedPhotos(c: PoolClient, key: string, sourceId: string, actorId: string, targetId: string, itemIds: string[]) {
  const { rows } = await c.query(`
    SELECT item_index,sha256 FROM order_deposit_transfer_photos
    WHERE request_key=$1 AND source_order_id=$2 AND created_by=$3 AND updated_at > now()-interval '1 day'`, [key, sourceId, actorId]);
  const photos = new Map(rows.map(row => [row.item_index, row.sha256]));
  const itemPhotos = itemIds.map((_id, index) => photos.get(index));
  if (itemPhotos.some(sha => !sha)) throw new HttpError(400, "请为每件新增商品上传开单卡截图");
  if (new Set(itemPhotos).size !== itemIds.length) throw new HttpError(400, "请为不同商品选择各自的开单卡截图");
  await c.query(`
    INSERT INTO order_attachments(order_id,item_id,filename,mime_type,image_bytes,sha256,created_by,kind)
    SELECT $4,($5::uuid[])[photo.item_index+1],photo.filename,photo.mime_type,photo.image_bytes,photo.sha256,$3,'card'
    FROM order_deposit_transfer_photos photo
    WHERE request_key=$1 AND source_order_id=$2 AND created_by=$3 AND item_index < cardinality($5::uuid[])`,
    [key, sourceId, actorId, targetId, itemIds]);
  await c.query("DELETE FROM order_deposit_transfer_photos WHERE request_key=$1 AND source_order_id=$2 AND created_by=$3",
    [key, sourceId, actorId]);
}

async function lockOrders(c: PoolClient, actor: PublicUser, ids: string[], permitSupervisor = false) {
  const rows = new Map<string, LockedOrder>();
  for (const id of [...new Set(ids)].sort()) {
    rows.set(id, await (permitSupervisor ? cancellationOrder : writeOrder)(c, actor, id));
  }
  return rows;
}

export async function assertNoActiveTransferReceipt(c: PoolClient, paymentId: string) {
  if ((await c.query(`
    SELECT 1 FROM order_deposit_transfer_receipts r JOIN order_deposit_transfers t ON t.id=r.transfer_id
    WHERE r.payment_id=$1 AND t.revoked_at IS NULL`, [paymentId])).rowCount) {
    throw new HttpError(409, "这笔定金已转单，请先撤销转单再纠正原收款");
  }
}

export async function assertNoTransferHistory(c: PoolClient, id: string) {
  if ((await c.query(`
    SELECT 1 FROM order_deposit_transfers WHERE source_order_id=$1 OR target_order_id=$1
    UNION ALL SELECT 1 FROM order_addon_links WHERE target_order_id=$1 OR parent_order_id=$1 LIMIT 1`, [id])).rowCount) {
    throw new HttpError(409, "订单已保留定金转单或加购历史，不能永久删除");
  }
}

export async function readDepositTransferHistory(c: PoolClient, actor: PublicUser, id: string) {
  const ownTeamAccess = actor.role === "cs_supervisor" && (await visibleOrder(c,actor,id)).historical_team_access;
  const { rows } = await c.query(`
    SELECT t.*, s.order_ref AS source_ref, d.order_ref AS target_ref,
      COALESCE(operator.display_name,'') AS operator_name, revoker.display_name AS revoker_name,
      COALESCE((SELECT jsonb_agg(to_jsonb(receipt) ORDER BY receipt.payment_date,receipt.id)
        FROM (SELECT p.id,p.amount,p.currency,p.payment_date,p.verify_status,r.proof_attachment_id AS proof_id
              FROM order_deposit_transfer_receipts r JOIN customer_payments p ON p.id=r.payment_id WHERE r.transfer_id=t.id) receipt), '[]'::jsonb) AS receipts
    FROM order_deposit_transfers t JOIN orders s ON s.id=t.source_order_id JOIN orders d ON d.id=t.target_order_id
    LEFT JOIN users operator ON operator.id=t.created_by LEFT JOIN users revoker ON revoker.id=t.revoked_by
    WHERE t.source_order_id=$1 OR t.target_order_id=$1 ORDER BY t.created_at DESC,t.id`, [id]);
  const { rows: links } = await c.query(`
    SELECT o.id,o.order_ref,d.customer_currency AS currency,
      (d.customer_due + COALESCE((SELECT sum(customer_amount) FROM order_charges WHERE order_id=o.id AND voided_at IS NULL),0))::text AS due,
      (COALESCE((SELECT sum(credit_amount) FROM customer_payments WHERE order_id=o.id AND voided_at IS NULL AND verify_status<>'rejected'),0)
       + ${depositCreditSql("o.id")})::text AS paid,
      (o.status='refunded' OR EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL)) AS cancelled,
      CASE WHEN l.target_order_id=$1 THEN 'parent' ELSE 'child' END AS relationship
    FROM order_addon_links l JOIN orders o ON o.id=CASE WHEN l.target_order_id=$1 THEN l.parent_order_id ELSE l.target_order_id END
    JOIN order_details d ON d.order_id=o.id WHERE l.target_order_id=$1 OR l.parent_order_id=$1
    ORDER BY o.business_date,o.order_ref`, [id]);
  const readable = new Map<string, Record<string, any> | null>();
  for (const relatedId of new Set<string>([...links.map(link => link.id), ...rows.map(row => row.source_order_id === id ? row.target_order_id : row.source_order_id)])) {
    try { readable.set(relatedId, await visibleOrder(c, actor, relatedId)); }
    catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      readable.set(relatedId, null);
    }
  }
  return {
    depositTransfers: rows.flatMap(row => {
      const counterpart = readable.get(row.source_order_id === id ? row.target_order_id : row.source_order_id);
      if (!counterpart) return [];
      return [{
        id: row.id, cancellationId: row.cancellation_id, sourceId: row.source_order_id, targetId: row.target_order_id,
        sourceRef: row.source_ref, targetRef: row.target_ref, amount: row.amount, currency: row.currency,
        reason: row.reason, businessDate: row.business_date, createdAt: row.created_at, createdBy: row.operator_name,
        revokedAt: row.revoked_at, revokedOn: row.revoked_on,
        revokedBy: row.revoker_name, revokeReason: row.revoke_reason,
        canRevoke: !row.revoked_at && Boolean(ownTeamAccess && counterpart.historical_team_access),
        receipts: row.receipts.map((receipt: Record<string, any>) => receiptView(receipt, row.source_order_id))
      }];
    }),
    relatedOrders: links.filter(link => readable.get(link.id)).map(link => ({
      id: link.id, orderRef: link.order_ref, currency: link.currency, due: link.due,
      paid: link.paid, balance: centsToMoney(moneyToCents(link.due) - moneyToCents(link.paid)),
      cancelled: link.cancelled, relationship: link.relationship
    }))
  };
}

export function mountDepositTransferRoutes(router: Router, db: Pool, timezone: string, createOrder: CreateOrder, touch: TouchOrder) {
  const mutate = (operation: (c: PoolClient, req: Request) => Promise<unknown>) =>
    (req: Request, res: express.Response, next: express.NextFunction) => {
      void withTransaction(db, c => operation(c, req)).then(result => res.json(result)).catch(next);
    };
  const audit = (c: PoolClient, req: Request, action: string, id: string, after: unknown) =>
    writeAudit(c, { actorId: req.actor!.id, action, entityType: "order", entityId: id, after, ip: req.ip });

  router.get("/:id/deposit-transfers/options", (req, res, next) => {
    void withTransaction(db, async c => {
      const actor = req.actor!;
      if (actor.role !== "cs") throw new HttpError(403, "仅归属客服可发起定金转单");
      const id = uuid(req.params.id);
      const order = await visibleOrder(c, actor, id);
      const { rows: [details] } = await c.query("SELECT * FROM order_details WHERE order_id=$1", [id]);
      if (!details) throw new HttpError(409, "旧订单缺少开单资料，无法发起定金转单");
      const source = await orderSnapshot(c, { order, details });
      const receipts = await payments(c, id);
      let transferAmount: string | undefined;
      let blockedReason: string | undefined;
      try {
        transferAmount = centsToMoney(transferableDeposit(source, receipts.map(receiptSnapshot)).total);
        await sourceRestrictions(c, id);
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        blockedReason = error.message;
      }
      const { rows: orders } = await c.query(`
        SELECT o.id,o.order_ref AS "orderRef",d.customer_currency AS currency,d.customer_due::text AS "baseDue",
          (COALESCE((SELECT sum(credit_amount) FROM customer_payments WHERE order_id=o.id AND after_sale_charge_id IS NULL
            AND voided_at IS NULL AND verify_status<>'rejected'),0) + ${depositCreditSql("o.id")})::text AS "basePaid",
          (o.status='refunded' OR EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL)) AS cancelled,
          (d.shipped_on IS NOT NULL OR o.shipment_batch_id IS NOT NULL OR o.status='shipped') AS shipped
        FROM orders o JOIN order_details d ON d.order_id=o.id WHERE o.id<>$1 AND o.customer_lead_id=$2 AND o.user_id=$3
        ORDER BY o.business_date DESC,o.order_ref`, [id, order.customer_lead_id, actor.id]);
      return { orders, receipts: receipts.filter(row => !row.voided_at && row.purpose === "deposit").map(row => receiptView(row, id)), amount: transferAmount, blockedReason };
    }, true).then(result => res.json(result)).catch(next);
  });

  router.post("/:id/deposit-transfers/staged-photo/:requestKey/:index", photoParser, mutate(async (c, req) => {
    const id = uuid(req.params.id);
    const key = uuid(req.params.requestKey);
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || index < 0 || index >= 12) throw new HttpError(400, "截图对应的商品编号无效");
    await requestLock(c, key);
    const { order } = await writeOrder(c, req.actor!, id);
    if ((await c.query("SELECT 1 FROM order_deposit_transfers WHERE request_key=$1 AND source_order_id=$2 AND created_by=$3",
      [key, id, req.actor!.id])).rowCount) return { id };
    if (order.cancelled || order.status === "refunded") throw new HttpError(409, "原订单已取消或退款");
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || bytes.length < 12) throw new HttpError(400, "请上传 JPEG、PNG 或 WebP 原图");
    const mime = bytes.subarray(0,3).equals(Buffer.from([255,216,255])) ? "image/jpeg"
      : bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? "image/png"
      : bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP" ? "image/webp" : "";
    if (!mime || mime !== req.get("content-type")?.split(";")[0]) throw new HttpError(400, "图片内容与格式不符");
    const filename = textField(req.query.filename ?? "开单卡截图", "文件名", 180).replace(/[\\/\r\n\x00-\x1f]/g, "_");
    await c.query("DELETE FROM order_deposit_transfer_photos WHERE created_by=$1 AND updated_at <= now()-interval '1 day'", [req.actor!.id]);
    const inserted = await c.query(`
      INSERT INTO order_deposit_transfer_photos(request_key,source_order_id,created_by,item_index,filename,mime_type,image_bytes,sha256)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT(request_key,item_index) DO UPDATE SET filename=EXCLUDED.filename,mime_type=EXCLUDED.mime_type,
        image_bytes=EXCLUDED.image_bytes,sha256=EXCLUDED.sha256,updated_at=now()
      WHERE order_deposit_transfer_photos.source_order_id=EXCLUDED.source_order_id
        AND order_deposit_transfer_photos.created_by=EXCLUDED.created_by`,
      [key,id,req.actor!.id,index,filename,mime,bytes,createHash("sha256").update(bytes).digest("hex")]);
    if (!inserted.rowCount) throw new HttpError(409, "图片提交标识已用于其他订单");
    return { id };
  }));

  router.post("/:id/deposit-transfers", mutate(async (c, req) => {
    const actor = req.actor!;
    if (actor.role !== "cs") throw new HttpError(403, "仅归属客服可发起定金转单");
    const id = uuid(req.params.id);
    const key = uuid(req.body?.requestKey);
    const reason = textField(req.body?.reason, "转单原因", 500);
    const targetId = req.body?.targetOrderId ? uuid(req.body.targetOrderId) : null;
    const parentId = req.body?.relatedOrderId ? uuid(req.body.relatedOrderId) : null;
    const newOrder = req.body?.newOrder;
    if (Boolean(targetId) === Boolean(newOrder) || (newOrder && (typeof newOrder !== "object" || Array.isArray(newOrder)))) {
      throw new HttpError(400, "请选择已有订单或填写一笔新订单");
    }
    if (id === targetId || id === parentId || (targetId && targetId === parentId)) throw new HttpError(400, "来源、目标及关联原订单须为不同订单");
    const hash = hashPayload({ id, targetId, parentId, reason, newOrder });
    await requestLock(c, key);
    const { rows: [previous] } = await c.query("SELECT * FROM order_deposit_transfers WHERE request_key=$1", [key]);
    if (previous) {
      if (previous.created_by !== actor.id || previous.payload_hash !== hash) throw new HttpError(409, "提交标识已用于其他转单");
      await visibleOrder(c, actor, previous.source_order_id);
      const previousTarget = await visibleOrder(c, actor, previous.target_order_id);
      return { id: previous.target_order_id, orderRef: String(previousTarget.order_ref ?? ""), transferId: previous.id, replayed: true };
    }
    const orders = await lockOrders(c, actor, [id, ...(targetId ? [targetId] : []), ...(parentId ? [parentId] : [])]);
    const source = orders.get(id)!;
    await lockPayments(c, targetId ? [id,targetId] : [id]);
    const sourceFacts = await orderSnapshot(c, source);
    const sourcePayments = await payments(c, id);
    transferableDeposit(sourceFacts, sourcePayments.map(receiptSnapshot));
    await sourceRestrictions(c, id);
    const date = businessToday(new Date(), timezone);
    const created = targetId ? null : await createOrder(c, req, {
      ...newOrder, requestKey: key, businessDate: date, customerLeadId: sourceFacts.customerId, customerLabel: source.order.customer_label
    });
    const target = created ? await writeOrder(c, actor, created.id) : orders.get(targetId!)!;
    const targetPayments = await payments(c, target.order.id);
    const plan = planDepositTransfer(sourceFacts, await orderSnapshot(c, target), sourcePayments.map(receiptSnapshot));
    const settlements = await financeSettlementIds(c, [id,target.order.id]);
    if (created) {
      if (!created.itemIds?.length) throw new HttpError(409, "新订单提交标识已使用，请重新打开转单");
      await attachStagedPhotos(c, key, id, actor.id, created.id, created.itemIds);
    }
    if (parentId) await addOrderLink(c, target, orders.get(parentId)!, actor.id);
    const { rows: [booking] } = await c.query("SELECT sum(price_cny+buying_fee_cny)::text AS amount FROM order_items WHERE order_id=$1", [id]);
    const bookingAmount = amount(booking.amount, "原开单金额", true);
    const { rows: [cancel] } = await c.query(`
      INSERT INTO order_cancellations(order_id,booked_on,base_amount_cny,reason,created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [id,date,bookingAmount,reason,actor.id]);
    const { rows: [transfer] } = await c.query(`
      INSERT INTO order_deposit_transfers(source_order_id,target_order_id,cancellation_id,amount,currency,reason,business_date,
        created_by,request_key,payload_hash,target_payments,finance_settlement_ids)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12) RETURNING id`,
      [id,target.order.id,cancel.id,plan.amount,sourceFacts.currency,reason,date,actor.id,key,hash,JSON.stringify(targetPayments),settlements]);
    const originalReceipts = sourcePayments.filter(row => plan.receiptIds.includes(row.id));
    await c.query(`
      INSERT INTO order_deposit_transfer_receipts(transfer_id,payment_id,proof_attachment_id)
      SELECT $1,payment_id,proof_id FROM unnest($2::uuid[],$3::uuid[]) AS receipt(payment_id,proof_id)`,
      [transfer.id,originalReceipts.map(row => row.id),originalReceipts.map(row => row.proof_id)]);
    await touch(c, id);
    await touch(c, target.order.id);
    await audit(c, req, "order_deposit_transfer", id, { transferId: transfer.id, targetId: target.order.id, parentId, reason, date, ...plan });
    return { id: target.order.id, orderRef: target.order.order_ref, transferId: transfer.id, itemIds: created?.itemIds };
  }));

  router.post("/:id/deposit-transfers/:transferId/revoke", mutate(async (c, req) => {
    const actor = req.actor!;
    if (actor.role !== "cs_supervisor") throw new HttpError(403, "仅两笔订单归属小组的主管可撤销定金转单");
    const id = uuid(req.params.id);
    const transferId = uuid(req.params.transferId);
    const reason = textField(req.body?.reason, "撤销原因", 500);
    const { rows: [link] } = await c.query("SELECT source_order_id,target_order_id FROM order_deposit_transfers WHERE id=$1 AND (source_order_id=$2 OR target_order_id=$2)", [transferId,id]);
    if (!link) throw new HttpError(404, "转单记录不存在");
    const orders = await lockOrders(c, actor, [link.source_order_id,link.target_order_id], true);
    const source = orders.get(link.source_order_id)!;
    const target = orders.get(link.target_order_id)!;
    const { rows: [transfer] } = await c.query("SELECT * FROM order_deposit_transfers WHERE id=$1 FOR UPDATE", [transferId]);
    if (transfer.revoked_at) return { id: transferId, replayed: true };
    await lockPayments(c, [source.order.id,target.order.id]);
    const currentPayments = await payments(c, target.order.id);
    const settlements = await financeSettlementIds(c, [source.order.id,target.order.id]);
    const { rows: [guard] } = await c.query(`
      SELECT EXISTS (SELECT 1 FROM order_deposit_transfers later WHERE later.id<>t.id AND later.revoked_at IS NULL
              AND (later.source_order_id=t.target_order_id OR later.target_order_id=t.source_order_id)) AS chained,
             target_payments IS DISTINCT FROM $2::jsonb AS payment_changed,
             finance_settlement_ids IS DISTINCT FROM $3::uuid[] AS cash_settlement
      FROM order_deposit_transfers t WHERE t.id=$1`, [transferId,JSON.stringify(currentPayments),settlements]);
    if (source.order.status === "refunded" || target.order.status === "refunded" || target.order.cancelled) {
      throw new HttpError(409, "关联订单已取消或退款，无法安全恢复，请交财务处理");
    }
    assertDepositTransferReversible({
      subsequentPayment: guard.payment_changed,
      shipment: Boolean(source.details.shipped_on || target.details.shipped_on || source.order.shipment_batch_id
        || target.order.shipment_batch_id || source.order.status === "shipped" || target.order.status === "shipped"),
      settlement: guard.cash_settlement || await settlementExists(c, [source.order.id,target.order.id]),
      subsequentTransfer: guard.chained
    });
    const date = businessToday(new Date(), timezone);
    await c.query("UPDATE order_deposit_transfers SET revoked_at=clock_timestamp(),revoked_on=$2,revoked_by=$3,revoke_reason=$4 WHERE id=$1",
      [transferId,date,actor.id,reason]);
    await c.query("UPDATE order_cancellations SET voided_at=clock_timestamp(),voided_by=$2,void_reason=$3 WHERE id=$1",
      [transfer.cancellation_id,actor.id,reason]);
    await touch(c, source.order.id);
    await touch(c, target.order.id);
    await audit(c, req, "order_deposit_transfer_revoke", source.order.id, { transferId,targetId: target.order.id,date,reason });
    return { id: transferId };
  }));
}
