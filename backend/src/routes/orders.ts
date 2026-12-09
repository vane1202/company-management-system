import { createHash, randomUUID } from "node:crypto";
import express, { Router } from "express";
import { liveRoomSql } from "../lib/liveRoomIdentity.js";
import type { Pool, PoolClient } from "pg";
import { readableOrderTeamScope, textField, uuid, writeOrder } from "../lib/commerce.js";
import { buildMergeFreightPlan, selectMergePrimaryOrder } from "../lib/businessClosures.js";
import { depositCreditSql } from "../lib/orderLifecycle.js";
import { insertOrderWithGeneratedRef } from "../lib/orderRef.js";
import { bookingCancelledSql, depositPerformanceEventsSql } from "../lib/orderPerformance.js";
import { writeAudit } from "../audit.js";
import { query, queryOne, withTransaction } from "../db.js";
import { businessToday, isIsoDate, toDateOnly } from "../lib/dates.js";
import { addMoney, centsToMoney, formatMoney, moneyToCents, parseMoney } from "../lib/money.js";
import { recordSubmission, reviewPublicFields } from "../lib/review.js";
import { HttpError, type OrderStatus } from "../types.js";
import { isBossOrAdmin, managedTeamIds, type Actor } from "../users.js";
import type { AppConfig } from "../config.js";

