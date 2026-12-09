import { Router } from "express";
import { parseAccountId } from "../lib/csAccounts.js";
import { lockZeroFanDay, removeZeroFanCheckin, zeroFanPage } from "../lib/zeroFanCheckin.js";
import type { Pool } from "pg";
import { writeAudit } from "../audit.js";
import { query, queryOne } from "../db.js";
import { businessToday, diffDays, isIsoDate, toDateOnly } from "../lib/dates.js";
import { teamOrderSql } from "../lib/teamOrder.js";
import {
  FAN_STATS_INCOMPLETE_NOTE,
  fanDetailFieldsEqual,
  fanRowIsLegacyUnclassified,
  fanTodayIncrement,
  lastMonthCumulative,
  summarizeFanRows,
  type FanMetricRow
} from "../lib/dailyMetrics.js";
import { parseCount } from "../lib/money.js";
import { recordSubmission, reviewPublicFields } from "../lib/review.js";
import { getBackfillDays } from "../settings.js";
import { HttpError } from "../types.js";
import {
  assertTeamScope,
  isBossOrAdmin,
  managedTeamIds,
  membersOnDate,
  membershipOnDate,
  requireUser,
  type Actor
} from "../users.js";
import type { AppConfig } from "../config.js";

const COMM_SCOPE_NOTE = "沟通情况是当日数据，可包含往日承接客户；不要求合计等于今日进粉。月进粉为累计汇报快照。初步转化按客户明细的承接批次及首次明确需求日期计算，不从沟通汇总推算。";

