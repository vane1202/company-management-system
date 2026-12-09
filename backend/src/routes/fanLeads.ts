import { Router } from 'express';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { businessToday, diffDays, isIsoDate, resolvePeriod, toDateOnly } from '../lib/dates.js';
import { leadMetrics, leadPayload, type Lead } from '../lib/fanLeads.js';
import { parseAccountId,assertServiceChannel } from '../lib/csAccounts.js';
import { managedTeamIds, membershipOnDate, type Actor } from '../users.js';
import { getBackfillDays } from '../settings.js';
import { writeAudit } from '../audit.js';
import { HttpError } from '../types.js';
import { commissionInputs, welfareDeductions } from '../lib/commissionInputs.js';
import { commissionLine, estimateCsCommission } from '../lib/commissionCalc.js';
import { centsToMoney } from '../lib/money.js';
import { lockZeroFanDay, removeZeroFanCheckin } from '../lib/zeroFanCheckin.js';
import { bookingCancelledSql, depositPerformanceEventsSql } from '../lib/orderPerformance.js';

// Auto-approved presets have no supervisor confirmation for their current invalid state.
const supervisorConfirmed = `(l.invalid_review_status='approved' AND l.invalid_reviewed_at IS NOT NULL
  AND EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_type='fan_lead' AND a.entity_id=l.id::text
    AND a.action='customer_review_approve' AND a.created_at=l.invalid_reviewed_at))`;