function decodeShippingDataUrl(value: unknown) {
  if (typeof value !== "string") throw new HttpError(400, "快递截图格式无效");
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new HttpError(400, "快递截图仅支持 JPG、PNG 或 WebP");
  const [, mime, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  const valid =
    mime === "image/png"
      ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
      : mime === "image/jpeg"
        ? bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid || bytes.toString("base64") !== encoded || bytes.length < 12 || bytes.length > 8 * 1024 * 1024) {
    throw new HttpError(400, "快递截图损坏或超过 8 MB");
  }
  return { mime, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function syncOrderShippingCost(c: PoolClient, orderId: string) {
  await c.query(
    `UPDATE orders
        SET shipping_cost = COALESCE((SELECT sum(amount_cny) FROM order_expenses WHERE order_id = $1 AND voided_at IS NULL AND category = 'shipping'), 0),
            updated_at = now(),
            review_version = review_version + 1
      WHERE id = $1`,
    [orderId]
  );
  await c.query("UPDATE order_details SET version = version + 1 WHERE order_id = $1", [orderId]);
}

const STATUSES: OrderStatus[] = ["placed", "in_production", "shipped", "refunded"];

export function createOrderRouter(db: Pool, config: AppConfig): Router {
  const router = Router();

  router.use((req, _res, next) => {
    const actor = req.actor!;
    if (!["cs", "boss", "cs_supervisor"].includes(actor.role)) {
      next(new HttpError(403, "无权访问订单"));
      return;
    }
    next();
  });

  router.get("/", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const targetId = req.query.userId ? String(req.query.userId) : "";
      if (targetId && actor.role !== "cs_supervisor") assertCanViewOrders(actor, targetId);
      const userFilter = actor.role === "cs" ? actor.id : targetId;
      const scopes = actor.role === "cs_supervisor" ? await managedTeamIds(db, actor) : null;
      const filters = readFilters(req.query);
      // The clerk's list uses the same agreed-currency balance as the order detail.
      const balanceColumn = actor.role === "cs" ? `,
        d.customer_currency, (d.customer_due + COALESCE((SELECT sum(c.customer_amount) FROM order_charges c
          WHERE c.order_id=o.id AND c.voided_at IS NULL),0)
          - COALESCE((SELECT sum(p.credit_amount) FROM customer_payments p
          WHERE p.order_id=o.id AND p.voided_at IS NULL AND p.verify_status <> 'rejected'),0) - credit.amount)::text AS customer_balance` : "";
      const { rows, adjustments } = await withTransaction(db, async client => {
      const rows = await query(
        client,
        `SELECT o.*${balanceColumn},
            EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL) AS cancelled,
            ${bookingCancelledSql("o.id")} AS performance_cancelled,
            EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.sourcing_no_settle) AS has_sourcing_no_settle,
            (CASE WHEN d.order_id IS NULL THEN o.amount ELSE COALESCE((SELECT sum(i.price_cny+i.buying_fee_cny)
               FROM order_items i WHERE i.order_id=o.id),o.amount) END)::numeric(14,2)::text AS booking_amount,
            d.persona_code,d.persona_name,${liveRoomSql("d.live_room_code")} AS live_room_code,
            d.host_name,d.customer_code,d.operator_name,d.deal_channel,d.project_line,u.display_name,
            u.service_account_label AS wechat_id,u.account_kind,t.id::text AS team_id,t.name AS team_name,t.is_active AS team_is_active,
            d.order_id IS NOT NULL AS workflow_enabled,d.shipped_on,d.customer_due::text AS customer_due,
            d.customer_currency AS order_currency,(pay.base_paid+credit.amount)::text AS base_paid,
            credit.amount::text AS deposit_credit,pay.base_payment_count,
            (pay.has_split_payment OR credit.amount>0) AS has_split_payment,pay.has_full_payment,pay.charge_paid,chg.charge_due,
            sb.ship_date AS batch_ship_date,sb.primary_order_id AS batch_primary_order_id,
            po.order_ref AS batch_primary_order_ref,sb.freight_amount::text AS batch_freight_amount,
            (CASE WHEN sb.id IS NULL THEN 0 ELSE (SELECT count(*)::int FROM orders so WHERE so.shipment_batch_id=sb.id) END) AS batch_order_count
          FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN order_details d ON d.order_id=o.id
          LEFT JOIN shipment_batches sb ON sb.id=o.shipment_batch_id LEFT JOIN orders po ON po.id=sb.primary_order_id
          LEFT JOIN LATERAL (
            SELECT m.team_id FROM team_memberships m WHERE m.user_id=o.user_id AND m.start_date<=o.business_date
              AND (m.end_date IS NULL OR m.end_date>=o.business_date) ORDER BY m.start_date DESC LIMIT 1
          ) mem ON TRUE LEFT JOIN teams t ON t.id=COALESCE(o.performance_team_id,mem.team_id)
          CROSS JOIN LATERAL (SELECT ${depositCreditSql("o.id")} AS amount) credit
          LEFT JOIN LATERAL (
            SELECT COALESCE(sum(p.credit_amount) FILTER (WHERE p.after_sale_charge_id IS NULL),0) AS base_paid,
              count(*) FILTER (WHERE p.after_sale_charge_id IS NULL)::int AS base_payment_count,
              COALESCE(bool_or(p.after_sale_charge_id IS NULL AND p.purpose IN ('deposit','balance')),false) AS has_split_payment,
              COALESCE(bool_or(p.after_sale_charge_id IS NULL AND p.purpose='full'),false) AS has_full_payment,
              COALESCE(sum(p.credit_amount) FILTER (WHERE p.after_sale_charge_id IS NOT NULL),0)::numeric(14,2)::text AS charge_paid
            FROM customer_payments p WHERE p.order_id=o.id AND p.voided_at IS NULL AND p.verify_status <> 'rejected'
          ) pay ON TRUE LEFT JOIN LATERAL (
            SELECT COALESCE(sum(c.customer_amount),0)::numeric(14,2)::text AS charge_due
            FROM order_charges c WHERE c.order_id=o.id AND c.voided_at IS NULL
          ) chg ON TRUE
          WHERE ($1 = '' OR o.user_id::text = $1)
            AND ($2::date IS NULL OR o.business_date >= $2)
            AND ($3::date IS NULL OR o.business_date <= $3)
            AND ($4::uuid[] IS NULL OR ${readableOrderTeamScope(4)})
            AND ($5='' OR o.status::text=$5)
          ORDER BY o.business_date DESC, o.created_at DESC`,
        [userFilter, filters.from, filters.to, scopes, filters.status]
      );
      const adjustments = await query<{ id: string; date: string; kind: "transfer" | "revoke"; orderId: string; orderRef: string; dealChannel: string; amountCny: string; transferredAmount: string; currency: string }>(client,
        `SELECT event.id, event.business_date::text AS date, event.kind, o.id AS "orderId", o.order_ref AS "orderRef",
          COALESCE(d.deal_channel,'live') AS "dealChannel", event.amount_cny::text AS "amountCny",
          event.transferred_amount::text AS "transferredAmount", event.currency
         FROM (${depositPerformanceEventsSql}) event JOIN orders o ON o.id=event.source_order_id
         LEFT JOIN order_details d ON d.order_id=o.id
         WHERE ($1='' OR o.user_id::text=$1) AND ($2::date IS NULL OR event.business_date >= $2)
           AND ($3::date IS NULL OR event.business_date <= $3)
           AND ($4::uuid[] IS NULL OR ${readableOrderTeamScope(4)}) AND ($5='' OR o.status::text=$5)
         ORDER BY event.business_date DESC, event.id, event.kind`,
        [userFilter, filters.from, filters.to, scopes, filters.status]);
      return { rows, adjustments };
      }, true);
      const effective = rows.filter(row => !row.performance_cancelled && row.status !== "refunded");
      res.json({ orders: rows.map(serializeOrder), adjustments, totals: {
        amount: addMoney(rows.map(row => String(row.amount))),
        refunds: addMoney(rows.filter(row => row.status === "refunded" && !row.cancelled).map(row => String(row.amount))),
        cancelled: addMoney(rows.filter(row => row.performance_cancelled).map(row => String(row.amount))),
        turnover: addMoney([...effective.map(row => String(row.booking_amount)), ...adjustments.map(row => row.amountCny)]),
        turnoverCount: effective.length
      } });
    } catch (error) {
      next(error);
    }
  });

  router.get("/export", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const userFilter = actor.role === "cs" ? actor.id : String(req.query.userId ?? "");
      const scopes = actor.role === "cs_supervisor" ? await managedTeamIds(db, actor) : null;
      const filters = readFilters(req.query);
      const rows = await query(
        db,
        `SELECT o.*,EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL) AS cancelled,d.persona_code,d.persona_name,${liveRoomSql("d.live_room_code")} AS live_room_code,d.host_name,d.customer_code,d.operator_name,u.service_account_label AS wechat_id,u.display_name FROM orders o
           JOIN users u ON u.id = o.user_id LEFT JOIN order_details d ON d.order_id=o.id
          WHERE ($1 = '' OR o.user_id::text = $1)
            AND ($2::date IS NULL OR o.business_date >= $2)
            AND ($3::date IS NULL OR o.business_date <= $3)
            AND ($4::uuid[] IS NULL OR ${readableOrderTeamScope(4)})
            AND ($5='' OR o.status::text=$5)
          ORDER BY o.business_date, o.order_ref`,
        [userFilter, filters.from, filters.to, scopes, filters.status]
      );
      const lines = ["业务日,订单标识,录入人,人设ID,人设,直播间编号,主播,客户ID,对接客服,归属接待账号,客户备注,金额,状态,跑单状态,定制,商品成本,工费,运费"];
      for (const row of rows) {
        lines.push(
          [
            toDateOnly(row.business_date),
            csv(String(row.order_ref)),
            csv(String(row.display_name)),
            ...[row.persona_code,row.persona_name,row.live_room_code,row.host_name,row.customer_code,row.operator_name,row.wechat_id].map(v=>csv(String(v??""))),
            csv(String(row.customer_label ?? "")),
            money(row.amount),
            row.status,
            row.cancelled?'已跑单':'正常',
            row.is_custom ? "是" : "否",
            money(row.custom_product_cost),
            money(row.labor_cost),
            money(row.shipping_cost)
          ].join(",")
        );
      }
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", "attachment; filename=orders.csv");
      res.send(`\uFEFF${lines.join("\n")}`);
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs" && !isBossOrAdmin(actor)) throw new HttpError(403, "只有客服可以录入订单");
      const payload = readOrderBody(req.body, config);
      const targetId = String(req.body?.userId ?? actor.id);
      if (targetId !== actor.id && !isBossOrAdmin(actor)) throw new HttpError(403, "只能录入本人订单");
      try {
        const result = await withTransaction(db, async (client) => {
          const { orderRef, result: saved } = await insertOrderWithGeneratedRef(
            client,
            {
              dealChannel: payload.dealChannel,
              businessDate: payload.businessDate,
              timezone: config.businessTimezone,
              explicitOrderRef: payload.orderRef
            },
            async (allocatedRef) =>
              queryOne(
                client,
                `INSERT INTO orders (
                    user_id, business_date, order_ref, customer_label, amount, status, is_custom,
                    custom_product_cost, labor_cost, shipping_cost, note, last_submitted_by
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                 RETURNING *`,
                [
                  targetId,
                  payload.businessDate,
                  allocatedRef,
                  payload.customerLabel,
                  payload.amount,
                  payload.status,
                  payload.isCustom,
                  payload.customProductCost,
                  payload.laborCost,
                  payload.shippingCost,
                  payload.note,
                  actor.id
                ]
              )
          );
          await recordSubmission(client, {
            table: "orders",
            entityType: "order",
            id: String(saved!.id),
            actorId: actor.id,
            changed: true,
            isNew: true,
            ip: req.ip
          });
          await writeAudit(client, {
            actorId: actor.id,
            action: "order_create",
            entityType: "order",
            entityId: saved!.id,
            after: { orderRef, amount: payload.amount, status: payload.status },
            ip: req.ip
          });
          const fresh = await queryOne(client, "SELECT * FROM orders WHERE id = $1", [saved!.id]);
          return serializeOrder(fresh ?? saved);
        });
        res.status(201).json({ order: result });
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, "订单标识已存在，不能重复录入");
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post("/merge-ship", express.json({ limit: "21mb" }), async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs") throw new HttpError(403, "仅归属客服可办理合并发货");
      const b = req.body ?? {};
      const rawIds = Array.isArray(b.orderIds) ? b.orderIds : [];
      const orderIds = [...new Set(rawIds.map((item: unknown) => uuid(item)))];
      if (orderIds.length < 2 || orderIds.length > 50) {
        throw new HttpError(400, "合并发货请选择 2 至 50 笔未发货订单");
      }
      const today = businessToday(new Date(), config.businessTimezone);
      const shipDate = String(b.shipDate ?? "");
      if (!isIsoDate(shipDate) || shipDate > today) {
        throw new HttpError(400, "实际发货日期无效或晚于今日");
      }
      const freightCny = centsToMoney(moneyToCents(parseMoney(String(b.freightAmount ?? "0"), "公用运费")));
      if (!Array.isArray(b.proofs) || b.proofs.length < 1 || b.proofs.length > 3) {
        throw new HttpError(400, "请上传 1 至 3 张快递记录截图");
      }
      const decodedProofs = b.proofs.map(decodeShippingDataUrl);
      const requestKey = b.requestKey ? uuid(b.requestKey) : randomUUID();

      const result = await withTransaction(db, async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["merge-ship:" + requestKey]);
        const replayed = (
          await c.query<{ id: string; primary_order_id: string; ship_date: unknown; freight_amount: string }>(
            "SELECT id, primary_order_id, ship_date, freight_amount::text FROM shipment_batches WHERE request_key=$1",
            [requestKey]
          )
        ).rows[0];
        if (replayed) {
          const pri = (await c.query<{ order_ref: string }>("SELECT order_ref FROM orders WHERE id=$1", [replayed.primary_order_id])).rows[0];
          const countRow = (await c.query<{ cnt: string }>("SELECT count(*)::text AS cnt FROM orders WHERE shipment_batch_id=$1", [replayed.id])).rows[0];
          return {
            batchId: replayed.id,
            primaryOrderId: replayed.primary_order_id,
            primaryOrderRef: pri?.order_ref ?? "",
            shipDate: toDateOnly(replayed.ship_date),
            freightAmount: formatMoney(replayed.freight_amount),
            orderCount: Number(countRow?.cnt ?? orderIds.length),
            replayed: true
          };
        }

        const locked = (
          await c.query<{
            id: string;
            user_id: string;
            customer_lead_id: string | null;
            order_ref: string;
            business_date: unknown;
            created_at: unknown;
            status: string;
            shipment_batch_id: string | null;
            shipped_on: unknown;
            has_details: boolean;
            cancelled: boolean;
          }>(
            `SELECT o.id,
                    o.user_id,
                    o.customer_lead_id,
                    o.order_ref,
                    o.business_date,
                    o.created_at,
                    o.status,
                    o.shipment_batch_id,
                    d.shipped_on,
                    (d.order_id IS NOT NULL) AS has_details,
                    EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL) AS cancelled
               FROM orders o
               LEFT JOIN order_details d ON d.order_id=o.id
              WHERE o.id = ANY($1::uuid[])
              ORDER BY o.id
              FOR UPDATE OF o`,
            [orderIds]
          )
        ).rows;
        if (locked.length !== orderIds.length) {
          throw new HttpError(404, "部分所选订单不存在，请刷新后重试");
        }
        const customerIds = new Set(locked.map((row) => row.customer_lead_id).filter(Boolean));
        if (locked.some((row) => row.user_id !== actor.id)) {
          throw new HttpError(403, "只能合并本人经办账号下的订单");
        }
        if (locked.some((row) => !row.customer_lead_id) || customerIds.size !== 1) {
          throw new HttpError(400, "合并发货须选择同一位客户名下的有效订单");
        }
        if (locked.some((row) => !row.has_details)) {
          throw new HttpError(409, "包含历史简版订单，暂不支持合并发货");
        }
        if (locked.some((row) => row.cancelled || row.status === "refunded")) {
          throw new HttpError(409, "跑单或退款订单不能参与合并发货");
        }
        if (locked.some((row) => row.status === "shipped" || row.shipped_on || row.shipment_batch_id)) {
          throw new HttpError(409, "所选订单中存在已发货记录，请刷新后核对");
        }

        const candidates = locked.map((row) => ({
          id: String(row.id),
          orderRef: String(row.order_ref),
          businessDate: toDateOnly(row.business_date),
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at ?? "")
        }));
        const plan = buildMergeFreightPlan(candidates, shipDate, freightCny);
        const customerId = String(locked[0].customer_lead_id);
        const batchId = randomUUID();
        await c.query(
          `INSERT INTO shipment_batches(id, customer_id, ship_date, primary_order_id, freight_amount, request_key, created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7)`,
          [batchId, customerId, plan.expenseBusinessDate, plan.primaryOrder.id, plan.freightCny, requestKey, actor.id]
        );

        const primaryProofIds: string[] = [];
        for (const row of candidates) {
          await c.query(
            `UPDATE orders SET status='shipped', shipment_batch_id=$2, updated_at=now(), review_version=review_version+1 WHERE id=$1`,
            [row.id, batchId]
          );
          await c.query(`UPDATE order_details SET shipped_on=$2, version=version+1 WHERE order_id=$1`, [row.id, shipDate]);
          for (const [idx, shot] of decodedProofs.entries()) {
            const existingAtt = (
              await c.query<{ id: string }>(
                "SELECT id FROM order_attachments WHERE order_id=$1 AND sha256=$2",
                [row.id, shot.sha256]
              )
            ).rows[0];
            let attId = existingAtt?.id;
            if (!attId) {
              const cnt = Number(
                (await c.query("SELECT count(*) FROM order_attachments WHERE order_id=$1 AND kind='shipping_proof'", [row.id])).rows[0].count
              );
              if (cnt < 3) {
                const inserted = (
                  await c.query<{ id: string }>(
                    `INSERT INTO order_attachments(order_id, item_id, filename, mime_type, image_bytes, sha256, created_by, kind)
                     VALUES($1, NULL, $2, $3, $4, $5, $6, 'shipping_proof') RETURNING id`,
                    [row.id, `合并发货快递截图-${idx + 1}`, shot.mime, shot.bytes, shot.sha256, actor.id]
                  )
                ).rows[0];
                attId = inserted.id;
              }
            }
            if (row.id === plan.primaryOrder.id && attId) primaryProofIds.push(attId);
          }
        }
        await c.query("UPDATE shipment_batches SET proof_image_ids=$2 WHERE id=$1", [batchId, primaryProofIds]);

        if (moneyToCents(plan.freightCny) > 0n) {
          const expenseId = randomUUID();
          const expNote = `合并发货批次（共 ${candidates.length} 单：${candidates.map((x) => x.orderRef).join("、")}），运费计入主单 ${plan.primaryOrder.orderRef}`;
          const payloadHash = createHash("sha256")
            .update(JSON.stringify({ batchId, primaryOrderId: plan.primaryOrder.id, freightCny: plan.freightCny, shipDate }))
            .digest("hex");
          await c.query(
            `INSERT INTO order_expenses(id, order_id, business_date, category, label, amount_cny, created_by, request_key, payload_hash, counterparty, note, payment_tracking_started)
             VALUES($1,$2,$3,'shipping',$4,$5,$6,$7,$8,'',$9,TRUE)`,
            [expenseId, plan.primaryOrder.id, plan.expenseBusinessDate, plan.expenseLabel, plan.freightCny, actor.id, randomUUID(), payloadHash, expNote]
          );
          await c.query("UPDATE shipment_batches SET freight_expense_id=$2 WHERE id=$1", [batchId, expenseId]);
          await syncOrderShippingCost(c, plan.primaryOrder.id);
        }

        await writeAudit(c, {
          actorId: actor.id,
          action: "order_merge_ship",
          entityType: "shipment_batch",
          entityId: batchId,
          after: {
            customerId,
            shipDate,
            primaryOrderId: plan.primaryOrder.id,
            primaryOrderRef: plan.primaryOrder.orderRef,
            freightAmount: plan.freightCny,
            orderIds: candidates.map((x) => x.id)
          },
          ip: req.ip
        });

        return {
          batchId,
          primaryOrderId: plan.primaryOrder.id,
          primaryOrderRef: plan.primaryOrder.orderRef,
          shipDate,
          freightAmount: plan.freightCny,
          orderCount: candidates.length
        };
      });

      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/unship", async (req, res, next) => {
    try {
      const id = uuid(req.params.id);
      const reason = textField(req.body?.reason ?? "客户取消发货 / 退回未发货", "取消发货原因", 500);
      const result = await withTransaction(db, async (c) => {
        const { order, details } = await writeOrder(c, req.actor!, id);
        if (order.status !== "shipped" && !details.shipped_on) {
          throw new HttpError(409, "当前订单尚未发货，无需取消发货");
        }
        const batchId = order.shipment_batch_id ? String(order.shipment_batch_id) : null;
        if (batchId) {
          const batch = (
            await c.query<{ id: string; primary_order_id: string; freight_expense_id: string | null }>(
              "SELECT id, primary_order_id, freight_expense_id FROM shipment_batches WHERE id=$1 FOR UPDATE",
              [batchId]
            )
          ).rows[0];
          const remaining = (
            await c.query<{ id: string; order_ref: string; business_date: unknown; created_at: unknown }>(
              `SELECT o.id, o.order_ref, o.business_date, o.created_at
                 FROM orders o
                WHERE o.shipment_batch_id=$1 AND o.id<>$2
                ORDER BY o.id
                FOR UPDATE OF o`,
              [batchId, id]
            )
          ).rows.map((r) => ({
            id: String(r.id),
            orderRef: String(r.order_ref),
            businessDate: toDateOnly(r.business_date),
            createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at ?? "")
          }));
          if (batch?.freight_expense_id) {
            const expLocked = (
              await c.query<{ locked: boolean }>(
                `SELECT (
                   EXISTS(SELECT 1 FROM supplier_payments p WHERE p.expense_id=$1 AND p.voided_at IS NULL)
                   OR EXISTS(SELECT 1 FROM warehouse_bills w WHERE w.expense_id=$1 AND w.status<>'rejected')
                   OR EXISTS(SELECT 1 FROM warehouse_lines w WHERE w.expense_id=$1)
                 ) AS locked`,
                [batch.freight_expense_id]
              )
            ).rows[0]?.locked;
            if (remaining.length === 0) {
              if (expLocked) {
                throw new HttpError(409, "原合并发货运费已关联付款或库房结账，请先由财务或库房处理");
              }
              await c.query(
                "UPDATE order_expenses SET voided_at=now(), void_reason=$2 WHERE id=$1 AND voided_at IS NULL",
                [batch.freight_expense_id, reason]
              );
            } else if (String(batch.primary_order_id) === id) {
              if (expLocked) {
                throw new HttpError(409, "主单运费已关联付款或库房结账，请先由财务或库房处理后再移出主单");
              }
              const nextPrimary = selectMergePrimaryOrder(remaining);
              await c.query(
                "UPDATE order_expenses SET order_id=$2, label=$3 WHERE id=$1 AND voided_at IS NULL",
                [batch.freight_expense_id, nextPrimary.id, `合并发货运费（共 ${remaining.length} 单）`]
              );
              await c.query("UPDATE shipment_batches SET primary_order_id=$2, updated_at=now() WHERE id=$1", [
                batchId,
                nextPrimary.id
              ]);
              await syncOrderShippingCost(c, nextPrimary.id);
            } else {
              await c.query(
                "UPDATE order_expenses SET label=$2 WHERE id=$1 AND voided_at IS NULL",
                [batch.freight_expense_id, `合并发货运费（共 ${remaining.length} 单）`]
              );
            }
          } else if (batch && String(batch.primary_order_id) === id && remaining.length > 0) {
            const nextPrimary = selectMergePrimaryOrder(remaining);
            await c.query("UPDATE shipment_batches SET primary_order_id=$2, updated_at=now() WHERE id=$1", [
              batchId,
              nextPrimary.id
            ]);
          }
        }

        // 自动撤出库房端尚未打包提交的成品队列项
        await c.query(
          "DELETE FROM warehouse_lines WHERE order_id=$1 AND queue_kind='finished' AND status='priced'",
          [id]
        );
        await c.query(
          "UPDATE orders SET status='placed', shipment_batch_id=NULL WHERE id=$1",
          [id]
        );
        await c.query("UPDATE order_details SET shipped_on=NULL WHERE order_id=$1", [id]);
        await c.query("DELETE FROM order_attachments WHERE order_id=$1 AND kind='shipping_proof'", [id]);
        await syncOrderShippingCost(c, id);

        await writeAudit(c, {
          actorId: req.actor!.id,
          action: "order_unship",
          entityType: "order",
          entityId: id,
          after: { reason, previousBatchId: batchId },
          ip: req.ip
        });
        return { id, status: "placed", unshipped: true };
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const existing = await queryOne<Record<string, unknown>>(db, "SELECT * FROM orders WHERE id = $1", [
        req.params.id
      ]);
      if (!existing) throw new HttpError(404, "订单不存在");
      if ((await db.query("SELECT 1 FROM order_details WHERE order_id=$1", [existing.id])).rowCount) throw new HttpError(409, "明细订单请使用订单档案操作，金额由料子明细自动计算");
      if (existing.user_id !== actor.id && !isBossOrAdmin(actor)) {
        throw new HttpError(403, "无权修改该订单");
      }
      const payload = readOrderBody({ ...existingMapped(existing), ...req.body, orderRef: existing.order_ref }, config, true);
      const unchanged =
        toDateOnly(existing.business_date) === payload.businessDate &&
        (existing.customer_label ?? null) === payload.customerLabel &&
        Number(existing.amount) === Number(payload.amount) &&
        String(existing.status) === payload.status &&
        Boolean(existing.is_custom) === payload.isCustom &&
        Number(existing.custom_product_cost) === Number(payload.customProductCost) &&
        Number(existing.labor_cost) === Number(payload.laborCost) &&
        Number(existing.shipping_cost) === Number(payload.shippingCost) &&
        (existing.note ?? null) === payload.note;
      if (unchanged) {
        res.json({ order: serializeOrder(existing) });
        return;
      }
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const saved = await queryOne(
          client,
          `UPDATE orders SET
              business_date = $1, customer_label = $2, amount = $3, status = $4,
              is_custom = $5, custom_product_cost = $6, labor_cost = $7, shipping_cost = $8, note = $9,
              updated_at = now()
            WHERE id = $10
            RETURNING *`,
          [
            payload.businessDate,
            payload.customerLabel,
            payload.amount,
            payload.status,
            payload.isCustom,
            payload.customProductCost,
            payload.laborCost,
            payload.shippingCost,
            payload.note,
            existing.id
          ]
        );
        await recordSubmission(client, {
          table: "orders",
          entityType: "order",
          id: String(existing.id),
          actorId: actor.id,
          changed: true,
          isNew: false,
          ip: req.ip
        });
        await writeAudit(client, {
          actorId: actor.id,
          action: "order_update",
          entityType: "order",
          entityId: String(existing.id),
          before: { orderRef: existing.order_ref, amount: existing.amount, status: existing.status },
          after: { orderRef: payload.orderRef, amount: payload.amount, status: payload.status },
          ip: req.ip
        });
        const fresh = await queryOne(client, "SELECT * FROM orders WHERE id = $1", [existing.id]);
        await client.query("COMMIT");
        res.json({ order: serializeOrder(fresh ?? saved) });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      if (isUniqueViolation(error)) next(new HttpError(409, "订单标识已存在，不能重复录入"));
      else next(error);
    }
  });

  return router;
}

