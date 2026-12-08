import { checkPrepayReversalAllowed, PREPAY_CONSUMED_BLOCK_MESSAGE } from "../lib/businessClosures.js";
import { imageBytes, sendImage } from "../imageResponse.js";
import { Router, type Request, type Response, type NextFunction } from "express";
import { commissionInputs, welfareDeductions } from "../lib/commissionInputs.js";
import { liveRoomSql } from "../lib/liveRoomIdentity.js";
import type { Pool, PoolClient } from "pg";
import { withTransaction } from "../db.js";
import type { AppConfig } from "../config.js";
import { HttpError } from "../types.js";
import { writeAudit } from "../audit.js";
import { amount, currency, dateField, hashPayload, replay, textField, uuid } from "../lib/commerce.js";
import { addMoney, centsToMoney, moneyToCents } from "../lib/money.js";
import { depositPerformanceEventsSql } from "../lib/orderPerformance.js";
import {createPaidPerformanceRouter} from './paidPerformance.js';

export function createFinanceRouter(db:Pool, config:AppConfig) {
  const router=Router();
  router.use((req,_res,next)=>["boss","finance"].includes(req.actor!.role)?next():next(new HttpError(403,"无财务权限")));
  router.use('/live-performance',createPaidPerformanceRouter(db,config));
  router.get("/commission-inputs", async (req, res, next) => {
    try {
      const month = String(req.query.month ?? "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith("0000")) {
        throw new HttpError(400, "请选择有效核算月份");
      }
      const rows = await commissionInputs(db, month + "-01");
      const deductions = await welfareDeductions(db, month + "-01");
      res.set("Cache-Control", "private, no-store").json({ records: rows, welfareDeductions: deductions });
    } catch (error) { next(error); }
  });
  const mutate=(handler:(c:PoolClient,req:Request)=>Promise<unknown>)=>(req:Request,res:Response,next:NextFunction)=>{
    if(req.actor!.role!=="finance"){next(new HttpError(403,"仅财务可登记结算"));return;}
    void withTransaction(db, (client) => handler(client, req))
      .then((result) => res.json(result))
      .catch(next);
  };
  router.get("/", (_req, res, next) => {
    void withTransaction(db, async (c) => {
      // Deliberately excludes cost prices, private photos and unrelated personnel data.
      const payments=(await c.query(`SELECT p.id,p.order_id,o.order_ref,o.customer_label,d.persona_name,d.persona_code,${liveRoomSql("d.live_room_code")} AS live_room_code,d.host_name,d.customer_code,d.operator_name,u.service_account_label AS wechat_id,p.payment_date,p.amount,p.currency,p.credit_amount,p.received_cny,d.customer_currency,p.purpose,p.channel,p.third_party,p.reference,p.voided_at,p.void_reason,p.verify_status,p.verify_reason,p.verified_cny,p.fee_cny,p.verified_on,COALESCE(p.is_prepay_deduction,FALSE) AS is_prepay_deduction,COALESCE(p.prepay_overpay_cny,0)::numeric(14,2)::text AS prepay_overpay_cny,(SELECT a.id FROM order_attachments a WHERE a.payment_id=p.id AND a.kind='payment_proof' ORDER BY a.created_at DESC LIMIT 1) AS proof_id,COALESCE((SELECT sum(a.foreign_amount) FROM settlement_allocations a JOIN finance_settlements s ON s.id=a.settlement_id WHERE a.payment_id=p.id AND s.voided_at IS NULL),0)::numeric(14,2) AS settled_amount FROM customer_payments p JOIN orders o ON o.id=p.order_id JOIN order_details d ON d.order_id=o.id JOIN users u ON u.id=o.user_id ORDER BY p.payment_date DESC,p.created_at DESC`)).rows.map(p=>({...p,pendingAmount:p.voided_at||!p.third_party?"0.00":centsToMoney(moneyToCents(p.amount)-moneyToCents(p.settled_amount))}));
      const settlements=(await c.query(`SELECT s.id,s.reference,s.channel,s.currency,s.settled_on,s.fee_amount,s.fee_currency,s.fee_percent,s.fx_rate,s.net_cny,s.note,s.voided_at,s.void_reason,COALESCE((SELECT json_agg(json_build_object('paymentId',a.payment_id,'foreignAmount',a.foreign_amount::text,'netCny',a.net_cny::text)) FROM settlement_allocations a WHERE a.settlement_id=s.id),'[]'::json) AS allocations FROM finance_settlements s ORDER BY s.settled_on DESC,s.created_at DESC`)).rows;
      const pending=Object.fromEntries(["CNY","TWD","USD","SGD","HKD"].map(cur=>[cur,addMoney(payments.filter(p=>p.currency===cur).map(p=>p.pendingAmount))]));
      const directCny=addMoney(payments.filter(p=>!p.voided_at&&!p.is_prepay_deduction&&p.verify_status==="confirmed"&&!p.third_party&&p.currency==="CNY").map(p=>p.verified_cny??p.amount));
      const settledCny=addMoney(settlements.filter(s=>!s.voided_at).map(s=>s.net_cny));
      const depositTransfers = (await c.query(`SELECT event.id,event.business_date::text AS date,event.kind,
          source.order_ref AS "sourceOrderRef", target.order_ref AS "targetOrderRef",
          event.transferred_amount::text AS amount,event.currency
        FROM (${depositPerformanceEventsSql}) event JOIN orders source ON source.id=event.source_order_id
          JOIN orders target ON target.id=event.target_order_id
        ORDER BY event.business_date DESC,event.id,event.kind`)).rows;
      return {payments,settlements,depositTransfers,summary:{pending,directCny,settledCny,totalCny:addMoney([directCny,settledCny])}};
    }, true).then((result) => res.set("Cache-Control", "private, no-store").json(result)).catch(next);
  });
  router.post("/settlements",mutate(async(c,req)=>{
    const b=req.body??{};
    if(!Array.isArray(b.allocations)||!b.allocations.length||b.allocations.length>100)throw new HttpError(400,"请选择1至100笔收款并填写分配金额");
    const allocations=b.allocations.map((a:any)=>({paymentId:uuid(a.paymentId),foreignAmount:amount(a.foreignAmount,"本次结算原币",true),netCny:amount(a.netCny,"分配人民币到账")})).sort((a:any,z:any)=>a.paymentId.localeCompare(z.paymentId));
    if(new Set(allocations.map((a:any)=>a.paymentId)).size!==allocations.length)throw new HttpError(400,"同笔收款不能重复分配");
    const body={reference:textField(b.reference,"结算流水号"),channel:textField(b.channel,"第三方账户"),currency:currency(b.currency),settledOn:dateField(b.settledOn,config.businessTimezone),feeAmount:amount(b.feeAmount??"0","扣费"),feeCurrency:currency(b.feeCurrency),feePercent:decimal(b.feePercent,4,100),fxRate:decimal(b.fxRate,6,null),netCny:amount(b.netCny,"实际人民币到账"),note:textField(b.note??"","备注",500,false),allocations};
    if(body.netCny!==addMoney(allocations.map((a:any)=>a.netCny)))throw new HttpError(400,"分配人民币金额合计必须等于实际到账");
    const hash=hashPayload(body),old=await replay(c,"finance_settlements",uuid(b.requestKey),hash);if(old)return {id:old.id,replayed:true};
    // Sorted row locks serialize overlapping batches and payment corrections.
    for(const a of allocations){
      const p=(await c.query("SELECT * FROM customer_payments WHERE id=$1 FOR UPDATE",[a.paymentId])).rows[0];
      if(!p||p.voided_at||!p.third_party||p.currency!==body.currency||p.channel!==body.channel)throw new HttpError(409,"收款不存在、已作废或与本次账户/币种不符");
      if(body.settledOn<String(p.payment_date))throw new HttpError(400,"结算日期不能早于收款日期");
      const used=(await c.query("SELECT COALESCE(sum(a.foreign_amount),0)::text AS amount FROM settlement_allocations a JOIN finance_settlements s ON s.id=a.settlement_id WHERE a.payment_id=$1 AND s.voided_at IS NULL",[p.id])).rows[0].amount;
      if(moneyToCents(used)+moneyToCents(a.foreignAmount)>moneyToCents(p.amount))throw new HttpError(409,"本次结算超过第三方剩余待结金额");
    }
    const s=(await c.query(`INSERT INTO finance_settlements(reference,channel,currency,settled_on,fee_amount,fee_currency,fee_percent,fx_rate,net_cny,note,created_by,request_key,payload_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,[body.reference,body.channel,body.currency,body.settledOn,body.feeAmount,body.feeCurrency,body.feePercent,body.fxRate,body.netCny,body.note,req.actor!.id,b.requestKey,hash])).rows[0];
    for(const a of allocations)await c.query("INSERT INTO settlement_allocations(settlement_id,payment_id,foreign_amount,net_cny) VALUES($1,$2,$3,$4)",[s.id,a.paymentId,a.foreignAmount,a.netCny]);
    await writeAudit(c,{actorId:req.actor!.id,action:"finance_settlement_create",entityType:"finance_settlement",entityId:s.id,after:body,ip:req.ip});return {id:s.id};
  }));
  router.post("/settlements/:id/void",mutate(async(c,req)=>{
    const id=uuid(req.params.id),reason=textField(req.body?.reason,"作废原因",500);
    const s=(await c.query("SELECT * FROM finance_settlements WHERE id=$1 FOR UPDATE",[id])).rows[0];if(!s)throw new HttpError(404,"结算不存在");if(s.voided_at)return {id};
    await c.query("SELECT p.id FROM customer_payments p JOIN settlement_allocations a ON a.payment_id=p.id WHERE a.settlement_id=$1 ORDER BY p.id FOR UPDATE OF p",[id]);
    await c.query("UPDATE finance_settlements SET voided_at=now(),void_reason=$2 WHERE id=$1",[id,reason]);
    await writeAudit(c,{actorId:req.actor!.id,action:"finance_settlement_void",entityType:"finance_settlement",entityId:id,after:{reason},ip:req.ip});return {id};
  }));
  router.get("/payments/:id/proof", async (req, res, next) => {
    try {
      const row = (await db.query("SELECT a.id,a.mime_type,a.sha256 FROM order_attachments a WHERE a.payment_id=$1 AND a.kind='payment_proof' ORDER BY a.created_at DESC LIMIT 1", [uuid(req.params.id)])).rows[0];
      if (!row) throw new HttpError(404, "\u4ed8\u6b3e\u51ed\u8bc1\u4e0d\u5b58\u5728");
      await sendImage(req, res, row, () => imageBytes(db, "order_attachments", row.id), req.query.v === row.id);
    } catch (error) { next(error); }
  });
  router.post("/payments/:id/confirm", mutate(async (c, req) => {
    const id = uuid(req.params.id);
    const payment = (await c.query("SELECT * FROM customer_payments WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!payment) throw new HttpError(404, "\u6536\u6b3e\u4e0d\u5b58\u5728");
    if (payment.voided_at) throw new HttpError(409, "\u6536\u6b3e\u5df2\u4f5c\u5e9f");
    if (payment.verify_status !== "pending") throw new HttpError(409, "\u53ea\u80fd\u786e\u8ba4\u5f85\u6838\u8d26\u7684\u6536\u6b3e");
    const verifiedCny = amount(req.body?.verifiedCny, "\u5b9e\u9645\u5230\u8d26\u4eba\u6c11\u5e01", true);
    const feeCny = amount(req.body?.feeCny ?? "0", "\u7b2c\u4e09\u65b9\u6263\u70b9");
    const verifiedOn = dateField(req.body?.verifiedOn, config.businessTimezone);
    if (verifiedOn < String(payment.payment_date)) throw new HttpError(400, "\u5230\u8d26\u65e5\u671f\u4e0d\u80fd\u65e9\u4e8e\u4ed8\u6b3e\u65e5\u671f");
    await c.query("UPDATE customer_payments SET verify_status='confirmed', verified_cny=$2, fee_cny=$3, verified_on=$4, verified_by=$5, verified_at=now(), verify_reason=NULL WHERE id=$1", [id, verifiedCny, feeCny, verifiedOn, req.actor!.id]);
    await writeAudit(c, { actorId: req.actor!.id, action: "customer_payment_confirm", entityType: "customer_payment", entityId: id, after: { verifiedCny, feeCny, verifiedOn }, ip: req.ip });
    return { id };
  }));
  router.post("/payments/:id/reject", mutate(async (c, req) => {
    const id = uuid(req.params.id);
    const payment = (await c.query("SELECT * FROM customer_payments WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!payment) throw new HttpError(404, "\u6536\u6b3e\u4e0d\u5b58\u5728");
    if (payment.voided_at) throw new HttpError(409, "\u6536\u6b3e\u5df2\u4f5c\u5e9f");
    if (payment.verify_status !== "pending") throw new HttpError(409, "\u53ea\u80fd\u9000\u56de\u5f85\u6838\u8d26\u7684\u6536\u6b3e");
    const reason = textField(req.body?.reason, "\u9000\u56de\u539f\u56e0", 500);
    const ledgerRows = (
      await c.query<{ id: string; customer_id: string; direction: string; amount_cny: string }>(
        "SELECT id, customer_id, direction, amount_cny::text FROM customer_prepay_ledger WHERE payment_id=$1 AND status='active' FOR UPDATE",
        [id]
      )
    ).rows;
    if (ledgerRows.length) {
      const customerId = ledgerRows[0].customer_id;
      await c.query("SELECT id FROM fan_leads WHERE id=$1 FOR UPDATE", [customerId]);
      const creditTotalCents = ledgerRows
        .filter((l) => l.direction === "credit")
        .reduce((s, l) => s + moneyToCents(l.amount_cny), 0n);
      if (creditTotalCents > 0n) {
        const balRow = (
          await c.query<{ bal: string }>(
            "SELECT COALESCE(sum(CASE WHEN direction='credit' THEN amount_cny ELSE -amount_cny END),0)::numeric(14,2)::text AS bal FROM customer_prepay_ledger WHERE customer_id=$1 AND status='active'",
            [customerId]
          )
        ).rows[0];
        const guard = checkPrepayReversalAllowed(moneyToCents(balRow?.bal ?? "0"), creditTotalCents);
        if (!guard.allowed) {
          throw new HttpError(409, guard.error || PREPAY_CONSUMED_BLOCK_MESSAGE);
        }
      }
      await c.query("UPDATE customer_prepay_ledger SET status='reversed' WHERE payment_id=$1 AND status='active'", [id]);
    }
    await c.query("UPDATE customer_payments SET verify_status='rejected', verify_reason=$2, verified_cny=NULL, fee_cny=NULL, verified_on=NULL, verified_by=$3, verified_at=now() WHERE id=$1", [id, reason, req.actor!.id]);
    await writeAudit(c, { actorId: req.actor!.id, action: "customer_payment_reject", entityType: "customer_payment", entityId: id, after: { reason }, ip: req.ip });
    return { id };
  }));
  return router;
}
function decimal(input:unknown,places:number,max:number|null) {
  if(input===undefined||input===null||input==="")return null;
  if(typeof input!=="string"||!new RegExp(`^\\d{1,12}(?:\\.\\d{1,${places}})?$`).test(input)||!Number.isFinite(Number(input))||(max===null?Number(input)<=0:Number(input)>max))throw new HttpError(400,max===null?"汇率须大于0，最多6位小数":"扣点须在0至100之间，最多4位小数");
  return input;
}