export function createFanRouter(db: Pool, config: AppConfig): Router {
  const router = Router();

  router.get("/me", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const from = String(req.query.from ?? "");
      const to = String(req.query.to ?? "");
      const params: unknown[] = [actor.id];
      let sql = `SELECT *
                   FROM fan_reports WHERE user_id = $1`;
      if (from && isIsoDate(from)) {
        params.push(from);
        sql += ` AND business_date >= $${params.length}`;
      }
      if (to && isIsoDate(to)) {
        params.push(to);
        sql += ` AND business_date <= $${params.length}`;
      }
      sql += " ORDER BY business_date DESC, page_name ASC";
      const rows = await query(db, sql, params);
      res.json({ reports: rows.map(serializeFan) });
    } catch (error) {
      next(error);
    }
  });

  router.put("/", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const today = businessToday(new Date(), config.businessTimezone);
      const businessDate = String(req.body?.businessDate ?? today);
      if (!isIsoDate(businessDate)) throw new HttpError(400, "业务日格式无效");
      const payload = parseFanWritePayload(req.body);
      if(actor.servicePlatform==='whatsapp'&&((payload.msToday??0)>0||(payload.msMonth??0)>0)||actor.servicePlatform==='messenger'&&((payload.wsToday??0)>0||(payload.wsMonth??0)>0))throw new HttpError(400,'日报进粉渠道必须与接待账号的平台一致');
      const targetUserId = String(req.body?.userId ?? actor.id);
      await assertCanWriteFan(db, actor, targetUserId, businessDate, today, config);
      const membership = await membershipOnDate(db, targetUserId, businessDate);
      if (!membership) throw new HttpError(400, "该员工在此业务日没有小组归属，请先维护成员历史");

      const existing = await queryOne<Record<string, unknown>>(
        db,
        "SELECT * FROM fan_reports WHERE user_id = $1 AND business_date = $2 AND page_name = $3",
        [targetUserId, businessDate, payload.pageName]
      );

      if (!existing) {
        const client = await db.connect();
        try {
          await client.query("BEGIN");
          const inserted = await queryOne(
            client,
            `INSERT INTO fan_reports (
                user_id, team_id, business_date, added_count, page_name,
                ms_today, ws_today, ms_month, ws_month, valid_today,
                comm_replied, comm_read_no_reply, comm_unread, comm_invalid, note, last_submitted_by
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
             RETURNING *`,
            [
              targetUserId,
              membership.team_id,
              businessDate,
              payload.addedCount,
              payload.pageName,
              payload.msToday,
              payload.wsToday,
              payload.msMonth,
              payload.wsMonth,
              payload.validToday,
              payload.commReplied,
              payload.commReadNoReply,
              payload.commUnread,
              payload.commInvalid,
              payload.note,
              actor.id
            ]
          );
          await recordSubmission(client, {
            table: "fan_reports",
            entityType: "fan_report",
            id: String(inserted!.id),
            actorId: actor.id,
            changed: true,
            isNew: true,
            ip: req.ip
          });
          await writeAudit(client, {
            actorId: actor.id,
            action: "fan_report_create",
            entityType: "fan_report",
            entityId: inserted!.id,
            after: fanAuditPayload(payload, businessDate, targetUserId, membership.team_id),
            ip: req.ip
          });
          const fresh = await queryOne(client, "SELECT * FROM fan_reports WHERE id = $1", [inserted!.id]);
          await client.query("COMMIT");
          res.json({ report: serializeFan(fresh), revised: false });
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
        return;
      }

      if (sameFanPayload(existing, payload)) {
        res.json({
          report: serializeFan(
            await queryOne(db, "SELECT * FROM fan_reports WHERE id = $1", [existing.id])
          ),
          revised: false
        });
        return;
      }

      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const locked = await queryOne<Record<string, unknown>>(
          client,
          "SELECT * FROM fan_reports WHERE id = $1 FOR UPDATE",
          [existing.id]
        );
        if (!locked) throw new HttpError(404, "记录不存在");
        await client.query(
          `UPDATE fan_reports
              SET added_count = $1,
                  ms_today = $2,
                  ws_today = $3,
                  ms_month = $4,
                  ws_month = $5,
                  valid_today = $6,
                  comm_replied = $7,
                  comm_read_no_reply = $8,
                  comm_unread = $9,
                  comm_invalid = $10,
                  note = $11,
                  updated_at = now()
            WHERE id = $12`,
          [
            payload.addedCount,
            payload.msToday,
            payload.wsToday,
            payload.msMonth,
            payload.wsMonth,
            payload.validToday,
            payload.commReplied,
            payload.commReadNoReply,
            payload.commUnread,
            payload.commInvalid,
            payload.note,
            locked.id
          ]
        );
        const previousIncrement = fanTodayIncrement(locked as FanMetricRow);
        const nextIncrement = fanTodayIncrement({
          user_id: String(locked.user_id),
          business_date: businessDate,
          added_count: payload.addedCount,
          ms_today: payload.msToday,
          ws_today: payload.wsToday
        });
        await client.query(
          `INSERT INTO fan_report_revisions (report_id, previous_count, new_count, changed_by)
           VALUES ($1, $2, $3, $4)`,
          [locked.id, previousIncrement, nextIncrement, actor.id]
        );
        await recordSubmission(client, {
          table: "fan_reports",
          entityType: "fan_report",
          id: String(existing.id),
          actorId: actor.id,
          changed: true,
          isNew: false,
          ip: req.ip
        });
        await writeAudit(client, {
          actorId: actor.id,
          action: "fan_report_revise",
          entityType: "fan_report",
          entityId: String(existing.id),
          before: serializeFan(existing),
          after: fanAuditPayload(payload, businessDate, targetUserId, membership.team_id),
          ip: req.ip
        });
        const updated = await queryOne(client, "SELECT * FROM fan_reports WHERE id = $1", [existing.id]);
        await client.query("COMMIT");
        res.json({ report: serializeFan(updated), revised: true });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.get("/summary", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role === "cs" || actor.role === "ops" || actor.role === "editor" || actor.role === "assistant") {
        throw new HttpError(403, "无权查看加粉汇总");
      }
      const today = businessToday(new Date(), config.businessTimezone);
      const date = String(req.query.date ?? today);
      if (!isIsoDate(date)) throw new HttpError(400, "业务日格式无效");
      const requestedTeam = req.query.teamId ? String(req.query.teamId) : "";
      if (requestedTeam) await assertTeamScope(db, actor, requestedTeam);
      const accountId = req.query.accountId ? parseAccountId(req.query.accountId) : "";
      const summaries = await buildFanSummaries(db, actor, date, requestedTeam, accountId);
      res.json({ date, teams: summaries, notes: [COMM_SCOPE_NOTE, FAN_STATS_INCOMPLETE_NOTE] });
    } catch (error) {
      next(error);
    }
  });

  router.get("/period-summary", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs_supervisor") throw new HttpError(403, "仅客服主管可查看本组加粉汇总");
      const from = String(req.query.from ?? "");
      const to = String(req.query.to ?? "");
      const today = businessToday(new Date(), config.businessTimezone);
      if (!isIsoDate(from) || !isIsoDate(to) || from > to || to > today || diffDays(from, to) > 366) {
        throw new HttpError(400, "请选择有效业务日期，最多367天");
      }
      const scope = await managedTeamIds(db, actor);
      const totals = await queryOne<{ total_added: string | null }>(db,
        `WITH lead_days AS (
           SELECT l.user_id, l.received_on AS business_date, count(*)::int AS added
             FROM fan_leads l
            WHERE l.voided_at IS NULL
              AND l.received_on BETWEEN $1::date AND $2::date
              AND l.team_id = ANY($3::uuid[])
            GROUP BY l.user_id, l.received_on
         ),
         report_days AS (
           SELECT f.user_id, f.business_date,
                  sum(CASE WHEN f.ms_today IS NULL AND f.ws_today IS NULL THEN f.added_count
                           ELSE COALESCE(f.ms_today,0) + COALESCE(f.ws_today,0) END)::int AS added
             FROM fan_reports f
            WHERE f.business_date BETWEEN $1::date AND $2::date
              AND (f.team_id = ANY($3::uuid[]) OR (f.team_id IS NULL AND EXISTS (
                SELECT 1 FROM team_memberships m
                 WHERE m.user_id=f.user_id AND m.team_id=ANY($3::uuid[])
                   AND m.start_date<=f.business_date AND (m.end_date IS NULL OR m.end_date>=f.business_date)
              )))
              AND NOT EXISTS (
                SELECT 1 FROM lead_days ld WHERE ld.user_id = f.user_id AND ld.business_date = f.business_date
              )
            GROUP BY f.user_id, f.business_date
         ),
         combined AS (
           SELECT added FROM lead_days
           UNION ALL
           SELECT added FROM report_days
         )
         SELECT sum(added)::text AS total_added FROM combined`, [from, to, scope]);
      const totalAdded = totals?.total_added == null ? null : Number(totals.total_added);
      res.set("Cache-Control", "private, no-store").json({ from, to, totalAdded });
    } catch (error) { next(error); }
  });

  router.get("/zero-status", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs") throw new HttpError(403, "仅客服本人可查看零进粉状态");
      const today = businessToday(new Date(), config.businessTimezone);
      const date = String(req.query.date ?? today);
      if (!isIsoDate(date) || date > today) throw new HttpError(400, "业务日格式无效");
      const leadCountRow = await queryOne<{ n: string }>(
        db,
        `SELECT count(*)::text AS n FROM fan_leads WHERE user_id = $1 AND received_on = $2::date AND voided_at IS NULL`,
        [actor.id, date]
      );
      const zeroRow = await queryOne<{ id: string; updated_at: string }>(
        db,
        `SELECT id::text, updated_at::text FROM fan_reports WHERE user_id = $1 AND business_date = $2::date AND page_name = $3 AND added_count = 0 LIMIT 1`,
        [actor.id, date, zeroFanPage]
      );
      const leadCount = Number(leadCountRow?.n ?? 0);
      res.set("Cache-Control", "private, no-store").json({
        date,
        leadCount,
        zeroCheckedIn: Boolean(zeroRow),
        checkedInAt: zeroRow?.updated_at ?? null
      });
    } catch (error) { next(error); }
  });

  router.post("/zero-report", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs") throw new HttpError(403, "仅客服本人可提交今日零进粉打卡");
      const today = businessToday(new Date(), config.businessTimezone);
      const businessDate = String(req.body?.businessDate ?? today);
      if (!isIsoDate(businessDate) || businessDate > today) throw new HttpError(400, "业务日格式无效");
      await assertCanWriteFan(db, actor, actor.id, businessDate, today, config);
      const membership = await membershipOnDate(db, actor.id, businessDate);
      if (!membership) throw new HttpError(400, "当前账号在该业务日没有小组归属，请联系客服主管先维护小组");
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await lockZeroFanDay(client, actor.id, businessDate);
        const count = await queryOne<{ n: string }>(client,
          "SELECT count(*)::text AS n FROM fan_leads WHERE user_id = $1 AND received_on = $2::date AND voided_at IS NULL",
          [actor.id, businessDate]);
        const leadCount = Number(count?.n ?? 0);
        if (leadCount === 0) {
          const inserted = await queryOne(
            client,
            `INSERT INTO fan_reports (
                user_id, team_id, business_date, added_count, page_name,
                ms_today, ws_today, ms_month, ws_month, valid_today,
                comm_replied, comm_read_no_reply, comm_unread, comm_invalid, note, last_submitted_by
             ) VALUES ($1,$2,$3,0,$5,0,0,NULL,NULL,0,0,0,0,0,'今日零进粉打卡',$4)
             ON CONFLICT (user_id, business_date, page_name) DO NOTHING
             RETURNING id`,
            [actor.id, membership.team_id, businessDate, actor.id, zeroFanPage]
          );
          if (inserted) await writeAudit(client, {
            actorId: actor.id,
            action: "fan_zero_checkin",
            entityType: "fan_report",
            entityId: String(inserted.id),
            after: { businessDate, addedCount: 0, note: "今日零进粉打卡" },
            ip: req.ip
          });
        }
        await client.query("COMMIT");
        res.json({ ok: true, date: businessDate, leadCount, zeroCheckedIn: leadCount === 0, alreadyHasLeads: leadCount > 0 });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (error) { next(error); }
  });

  router.delete("/zero-report/today", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role !== "cs") throw new HttpError(403, "仅客服本人可撤回今日零进粉打卡");
      const today = businessToday(new Date(), config.businessTimezone);
      if ((req.query.businessDate ?? req.body?.businessDate ?? today) !== today) {
        throw new HttpError(400, "仅可撤回当天的零进粉打卡，历史打卡不可撤回");
      }
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await lockZeroFanDay(client, actor.id, today);
        if (businessToday(new Date(), config.businessTimezone) !== today) {
          throw new HttpError(400, "业务日已切换，历史打卡不可撤回");
        }
        await removeZeroFanCheckin(client, actor.id, today, "fan_zero_checkin_withdraw", req.ip);
        const count = await queryOne<{ n: string }>(client,
          "SELECT count(*)::text AS n FROM fan_leads WHERE user_id = $1 AND received_on = $2::date AND voided_at IS NULL",
          [actor.id, today]);
        await client.query("COMMIT");
        res.json({ date: today, leadCount: Number(count?.n ?? 0), zeroCheckedIn: false, checkedInAt: null });
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } catch (error) { next(error); }
  });

  router.get("/export", async (req, res, next) => {
    try {
      const actor = req.actor!;
      if (actor.role === "cs" || actor.role === "ops" || actor.role === "editor" || actor.role === "assistant") {
        throw new HttpError(403, "无权导出加粉汇总");
      }
      const today = businessToday(new Date(), config.businessTimezone);
      const date = String(req.query.date ?? today);
      if (!isIsoDate(date)) throw new HttpError(400, "业务日格式无效");
      const requestedTeam = req.query.teamId ? String(req.query.teamId) : "";
      if (requestedTeam) await assertTeamScope(db, actor, requestedTeam);
      const accountId = req.query.accountId ? parseAccountId(req.query.accountId) : "";
      const summaries = await buildFanSummaries(db, actor, date, requestedTeam, accountId);
      const lines = ["业务日,小组,姓名,登录名,加粉数,状态"];
      for (const team of summaries) {
        for (const row of team.details) {
          const status = row.status === "reported" ? "已报" : "未报";
          const count = row.addedCount === null ? "" : String(row.addedCount);
          lines.push(`${date},${csv(team.teamName)},${csv(row.displayName)},${csv(row.username)},${count},${status}`);
        }
      }
      const body = `\uFEFF${lines.join("\n")}`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="fan-summary-${date}.csv"`);
      res.send(body);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:reportId/revisions", async (req, res, next) => {
    try {
      const actor = req.actor!;
      const report = await queryOne<{ id: string; user_id: string; team_id: string; business_date: string }>(
        db,
        "SELECT id, user_id, team_id, business_date FROM fan_reports WHERE id = $1",
        [req.params.reportId]
      );
      if (!report) throw new HttpError(404, "记录不存在");
      await assertCanReadFan(db, actor, report.user_id, report.team_id);
      const revisions = await query(
        db,
        `SELECT r.id, r.previous_count, r.new_count, r.created_at,
                u.display_name AS changed_by_name
           FROM fan_report_revisions r
           JOIN users u ON u.id = r.changed_by
          WHERE r.report_id = $1
          ORDER BY r.created_at ASC`,
        [report.id]
      );
      res.json({
        revisions: revisions.map((item) => ({
          id: item.id,
          previousCount: item.previous_count,
          newCount: item.new_count,
          createdAt: item.created_at,
          changedByName: item.changed_by_name
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

type FanWritePayload = {
  pageName: string;
  addedCount: number;
  msToday: number | null;
  wsToday: number | null;
  msMonth: number | null;
  wsMonth: number | null;
  validToday: number | null;
  commReplied: number | null;
  commReadNoReply: number | null;
  commUnread: number | null;
  commInvalid: number | null;
  note: string | null;
  detailed: boolean;
};

function hasOwn(body: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
}

function parseOptionalNote(input: unknown): string | null {
  if (input == null) return null;
  const value = String(input).trim();
  if (value.length > 500) throw new HttpError(400, "备注最多 500 字，请勿填写不必要的联系方式或客户账号");
  return value;
}

function parseFanWritePayload(body: Record<string, unknown>): FanWritePayload {
  const pageName = String(body?.pageName ?? "").trim();
  if (pageName.length > 128) throw new HttpError(400, "主页全名过长");
  const detailedKeys = [
    "msToday",
    "wsToday",
    "msMonth",
    "wsMonth",
    "validToday",
    "commReplied",
    "commReadNoReply",
    "commUnread",
    "commInvalid",
    "note"
  ];
  const hasDetailedFields = detailedKeys.some((key) => hasOwn(body, key));
  const detailed = Boolean(pageName) || hasDetailedFields;
  if (hasDetailedFields && !pageName) {
    throw new HttpError(400, "请填写主页全名；同一人同一天的多个主页需分别保存，不能互相覆盖");
  }
  if (!detailed) {
    return {
      pageName: "",
      addedCount: parseCount(body?.addedCount, "加粉数"),
      msToday: null,
      wsToday: null,
      msMonth: null,
      wsMonth: null,
      validToday: null,
      commReplied: null,
      commReadNoReply: null,
      commUnread: null,
      commInvalid: null,
      note: null,
      detailed: false
    };
  }
  return {
    pageName,
    addedCount: 0,
    msToday: parseCount(body?.msToday ?? 0, "Messenger今日进粉"),
    wsToday: parseCount(body?.wsToday ?? 0, "WhatsApp今日进粉"),
    msMonth: parseCount(body?.msMonth ?? 0, "Messenger本月进粉"),
    wsMonth: parseCount(body?.wsMonth ?? 0, "WhatsApp本月进粉"),
    validToday: parseCount(body?.validToday ?? 0, "今日有效数"),
    commReplied: parseCount(body?.commReplied ?? 0, "正常沟通回复"),
    commReadNoReply: parseCount(body?.commReadNoReply ?? 0, "已读不回"),
    commUnread: parseCount(body?.commUnread ?? 0, "未读"),
    commInvalid: parseCount(body?.commInvalid ?? 0, "无效粉"),
    note: parseOptionalNote(body?.note) ?? "",
    detailed: true
  };
}

function sameFanPayload(existing: Record<string, unknown>, payload: FanWritePayload): boolean {
  return fanDetailFieldsEqual(
    {
      added_count: existing.added_count,
      page_name: existing.page_name,
      ms_today: existing.ms_today,
      ws_today: existing.ws_today,
      ms_month: existing.ms_month,
      ws_month: existing.ws_month,
      valid_today: existing.valid_today,
      comm_replied: existing.comm_replied,
      comm_read_no_reply: existing.comm_read_no_reply,
      comm_unread: existing.comm_unread,
      comm_invalid: existing.comm_invalid,
      note: existing.note as string | null
    },
    {
      added_count: payload.addedCount,
      page_name: payload.pageName,
      ms_today: payload.msToday,
      ws_today: payload.wsToday,
      ms_month: payload.msMonth,
      ws_month: payload.wsMonth,
      valid_today: payload.validToday,
      comm_replied: payload.commReplied,
      comm_read_no_reply: payload.commReadNoReply,
      comm_unread: payload.commUnread,
      comm_invalid: payload.commInvalid,
      note: payload.note
    }
  );
}

function fanAuditPayload(payload: FanWritePayload, businessDate: string, userId: string, teamId: string) {
  return {
    addedCount: payload.addedCount,
    businessDate,
    userId,
    teamId,
    pageName: payload.pageName,
    msToday: payload.msToday,
    wsToday: payload.wsToday,
    msMonth: payload.msMonth,
    wsMonth: payload.wsMonth,
    validToday: payload.validToday,
    commReplied: payload.commReplied,
    commReadNoReply: payload.commReadNoReply,
    commUnread: payload.commUnread,
    commInvalid: payload.commInvalid,
    note: payload.note
  };
}

type FanPageDetail = {
  reportId: string;
  pageName: string;
  isLegacyUnclassified: boolean;
  addedCount: number;
  msToday: number | null;
  wsToday: number | null;
  msMonth: number | null;
  wsMonth: number | null;
  validToday: number | null;
  commReplied: number | null;
  commReadNoReply: number | null;
  commUnread: number | null;
  commInvalid: number | null;
  note: string | null;
  updatedAt: string | null;
};

type FanDetail = {
  userId: string;
  displayName: string;
  username: string;
  addedCount: number | null;
  status: "reported" | "missing";
  updatedAt: string | null;
  pages: FanPageDetail[];
  legacyUnclassifiedAdded: number;
  statsIncomplete: boolean;
};

type FanTeamSummary = {
  teamId: string;
  teamName: string;
  isActive: boolean;
  totalAdded: number;
  expectedCount: number;
  reportedCount: number;
  missingCount: number;
  missing: { userId: string; displayName: string }[];
  details: FanDetail[];
  msToday: number;
  wsToday: number;
  msMonth: number;
  wsMonth: number;
  validToday: number;
  commReplied: number;
  commReadNoReply: number;
  commUnread: number;
  commInvalid: number;
  legacyUnclassifiedAdded: number;
  statsIncomplete: boolean;
  notes: string[];
};

async function buildFanSummaries(
  db: Pool,
  actor: Actor,
  date: string,
  requestedTeam: string,
  accountId = ""
): Promise<FanTeamSummary[]> {
  const visible = await managedTeamIds(db, actor);
  const teamIds = requestedTeam ? [requestedTeam] : visible;
  const teams = requestedTeam
    ? await query<{ id: string; name: string; is_active: boolean }>(
        db,
        `SELECT id, name, is_active FROM teams WHERE id = $1`,
        [requestedTeam]
      )
    : isBossOrAdmin(actor)
      ? await query<{ id: string; name: string; is_active: boolean }>(
          db,
          `SELECT id, name, is_active
             FROM teams
            WHERE is_active = TRUE
               OR EXISTS (SELECT 1 FROM fan_reports fr WHERE fr.team_id = teams.id AND fr.business_date = $1::date)
               OR EXISTS (SELECT 1 FROM fan_leads fl WHERE fl.team_id = teams.id AND fl.received_on = $1::date AND fl.voided_at IS NULL)
            ORDER BY is_active DESC, ${teamOrderSql()}`,
          [date]
        )
      : teamIds.length
        ? await query<{ id: string; name: string; is_active: boolean }>(
            db,
            `SELECT id, name, is_active FROM teams WHERE id = ANY($1::uuid[]) ORDER BY is_active DESC, ${teamOrderSql()}`,
            [teamIds]
          )
        : [];

  const summaries: FanTeamSummary[] = [];
  for (const team of teams) {
    const members = (await membersOnDate(db, team.id, date)).filter((member) => !accountId || member.user_id === accountId);
    if (accountId && !members.length) continue;
    const reports = members.length
      ? await query<Record<string, unknown>>(
          db,
          `SELECT *
             FROM fan_reports
            WHERE business_date = $1 AND user_id = ANY($2::uuid[])
            ORDER BY page_name ASC`,
          [date, members.map((item) => item.user_id)]
        )
      : [];
    const leads = members.length
      ? await query<Record<string, unknown>>(
          db,
          `SELECT id::text, user_id::text, page_name, channel, contact_status, invalid_review_status, updated_at
             FROM fan_leads
            WHERE received_on = $1::date AND user_id = ANY($2::uuid[]) AND voided_at IS NULL
            ORDER BY page_name ASC, created_at ASC`,
          [date, members.map((item) => item.user_id)]
        )
      : [];
    if (!team.is_active && !requestedTeam && reports.length === 0 && leads.length === 0) continue;
    const reportsByUser = new Map<string, Record<string, unknown>[]>();
    for (const report of reports) {
      const userId = String(report.user_id);
      const list = reportsByUser.get(userId) ?? [];
      list.push(report);
      reportsByUser.set(userId, list);
    }
    const leadsByUser = new Map<string, Record<string, unknown>[]>();
    for (const lead of leads) {
      const userId = String(lead.user_id);
      const list = leadsByUser.get(userId) ?? [];
      list.push(lead);
      leadsByUser.set(userId, list);
    }
    const effectiveRows: FanMetricRow[] = [];
    const details = members.map((member) => {
      const userLeads = leadsByUser.get(member.user_id) ?? [];
      if (userLeads.length > 0) {
        const byPage = new Map<string, Record<string, unknown>[]>();
        for (const lead of userLeads) {
          const pageName = String(lead.page_name || "未填主页");
          const list = byPage.get(pageName) ?? [];
          list.push(lead);
          byPage.set(pageName, list);
        }
        const syntheticRows: FanMetricRow[] = [];
        const pages: FanPageDetail[] = [...byPage.entries()].map(([pageName, list]) => {
          const msToday = list.filter((l) => l.channel === "ms").length;
          const wsToday = list.filter((l) => l.channel === "ws").length;
          const commInvalid = list.filter((l) => l.invalid_review_status === "approved").length;
          const activeList = list.filter((l) => l.invalid_review_status !== "approved");
          const commReplied = activeList.filter((l) => l.contact_status === "replied").length;
          const commReadNoReply = activeList.filter((l) => l.contact_status === "read_no_reply").length;
          const commUnread = activeList.filter((l) => l.contact_status === "unread").length;
          const addedCount = msToday + wsToday;
          const validToday = Math.max(0, addedCount - commInvalid);
          const updatedAt = list.reduce<string | null>((latest, item) => {
            const v = item.updated_at ? String(item.updated_at) : null;
            if (!v) return latest;
            return !latest || v > latest ? v : latest;
          }, null);
          syntheticRows.push({
            user_id: member.user_id,
            business_date: date,
            added_count: addedCount,
            ms_today: msToday,
            ws_today: wsToday,
            ms_month: null,
            ws_month: null,
            valid_today: validToday,
            comm_replied: commReplied,
            comm_read_no_reply: commReadNoReply,
            comm_unread: commUnread,
            comm_invalid: commInvalid
          });
          return {
            reportId: `leads:${member.user_id}:${pageName}`,
            pageName,
            isLegacyUnclassified: false,
            addedCount,
            msToday,
            wsToday,
            msMonth: null,
            wsMonth: null,
            validToday,
            commReplied,
            commReadNoReply,
            commUnread,
            commInvalid,
            note: "由客户线索自动汇总",
            updatedAt
          };
        });
        effectiveRows.push(...syntheticRows);
        const summary = summarizeFanRows(syntheticRows);
        const updatedAt = pages.reduce<string | null>((latest, item) => {
          if (!item.updatedAt) return latest;
          return !latest || item.updatedAt > latest ? item.updatedAt : latest;
        }, null);
        return {
          userId: member.user_id,
          displayName: member.display_name,
          username: member.username,
          accountKind: member.account_kind,
          wechatId: member.wechat_id,
          addedCount: summary.todayTotal,
          status: "reported" as const,
          updatedAt,
          pages,
          legacyUnclassifiedAdded: 0,
          statsIncomplete: false
        };
      }
      const userReports = reportsByUser.get(member.user_id) ?? [];
      effectiveRows.push(...(userReports as FanMetricRow[]));
      const summary = summarizeFanRows(userReports as FanMetricRow[]);
      const pages: FanPageDetail[] = userReports.map((report) => {
        const legacy = fanRowIsLegacyUnclassified(report as FanMetricRow);
        return {
          reportId: String(report.id),
          pageName: String(report.page_name ?? ""),
          isLegacyUnclassified: legacy,
          addedCount: Number(legacy ? report.added_count ?? 0 : fanTodayIncrement(report as FanMetricRow)),
          msToday: report.ms_today == null ? null : Number(report.ms_today),
          wsToday: report.ws_today == null ? null : Number(report.ws_today),
          msMonth: report.ms_month == null ? null : Number(report.ms_month),
          wsMonth: report.ws_month == null ? null : Number(report.ws_month),
          validToday: report.valid_today == null ? null : Number(report.valid_today),
          commReplied: report.comm_replied == null ? null : Number(report.comm_replied),
          commReadNoReply: report.comm_read_no_reply == null ? null : Number(report.comm_read_no_reply),
          commUnread: report.comm_unread == null ? null : Number(report.comm_unread),
          commInvalid: report.comm_invalid == null ? null : Number(report.comm_invalid),
          note: report.note == null ? null : String(report.note),
          updatedAt: report.updated_at ? String(report.updated_at) : null
        };
      });
      const updatedAt = pages.reduce<string | null>((latest, item) => {
        if (!item.updatedAt) return latest;
        if (!latest || item.updatedAt > latest) return item.updatedAt;
        return latest;
      }, null);
      return {
        userId: member.user_id,
        displayName: member.display_name,
        username: member.username,
        accountKind: member.account_kind,
        wechatId: member.wechat_id,
        addedCount: userReports.length ? summary.todayTotal : null,
        status: userReports.length ? ("reported" as const) : ("missing" as const),
        updatedAt,
        pages,
        legacyUnclassifiedAdded: summary.legacyUnclassifiedAdded,
        statsIncomplete: summary.statsIncomplete
      };
    });
    const reported = details.filter((item) => item.status === "reported");
    const allRows = effectiveRows;
    const totals = summarizeFanRows(allRows);
    summaries.push({
      teamId: team.id,
      teamName: team.name,
      isActive: Boolean(team.is_active),
      totalAdded: totals.todayTotal,
      expectedCount: details.length,
      reportedCount: reported.length,
      missingCount: details.length - reported.length,
      missing: details.filter((item) => item.status === "missing").map((item) => ({
        userId: item.userId,
        displayName: item.displayName
      })),
      details,
      msToday: totals.msToday,
      wsToday: totals.wsToday,
      msMonth: lastMonthCumulative(allRows, "ms_month"),
      wsMonth: lastMonthCumulative(allRows, "ws_month"),
      validToday: totals.validToday,
      commReplied: totals.commReplied,
      commReadNoReply: totals.commReadNoReply,
      commUnread: totals.commUnread,
      commInvalid: totals.commInvalid,
      legacyUnclassifiedAdded: totals.legacyUnclassifiedAdded,
      statsIncomplete: totals.statsIncomplete,
      notes: [COMM_SCOPE_NOTE, ...(totals.statsIncomplete ? [FAN_STATS_INCOMPLETE_NOTE] : [])]
    });
  }
  return summaries;
}

function serializeFan(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  const legacy = fanRowIsLegacyUnclassified(row as FanMetricRow);
  return {
    id: row.id,
    userId: row.user_id,
    teamId: row.team_id,
    businessDate: toDateOnly(row.business_date),
    addedCount: row.added_count,
    pageName: row.page_name ?? "",
    isLegacyUnclassified: legacy,
    msToday: row.ms_today,
    wsToday: row.ws_today,
    msMonth: row.ms_month,
    wsMonth: row.ws_month,
    validToday: row.valid_today,
    commReplied: row.comm_replied,
    commReadNoReply: row.comm_read_no_reply,
    commUnread: row.comm_unread,
    commInvalid: row.comm_invalid,
    note: row.note ?? "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...reviewPublicFields(row)
  };
}

function csv(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

async function assertCanWriteFan(
  db: Pool,
  actor: Actor,
  targetUserId: string,
  businessDate: string,
  today: string,
  config: AppConfig
): Promise<void> {
  if (businessDate > today) throw new HttpError(400, "不能填报未来日期");
  const backfillDays = await getBackfillDays(db, config.fanReportBackfillDays);
  const delta = diffDays(businessDate, today);
  const inWindow = delta >= 0 && delta < backfillDays;

  if (actor.id === targetUserId && (actor.role === "cs" || actor.role === "cs_supervisor")) {
    if (!inWindow) throw new HttpError(403, `仅可填报近 ${backfillDays} 个业务日（含今天）`);
    return;
  }
  if (isBossOrAdmin(actor)) return;
  if (actor.role === "cs_supervisor") {
    const target = await requireUser(db, targetUserId);
    const membership = await membershipOnDate(db, target.id, businessDate);
    if (!membership) throw new HttpError(403, "无法确定该员工当日小组");
    await assertTeamScope(db, actor, membership.team_id);
    return;
  }
  throw new HttpError(403, "只能填报本人的加粉数据");
}

async function assertCanReadFan(db: Pool, actor: Actor, userId: string, teamId: string | null): Promise<void> {
  if (actor.id === userId || isBossOrAdmin(actor)) return;
  if (actor.role === "cs_supervisor" && teamId) {
    await assertTeamScope(db, actor, teamId);
    return;
  }
  throw new HttpError(403, "无权查看该加粉记录");
}