function readFilters(query: Record<string, unknown>) {
  const from = String(query.from ?? "");
  const to = String(query.to ?? "");
  const status = String(query.status ?? "");
  if (query.reviewStatus) throw new HttpError(400, "审核筛选已停用");
  if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to)) throw new HttpError(400, "日期区间无效");
  if (status && !STATUSES.includes(status as OrderStatus)) throw new HttpError(400, "订单状态无效");
  return { from: from || null, to: to || null, status };
}

function assertCanViewOrders(actor: Actor, targetId: string) {
  if (actor.id !== targetId && !isBossOrAdmin(actor)) {
    throw new HttpError(403, "无权查看他人订单");
  }
}

function readOrderBody(body: Record<string, unknown>, config: AppConfig, partial = false) {
  const today = businessToday(new Date(), config.businessTimezone);
  const businessDate = String(body.businessDate ?? body.business_date ?? today);
  if (!isIsoDate(businessDate) || businessDate > today) throw new HttpError(400, "业务日无效");
  const orderRef = String(body.orderRef ?? body.order_ref ?? "").trim();
  if (orderRef.length > 64) throw new HttpError(400, "请填写不超过 64 字的订单标识");
  const dealChannel = body.dealChannel ?? body.deal_channel;
  const customerLabelRaw = body.customerLabel ?? body.customer_label;
  const customerLabel = customerLabelRaw ? String(customerLabelRaw).trim().slice(0, 64) : null;
  const amount = parseMoney(body.amount ?? "0", "消费金额");
  const status = String(body.status ?? "placed") as OrderStatus;
  if (!STATUSES.includes(status)) throw new HttpError(400, "订单状态无效");
  const isCustom = Boolean(body.isCustom ?? body.is_custom);
  const customProductCost = parseMoney(body.customProductCost ?? body.custom_product_cost ?? "0", "定制商品成本");
  const laborCost = parseMoney(body.laborCost ?? body.labor_cost ?? "0", "工费");
  const shippingCost = parseMoney(body.shippingCost ?? body.shipping_cost ?? "0", "运费");
  const note = body.note ? String(body.note).slice(0, 500) : null;
  void partial;
  return {
    businessDate,
    orderRef,
    dealChannel,
    customerLabel,
    amount,
    status,
    isCustom,
    customProductCost,
    laborCost,
    shippingCost,
    note
  };
}