function serialize(r:Record<string,any>):Lead{return {id:r.id,accountId:r.user_id,wechatId:r.wechat_id??r.display_name,teamId:r.team_id,teamName:r.team_name,teamIsActive:r.team_is_active==null?true:Boolean(r.team_is_active),receivedOn:toDateOnly(r.received_on),pageName:r.page_name,personaCode:r.persona_code,operatorName:r.operator_name,channel:r.channel,customerLabel:r.customer_label,customerRef:r.customer_ref,contactStatus:r.contact_status,repliedOn:r.replied_on?toDateOnly(r.replied_on):null,qualifiedOn:r.qualified_on?toDateOnly(r.qualified_on):null,needSummary:r.need_summary,invalidReason:r.invalid_reason,invalidReasonCode:(r.invalid_reason_code??'') as Lead['invalidReasonCode'],invalidReviewStatus:(r.invalid_review_status??'') as Lead['invalidReviewStatus'],invalidReviewNote:r.invalid_review_note??'',attemptContact:Boolean(r.attempt_contact),lossReason:r.loss_reason,nextFollowup:r.next_followup?toDateOnly(r.next_followup):null,note:r.note,version:r.version,voidedAt:r.voided_at,voidReason:r.void_reason};}
const select=`SELECT l.*,u.service_account_label AS wechat_id,u.display_name,t.name AS team_name,t.is_active AS team_is_active FROM fan_leads l JOIN users u ON u.id=l.user_id JOIN teams t ON t.id=l.team_id`;
async function assertRead(db:Pool,actor:Actor,row:Record<string,any>){
  if(actor.role==='boss'||(actor.role==='cs'&&actor.id===row.user_id))return;
  if(actor.role==='cs_supervisor'&&(await managedTeamIds(db,actor)).includes(row.team_id))return;
  throw new HttpError(403,'无权查看此客户线索');
}
export function createFanLeadsRouter(db:Pool,config:AppConfig){
  const router=Router();
  router.get('/',async(req,res,next)=>{try{
    const actor=req.actor!,today=businessToday(new Date(),config.businessTimezone),from=String(req.query.from??today),to=String(req.query.to??today);
    if(!isIsoDate(from)||!isIsoDate(to)||from>to||to>today||diffDays(from,to)>366)throw new HttpError(400,'承接日期范围无效（最多367天，不能晚于今天）');
    if(!['boss','cs_supervisor','cs'].includes(actor.role))throw new HttpError(403,'无权查看客户线索');
    const ids=actor.role==='cs_supervisor'?await managedTeamIds(db,actor):[];
    const params:any[]=[from,to];let scope='';
    if(actor.role==='cs'){params.push(actor.id);scope+=` AND l.user_id=$${params.length}`;}
    if(actor.role==='cs_supervisor'){params.push(ids);scope+=` AND l.team_id=ANY($${params.length}::uuid[])`;}
    const reportParams=[...params],reportScope=scope;
    const allowed=new Set(['accountId','teamId','pageName','personaCode','operatorName','channel']);
    const columns:Record<string,string>={accountId:'l.user_id',teamId:'l.team_id',pageName:'l.page_name',personaCode:'l.persona_code',operatorName:'l.operator_name',channel:'l.channel'};
    for(const key of allowed){const value=String(req.query[key]??'');if(!value)continue;if(key==='accountId'||key==='teamId')parseAccountId(value);params.push(value);scope+=` AND ${columns[key]}=$${params.length}`;}
    const c=await db.connect();try{
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const count=Number((await c.query('SELECT count(*) AS n FROM fan_leads l WHERE received_on BETWEEN $1 AND $2'+scope,params)).rows[0].n);
      if(count>10000)throw new HttpError(400,'线索超过10000条，请缩小日期或接待账号范围');
      const rows=(await c.query(select+' WHERE received_on BETWEEN $1 AND $2'+scope+' ORDER BY received_on DESC,l.created_at DESC',params)).rows.map(serialize);
      const reports=(await c.query(`SELECT l.user_id AS "accountId",l.page_name AS "pageName",l.business_date::text AS "businessDate",l.ms_today AS "msToday",l.ws_today AS "wsToday",l.added_count AS "addedCount" FROM fan_reports l WHERE l.business_date BETWEEN $1 AND $2`+reportScope,reportParams)).rows;
      const groups=[...new Set(rows.map(r=>r.accountId))].map(id=>{const list=rows.filter(r=>r.accountId===id);return {accountId:id,wechatId:list[0].wechatId,teamNames:[...new Set(list.map(r=>r.teamName))],...leadMetrics(list,today)};});
      await c.query('COMMIT');res.json({from,to,today,totals:leadMetrics(rows,today),accounts:groups,leads:rows,reports});
    }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }catch(e){next(e);}});
  router.get('/customer-book',async(req,res,next)=>{try{
    const actor=req.actor!;
    if(actor.role!=='cs')throw new HttpError(403,'仅客服本人可查看客资库');
    const term=typeof req.query.search==='string'?req.query.search.trim().slice(0,128):'';
    const page=Number(req.query.page??0);
    if(!Number.isSafeInteger(page)||page<0||page>10000)throw new HttpError(400,'页码无效');
    const invalid=req.query.invalid==='true';
    const {rows}=await db.query(select.replace('SELECT l.*','SELECT l.*,latest.status,latest.cancelled,latest.order_count,COALESCE(prepay.bal,0)::numeric(14,2)::text AS prepay_balance')+`
      LEFT JOIN LATERAL (
        SELECT matched.status, matched.cancelled,
          COUNT(*) FILTER (WHERE matched.status<>'refunded' AND NOT matched.cancelled) OVER ()::int AS order_count
        FROM (SELECT o.id,o.status,o.business_date,o.created_at,
          EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL) AS cancelled
          FROM orders o WHERE o.customer_lead_id=l.id AND o.user_id=l.user_id) matched
        ORDER BY matched.business_date DESC,matched.created_at DESC,matched.id LIMIT 1
      ) latest ON TRUE
      LEFT JOIN LATERAL (
        SELECT COALESCE(sum(CASE WHEN direction='credit' THEN amount_cny ELSE -amount_cny END),0) AS bal
        FROM customer_prepay_ledger p WHERE p.customer_id=l.id AND p.status='active'
      ) prepay ON TRUE
      WHERE l.user_id=$1 AND l.voided_at IS NULL AND ($2='' OR strpos(lower(l.customer_label),lower($2))>0)
      AND ${invalid?supervisorConfirmed:`NOT ${supervisorConfirmed}`}
      ORDER BY l.received_on DESC,l.created_at DESC,l.id LIMIT 31 OFFSET $3`,[actor.id,term,page*30]);
    res.set('Cache-Control','private, no-store').json({rows:rows.slice(0,30).map(r=>({...serialize(r),
      reviewedAt:invalid?r.invalid_reviewed_at:null,lastOrderStatus:r.status??null,lastOrderCancelled:Boolean(r.cancelled),order_count:Number(r.order_count??0),prepayBalance:Number(r.prepay_balance??0)>0?String(r.prepay_balance):'0.00'})),hasMore:rows.length>30});
  }catch(e){next(e);}});
  router.get('/:id/prepay-ledger',async(req,res,next)=>{try{
    const id=parseAccountId(req.params.id),row=(await db.query(select+' WHERE l.id=$1',[id])).rows[0];
    if(!row)throw new HttpError(404,'客户档案不存在');
    await assertRead(db,req.actor!,row);
    const {rows:entries}=await db.query<{id:string;orderId:string|null;orderRef:string;paymentId:string|null;direction:string;amountCny:string;note:string;status:string;createdAt:string;createdByName:string}>(
      `SELECT p.id::text AS id,p.order_id::text AS "orderId",COALESCE(o.order_ref,'') AS "orderRef",p.payment_id::text AS "paymentId",p.direction,p.amount_cny::text AS "amountCny",p.note,p.status,p.created_at::text AS "createdAt",COALESCE(u.display_name,'') AS "createdByName"
       FROM customer_prepay_ledger p
       LEFT JOIN orders o ON o.id=p.order_id
       LEFT JOIN users u ON u.id=p.created_by
       WHERE p.customer_id=$1
       ORDER BY p.created_at DESC,p.id DESC`,
      [id]
    );
    const balRow=(await db.query<{bal:string}>("SELECT COALESCE(sum(CASE WHEN direction='credit' THEN amount_cny ELSE -amount_cny END),0)::numeric(14,2)::text AS bal FROM customer_prepay_ledger WHERE customer_id=$1 AND status='active'",[id])).rows[0];
    res.set('Cache-Control','private, no-store').json({balance:Number(balRow?.bal??0)>0?String(balRow?.bal):'0.00',entries});
  }catch(e){next(e);}});
  router.get('/personal-fans',async(req,res,next)=>{try{
    const actor=req.actor!;
    if(actor.role!=='cs')throw new HttpError(403,'仅客服本人可查看加粉数据');
    const preset=req.query.preset??'day';
    if(preset!=='day'&&preset!=='week'&&preset!=='month')throw new HttpError(400,'周期须为今日、本周或本月');
    const today=businessToday(new Date(),config.businessTimezone);
    const {from,to}=resolvePeriod(preset,undefined,undefined,today);
    const {rows:[counts]}=await db.query(`SELECT count(*)::int AS added,
        count(*) FILTER (WHERE l.invalid_review_status='approved')::int AS invalid,
        count(*) FILTER (WHERE l.replied_on<=$3 AND l.invalid_review_status<>'approved')::int AS replied,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM orders o WHERE o.customer_lead_id=l.id AND o.user_id=l.user_id
            AND o.business_date<=$3 AND o.status<>'refunded'
            AND NOT EXISTS(SELECT 1 FROM order_cancellations x WHERE x.order_id=o.id AND x.voided_at IS NULL)
        ))::int AS booked
      FROM fan_leads l WHERE l.user_id=$1 AND l.received_on BETWEEN $2 AND $3 AND l.voided_at IS NULL`,[actor.id,from,to]);
    res.set('Cache-Control','private, no-store').json({from,to,...counts});
  }catch(e){next(e);}});
  router.get('/personal-overview',async(req,res,next)=>{try{
    const actor=req.actor!;
    if(actor.role!=='cs')throw new HttpError(403,'仅客服本人可查看个人看板');
    const today=businessToday(new Date(),config.businessTimezone),month=today.slice(0,7)+'-01';
    const {rows:[summary]}=await db.query(`WITH lead_days AS (
        SELECT received_on AS date,count(*) AS added FROM fan_leads
        WHERE user_id=$1 AND received_on BETWEEN $2 AND $3 AND voided_at IS NULL GROUP BY received_on
      ), fan_counts AS (
        SELECT added FROM lead_days
        UNION ALL
        SELECT CASE WHEN r.ms_today IS NULL AND r.ws_today IS NULL THEN r.added_count
                    ELSE COALESCE(r.ms_today,0)+COALESCE(r.ws_today,0) END
        FROM fan_reports r WHERE r.user_id=$1 AND r.business_date BETWEEN $2 AND $3
          AND NOT EXISTS(SELECT 1 FROM lead_days l WHERE l.date=r.business_date)
      ), own_orders AS (
        SELECT COALESCE(d.deal_channel,'live') AS channel,
          COALESCE((SELECT sum(i.price_cny+i.buying_fee_cny) FROM order_items i WHERE i.order_id=o.id),o.amount) AS booking, true AS new_order
        FROM orders o LEFT JOIN order_details d ON d.order_id=o.id
        WHERE o.user_id=$1 AND o.business_date BETWEEN $2 AND $3 AND o.status<>'refunded'
          AND NOT ${bookingCancelledSql('o.id')}
        UNION ALL
        SELECT COALESCE(d.deal_channel,'live'), event.amount_cny, false
        FROM (${depositPerformanceEventsSql}) event JOIN orders o ON o.id=event.source_order_id
        LEFT JOIN order_details d ON d.order_id=o.id
        WHERE o.user_id=$1 AND event.business_date BETWEEN $2 AND $3
      )
      SELECT (SELECT count(*)::int FROM fan_leads WHERE user_id=$1 AND received_on=$3 AND voided_at IS NULL) AS "todayLeads",
        (SELECT count(*)::int FROM fan_leads WHERE user_id=$1 AND replied_on=$3 AND voided_at IS NULL AND invalid_review_status<>'approved') AS "todayReplied",
        (SELECT COALESCE(sum(added),0)::int FROM fan_counts) AS "monthFans",
        (SELECT count(*)::int FROM own_orders WHERE new_order) AS "orderCount",
        (SELECT count(*)::int FROM own_orders WHERE new_order AND channel<>'private') AS "liveCount",
        (SELECT count(*)::int FROM own_orders WHERE new_order AND channel='private') AS "privateCount",
        COALESCE((SELECT sum(booking) FROM own_orders WHERE channel<>'private'),0)::numeric(14,2)::text AS "liveAmount",
        COALESCE((SELECT sum(booking) FROM own_orders WHERE channel='private'),0)::numeric(14,2)::text AS "privateAmount",
        (SELECT locked_commission::text FROM payroll_months WHERE user_id=$1 AND pay_month=to_char($2::date,'YYYY-MM') AND status='locked') AS commission`,[actor.id,month,today]);
    let commissionEstimate = null;
    if (summary.commission === null) {
      const records = await commissionInputs(db,month,actor.id,today);
      const deductions = await welfareDeductions(db,month,actor.id,today);
      const estimate = estimateCsCommission(records.map(record=>commissionLine(record,record.channel)), deductions);
      commissionEstimate = {
        amount: estimate.cents === null ? null : centsToMoney(BigInt(estimate.cents)),
        pendingCount: estimate.pendingCount,
        welfareCents: estimate.welfareCents
      };
    }
    res.set('Cache-Control','private, no-store').json({...summary,commissionEstimate});
  }catch(e){next(e);}});
  router.get('/:id/history',async(req,res,next)=>{try{
    const id=parseAccountId(req.params.id),row=(await db.query(select+' WHERE l.id=$1',[id])).rows[0];if(!row)throw new HttpError(404,'线索不存在');await assertRead(db,req.actor!,row);
    const history=(await db.query("SELECT a.created_at,a.action,a.before_data,a.after_data,u.display_name AS actor_name FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE entity_type='fan_lead' AND entity_id=$1 ORDER BY a.created_at DESC",[id])).rows;
    res.json({history});
  }catch(e){next(e);}});
  router.post('/',async(req,res,next)=>{try{
    const actor=req.actor!;if(actor.role!=='cs')throw new HttpError(403,'客户线索由对应客服接待账号填报');
    const today=businessToday(new Date(),config.businessTimezone),p=leadPayload(req.body,today),requestKey=parseAccountId(req.body?.requestKey);
    assertServiceChannel(actor.servicePlatform,p.channel);
    const days=await getBackfillDays(db,config.fanReportBackfillDays);if(diffDays(p.receivedOn,today)>=days)throw new HttpError(403,`新增承接仅可补报近${days}天`);
    const membership=await membershipOnDate(db,actor.id,p.receivedOn);if(!membership)throw new HttpError(400,'该承接日期没有小组归属');
    const c=await db.connect();try{await c.query('BEGIN');
      await lockZeroFanDay(c,actor.id,p.receivedOn);
      // 请求键避免手机重复提交；事务内唯一冲突后再读取已完成请求。
      const values=[requestKey,actor.id,membership.team_id,p.receivedOn,p.pageName,p.personaCode,p.operatorName,p.channel,p.customerLabel,p.customerRef,p.contactStatus,p.repliedOn,p.qualifiedOn,p.needSummary,p.invalidReason,p.invalidReasonCode,p.invalidReviewStatus,p.lossReason,p.nextFollowup,p.note,actor.id];
      const row=(await c.query(`INSERT INTO fan_leads(request_key,user_id,team_id,received_on,page_name,persona_code,operator_name,channel,customer_label,customer_ref,contact_status,replied_on,qualified_on,need_summary,invalid_reason,invalid_reason_code,invalid_review_status,loss_reason,next_followup,note,created_by,updated_by) VALUES(${values.map((_,i)=>'$'+(i+1)).join(',')},$21) ON CONFLICT(request_key) DO NOTHING RETURNING *`,values)).rows[0];
      if(!row){const old=(await c.query('SELECT id,user_id FROM fan_leads WHERE request_key=$1',[requestKey])).rows[0];if(old?.user_id!==actor.id)throw new HttpError(409,'请求键已使用');await c.query('COMMIT');res.json({id:old.id});return;}
      if(p.receivedOn===today)await removeZeroFanCheckin(c,actor.id,today,'fan_zero_checkin_cleared_by_lead',req.ip);
      await writeAudit(c,{actorId:actor.id,action:'fan_lead_create',entityType:'fan_lead',entityId:row.id,after:row,ip:req.ip});await c.query('COMMIT');res.json({id:row.id});
    }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }catch(e){next(e);}});
  router.patch('/:id',async(req,res,next)=>{try{
    const actor=req.actor!;if(actor.role!=='cs')throw new HttpError(403,'客户跟进由对应客服接待账号填报');
    if(req.body?.void!==undefined&&typeof req.body.void!=='boolean')throw new HttpError(400,'作废状态无效');
    const id=parseAccountId(req.params.id),reason=String(req.body?.reason??'').trim();if(!reason||reason.length>500)throw new HttpError(400,'须填写本次跟进/修正说明，最多500字');
    const c=await db.connect();try{await c.query('BEGIN');const old=(await c.query('SELECT * FROM fan_leads WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!old)throw new HttpError(404,'线索不存在');if(old.user_id!==actor.id)throw new HttpError(403,'只能跟进本接待账号客户');if(old.voided_at)throw new HttpError(409,'已作废线索不能再次修改');if(old.version!==req.body?.version)throw new HttpError(409,'记录已更新，请重新加载');
      if(req.body?.void===true){await c.query('UPDATE fan_leads SET voided_at=now(),void_reason=$2,version=version+1,updated_by=$3,updated_at=now() WHERE id=$1',[id,reason,actor.id]);}
      else{
        const p=leadPayload(req.body,businessToday(new Date(),config.businessTimezone),toDateOnly(old.received_on));
        assertServiceChannel(actor.servicePlatform,p.channel);
        const keepReview=old.invalid_review_status==='approved'&&old.invalid_reviewed_at
          &&p.invalidReason===old.invalid_reason&&p.invalidReasonCode===old.invalid_reason_code;
        const nextReviewStatus=keepReview?'approved':p.invalidReviewStatus?p.invalidReviewStatus:(old.invalid_review_status==='rejected'||old.invalid_review_status==='restored'?old.invalid_review_status:'');
        const nextAttemptContact=p.invalidReviewStatus||p.qualifiedOn?false:Boolean(old.attempt_contact);
        const values=[p.pageName,p.personaCode,p.operatorName,p.channel,p.customerLabel,p.customerRef,p.contactStatus,p.repliedOn,p.qualifiedOn,p.needSummary,p.invalidReason,p.invalidReasonCode,nextReviewStatus,nextAttemptContact,p.lossReason,p.nextFollowup,p.note,actor.id,id];
        await c.query(`UPDATE fan_leads SET page_name=$1,persona_code=$2,operator_name=$3,channel=$4,customer_label=$5,customer_ref=$6,contact_status=$7,replied_on=$8,qualified_on=$9,need_summary=$10,invalid_reason=$11,invalid_reason_code=$12,invalid_review_status=$13,attempt_contact=$14,loss_reason=$15,next_followup=$16,note=$17,updated_by=$18,updated_at=now(),version=version+1,
          invalid_reviewed_at=CASE WHEN $20 THEN invalid_reviewed_at ELSE NULL END,
          invalid_reviewed_by=CASE WHEN $20 THEN invalid_reviewed_by ELSE NULL END
          WHERE id=$19`,[...values,Boolean(keepReview)]);
      }
      const after=(await c.query('SELECT * FROM fan_leads WHERE id=$1',[id])).rows[0];await writeAudit(c,{actorId:actor.id,action:req.body?.void?'fan_lead_void':'fan_lead_followup',entityType:'fan_lead',entityId:id,before:old,after:{...after,reason},ip:req.ip});await c.query('COMMIT');res.json({id});
    }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  }catch(e){next(e);}});
  return router;
}