function existingMapped(row: Record<string, unknown>) {
  return {
    businessDate: toDateOnly(row.business_date),
    orderRef: row.order_ref,
    customerLabel: row.customer_label,
    amount: money(row.amount),
    status: row.status,
    isCustom: row.is_custom,
    customProductCost: money(row.custom_product_cost),
    laborCost: money(row.labor_cost),
    shippingCost: money(row.shipping_cost),
    note: row.note
  };
}

function serializeOrder(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    workflowEnabled: Boolean(row.workflow_enabled),
    customerLeadId: row.customer_lead_id ?? null,
    shipmentBatchId: row.shipment_batch_id ?? null,
    shipmentBatch: row.shipment_batch_id ? {
      id: String(row.shipment_batch_id),
      shipDate: toDateOnly(row.batch_ship_date),
      primaryOrderId: String(row.batch_primary_order_id),
      primaryOrderRef: String(row.batch_primary_order_ref ?? ""),
      freightAmount: money(row.batch_freight_amount ?? "0"),
      orderCount: Number(row.batch_order_count ?? 0),
      isPrimary: String(row.batch_primary_order_id) === String(row.id)
    } : null,
    customerBalance: row.customer_balance == null ? undefined : String(row.customer_balance),
    customerCurrency: row.order_currency ?? row.customer_currency ?? undefined,
    hasOpenBalance: row.customer_balance == null ? undefined : Number(row.customer_balance) > 0,
    userId: row.user_id,
    personaCode:row.persona_code,personaName:row.persona_name,liveRoomCode:row.live_room_code,hostName:row.host_name,customerCode:row.customer_code,operatorName:row.operator_name,dealChannel:row.deal_channel,projectLine:row.project_line,materialCostCny:row.material_cost_cny==null?null:money(row.material_cost_cny),materialLotNo:row.material_lot_no??"",hasSourcingNoSettle:Boolean(row.has_sourcing_no_settle),
    displayName: row.display_name,
    wechatId: row.wechat_id,
    accountKind: row.account_kind,
    performanceTeamId: row.performance_team_id ?? null,
    teamId: row.team_id ?? null,
    teamName: row.team_name ?? null,
    teamIsActive: row.team_is_active == null ? true : Boolean(row.team_is_active),
    cancelled: Boolean(row.cancelled),
    performanceCancelled: row.performance_cancelled == null ? undefined : Boolean(row.performance_cancelled),
    depositTransferCancelled: row.performance_cancelled === false && Boolean(row.cancelled),
    depositCredit: row.deposit_credit == null ? undefined : money(row.deposit_credit),
    bookingAmount: row.booking_amount == null ? undefined : String(row.booking_amount),
    ...(row.base_paid === undefined ? {} : {
      shippedOn: row.shipped_on == null ? null : toDateOnly(row.shipped_on),
      customerDue: row.customer_due == null ? null : money(row.customer_due),
      basePaid: money(row.base_paid),
      basePaymentCount: Number(row.base_payment_count ?? 0),
      hasSplitPayment: Boolean(row.has_split_payment),
      hasFullPayment: Boolean(row.has_full_payment),
      chargeDue: money(row.charge_due ?? "0"),
      chargePaid: money(row.charge_paid ?? "0")
    }),
    businessDate: toDateOnly(row.business_date),
    orderRef: row.order_ref,
    customerLabel: row.customer_label,
    amount: money(row.amount),
    status: row.status,
    isCustom: row.is_custom,
    customProductCost: money(row.custom_product_cost),
    laborCost: money(row.labor_cost),
    shippingCost: money(row.shipping_cost),
    note: row.note,
    updatedAt: row.updated_at,
    ...reviewPublicFields(row)
  };
}

function emptyDate(value: unknown): string | null {
  const text = String(value ?? "");
  return text && isIsoDate(text) ? text : null;
}

function money(value: unknown): string {
  return formatMoney(value);
}

function csv(value: string): string {
  if(/^[=+@-]/.test(value))value="'"+value;
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "23505";
}
