import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Pool, PoolClient } from "pg";
import type { AppConfig } from "../src/config.js";
import { businessToday } from "../src/lib/dates.js";
import {
  formatOrderRef,
  insertOrderWithGeneratedRef,
  isOrderRefUniqueViolation,
  normalizeOrderRefDate,
  parseOrderRefSeq,
  queryMaxOrderRefSeq,
  resolveOrderRefPrefix
} from "../src/lib/orderRef.js";
import { createOrderRecordsRouter } from "../src/routes/orderRecords.js";
import { createOrderRouter } from "../src/routes/orders.js";
import { HttpError, type PublicUser } from "../src/types.js";

type StoredOrder = {
  id: string;
  user_id: string;
  business_date: string;
  order_ref: string;
  customer_label: string | null;
  amount: string;
  status: string;
  is_custom: boolean;
  custom_product_cost: string;
  labor_cost: string;
  shipping_cost: string;
  note: string | null;
  last_submitted_by: string | null;
  material_cost_cny: string | null;
  material_lot_no: string | null;
  performance_team_id: string | null;
  customer_lead_id: string | null;
  review_version: number;
  updated_at: string;
  cancelled?: boolean;
};

type StoredDetails = {
  order_id: string;
  persona_name: string;
  operator_name: string;
  source: string;
  customer_currency: string;
  customer_due: string;
  request_key: string;
  payload_hash: string;
  deal_channel: string;
  project_line: string;
  persona_code: string;
  live_room_code: string;
  host_name: string;
  customer_code: string;
  shipped_on: string | null;
  version: number;
};

type StoredItem = {
  id: string;
  order_id: string;
  label: string;
  material_ref: string;
  kind: string;
  price_cny: string;
  buying_fee_cny: string;
  sourcing_no_settle: boolean;
};

type MockDbState = {
  orders: StoredOrder[];
  details: StoredDetails[];
  items: StoredItem[];
  savepoints: number;
  rollbacks: number;
  releases: number;
  locks: string[];
};

function createUniqueViolation(constraint = "orders_order_ref_key") {
  return Object.assign(new Error("duplicate key value violates unique constraint"), {
    code: "23505",
    constraint
  });
}

function createMockDb(initialOrders: Partial<StoredOrder>[] = []) {
  const teamId = randomUUID();
  const state: MockDbState = {
    orders: initialOrders.map((row) => ({
      id: row.id ?? randomUUID(),
      user_id: row.user_id ?? "cs-1",
      business_date: row.business_date ?? "2026-12-08",
      order_ref: row.order_ref ?? "ORD-LEGACY-1",
      customer_label: row.customer_label ?? "历史客户",
      amount: row.amount ?? "100.00",
      status: row.status ?? "placed",
      is_custom: row.is_custom ?? false,
      custom_product_cost: row.custom_product_cost ?? "0.00",
      labor_cost: row.labor_cost ?? "0.00",
      shipping_cost: row.shipping_cost ?? "0.00",
      note: row.note ?? null,
      last_submitted_by: row.last_submitted_by ?? "cs-1",
      material_cost_cny: row.material_cost_cny ?? null,
      material_lot_no: row.material_lot_no ?? null,
      performance_team_id: row.performance_team_id ?? teamId,
      customer_lead_id: row.customer_lead_id ?? null,
      review_version: row.review_version ?? 1,
      updated_at: row.updated_at ?? "2026-12-08T00:00:00.000Z"
    })),
    details: [],
    items: [],
    savepoints: 0,
    rollbacks: 0,
    releases: 0,
    locks: []
  };

  let failFirstAttempts = 0;

  async function runQuery(sql: string, params: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SAVEPOINT /i.test(normalized)) {
      state.savepoints += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^ROLLBACK TO SAVEPOINT /i.test(normalized)) {
      state.rollbacks += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^RELEASE SAVEPOINT /i.test(normalized)) {
      state.releases += 1;
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes("pg_advisory_xact_lock")) {
      state.locks.push(String(params[0] ?? ""));
      return { rows: [], rowCount: 0 };
    }
    if (normalized.includes("MAX(CASE WHEN order_ref ~ $2")) {
      const likePrefix = String(params[0] ?? "").replace(/%$/, "");
      const regex = new RegExp(String(params[1] ?? ""));
      let maxSeq = 0;
      for (const row of state.orders) {
        if (!row.order_ref.startsWith(likePrefix)) continue;
        if (!regex.test(row.order_ref)) continue;
        const seq = Number.parseInt(row.order_ref.split("-")[2] ?? "0", 10);
        if (Number.isSafeInteger(seq) && seq > maxSeq) maxSeq = seq;
      }
      return { rows: [{ max_seq: String(maxSeq) }], rowCount: 1 };
    }
    if (normalized.startsWith("SELECT order_ref FROM orders WHERE id=$1")) {
      const found = state.orders.find((o) => o.id === params[0]);
      return { rows: found ? [{ order_ref: found.order_ref }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith("SELECT * FROM orders WHERE id = $1") || normalized.startsWith("SELECT * FROM orders WHERE id=$1")) {
      const found = state.orders.find((o) => o.id === params[0]);
      return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith("SELECT id, review_version FROM orders WHERE id=$1")) {
      const found = state.orders.find((o) => o.id === params[0]);
      return {
        rows: found ? [{ id: found.id, review_version: found.review_version }] : [],
        rowCount: found ? 1 : 0
      };
    }
    if (normalized.startsWith("SELECT * FROM order_details WHERE request_key=$1")) {
      const found = state.details.find((d) => d.request_key === params[0]);
      return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith("SELECT * FROM order_details WHERE order_id=$1")) {
      const found = state.details.find((d) => d.order_id === params[0]);
      return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.startsWith("SELECT 1 FROM order_details WHERE order_id=$1")) {
      const found = state.details.find((d) => d.order_id === params[0]);
      return { rows: found ? [{ "?column?": 1 }] : [], rowCount: found ? 1 : 0 };
    }
    if (normalized.includes("FROM team_memberships m JOIN teams t")) {
      return { rows: [{ id: teamId, name: "测试一组" }], rowCount: 1 };
    }
    if (normalized.startsWith("SELECT o.*,") && normalized.includes("FROM orders o JOIN users u")) {
      const found = state.orders.find((o) => o.id === params[0]);
      return {
        rows: found
          ? [{ ...found, historical_team_access: true, cancelled: Boolean(found.cancelled) }]
          : [],
        rowCount: found ? 1 : 0
      };
    }
    if (normalized.startsWith("SELECT 1 FROM order_cancellations WHERE order_id=$1")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("SELECT 1 FROM order_deposit_transfers")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("SELECT 1 FROM customer_payments WHERE order_id=$1")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("SELECT 1 FROM order_charges WHERE order_id=$1")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("SELECT id,label,material_ref,kind,price_cny,buying_fee_cny,sourcing_no_settle FROM order_items")) {
      const rows = state.items.filter((i) => i.order_id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (normalized.startsWith("INSERT INTO orders(user_id,business_date,order_ref,customer_label,amount,status,is_custom,note,last_submitted_by,material_cost_cny,material_lot_no,performance_team_id,customer_lead_id)")) {
      if (failFirstAttempts > 0) {
        failFirstAttempts -= 1;
        throw createUniqueViolation();
      }
      const orderRef = String(params[2]);
      if (state.orders.some((o) => o.order_ref === orderRef)) {
        throw createUniqueViolation();
      }
      const row: StoredOrder = {
        id: randomUUID(),
        user_id: String(params[0]),
        business_date: String(params[1]),
        order_ref: orderRef,
        customer_label: (params[3] as string | null) ?? null,
        amount: String(params[4]),
        status: "placed",
        is_custom: false,
        custom_product_cost: "0.00",
        labor_cost: "0.00",
        shipping_cost: "0.00",
        note: (params[5] as string | null) ?? null,
        last_submitted_by: String(params[0]),
        material_cost_cny: (params[6] as string | null) ?? null,
        material_lot_no: (params[7] as string | null) ?? null,
        performance_team_id: (params[8] as string | null) ?? null,
        customer_lead_id: (params[9] as string | null) ?? null,
        review_version: 1,
        updated_at: new Date().toISOString()
      };
      state.orders.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (normalized.startsWith("INSERT INTO orders ( user_id, business_date, order_ref")) {
      if (failFirstAttempts > 0) {
        failFirstAttempts -= 1;
        throw createUniqueViolation();
      }
      const orderRef = String(params[2]);
      if (state.orders.some((o) => o.order_ref === orderRef)) {
        throw createUniqueViolation();
      }
      const row: StoredOrder = {
        id: randomUUID(),
        user_id: String(params[0]),
        business_date: String(params[1]),
        order_ref: orderRef,
        customer_label: (params[3] as string | null) ?? null,
        amount: String(params[4]),
        status: String(params[5]),
        is_custom: Boolean(params[6]),
        custom_product_cost: String(params[7]),
        labor_cost: String(params[8]),
        shipping_cost: String(params[9]),
        note: (params[10] as string | null) ?? null,
        last_submitted_by: String(params[11]),
        material_cost_cny: null,
        material_lot_no: null,
        performance_team_id: null,
        customer_lead_id: null,
        review_version: 1,
        updated_at: new Date().toISOString()
      };
      state.orders.push(row);
      return { rows: [{ ...row }], rowCount: 1 };
    }
    if (normalized.startsWith("INSERT INTO order_details")) {
      state.details.push({
        order_id: String(params[0]),
        persona_name: String(params[1]),
        operator_name: String(params[2]),
        source: String(params[3]),
        customer_currency: String(params[4]),
        customer_due: String(params[5]),
        request_key: String(params[6]),
        payload_hash: String(params[7]),
        deal_channel: String(params[8]),
        project_line: String(params[9]),
        persona_code: "",
        live_room_code: "",
        host_name: "",
        customer_code: "",
        shipped_on: null,
        version: 1
      });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("UPDATE order_details SET persona_code=")) {
      const target = state.details.find((d) => d.order_id === params[0]);
      if (target) {
        target.persona_code = String(params[1] ?? "");
        target.live_room_code = String(params[2] ?? "");
        target.host_name = String(params[3] ?? "");
        target.customer_code = String(params[4] ?? "");
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("UPDATE order_details SET persona_name=")) {
      const target = state.details.find((d) => d.order_id === params[0]);
      if (target) {
        target.persona_name = String(params[1] ?? "");
        target.operator_name = String(params[2] ?? "");
        target.source = String(params[3] ?? "");
        target.customer_currency = String(params[4] ?? "CNY");
        target.customer_due = String(params[5] ?? "0.00");
        target.deal_channel = String(params[6] ?? "live");
        target.project_line = String(params[7] ?? "");
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("UPDATE order_details SET version=version+1 WHERE order_id=$1")) {
      const target = state.details.find((d) => d.order_id === params[0]);
      if (target) target.version += 1;
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("INSERT INTO order_items")) {
      const item: StoredItem = {
        id: randomUUID(),
        order_id: String(params[0]),
        label: String(params[1]),
        material_ref: String(params[2]),
        kind: String(params[3]),
        price_cny: String(params[4]),
        buying_fee_cny: String(params[5]),
        sourcing_no_settle: Boolean(params[6])
      };
      state.items.push(item);
      return { rows: [{ id: item.id }], rowCount: 1 };
    }
    if (normalized.startsWith("DELETE FROM order_items WHERE order_id=$1")) {
      state.items = state.items.filter((i) => i.order_id !== params[0]);
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("UPDATE order_attachments SET item_id=NULL")) {
      return { rows: [], rowCount: 0 };
    }
    if (normalized.startsWith("UPDATE orders SET business_date=$2,customer_label=$3")) {
      const target = state.orders.find((o) => o.id === params[0]);
      if (target) {
        target.business_date = String(params[1]);
        target.customer_label = (params[2] as string | null) ?? null;
        target.amount = String(params[3]);
        target.note = (params[4] as string | null) ?? null;
        target.material_cost_cny = (params[5] as string | null) ?? null;
        target.material_lot_no = (params[6] as string | null) ?? null;
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("UPDATE orders SET business_date = $1, customer_label = $2")) {
      const target = state.orders.find((o) => o.id === params[9]);
      if (target) {
        target.business_date = String(params[0]);
        target.customer_label = (params[1] as string | null) ?? null;
        target.amount = String(params[2]);
        target.status = String(params[3]);
        target.is_custom = Boolean(params[4]);
        target.custom_product_cost = String(params[5]);
        target.labor_cost = String(params[6]);
        target.shipping_cost = String(params[7]);
        target.note = (params[8] as string | null) ?? null;
      }
      return { rows: target ? [{ ...target }] : [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("UPDATE orders SET updated_at=now(),review_version=review_version+1 WHERE id=$1")) {
      const target = state.orders.find((o) => o.id === params[0]);
      if (target) target.review_version += 1;
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("UPDATE orders SET review_version=$2")) {
      const target = state.orders.find((o) => o.id === params[0]);
      if (target) {
        target.review_version = Number(params[1]);
        target.last_submitted_by = String(params[2]);
      }
      return { rows: [], rowCount: target ? 1 : 0 };
    }
    if (normalized.startsWith("INSERT INTO audit_logs")) {
      return { rows: [], rowCount: 1 };
    }

    throw new Error(`Unexpected mock SQL: ${normalized}`);
  }

  const client = {
    query: runQuery,
    release: () => {}
  } as unknown as PoolClient;

  const pool = {
    query: runQuery,
    connect: async () => client
  } as unknown as Pool;

  return {
    state,
    teamId,
    client,
    pool,
    setFailFirstAttempts(count: number) {
      failFirstAttempts = count;
    }
  };
}

const config: AppConfig = {
  nodeEnv: "test",
  host: "127.0.0.1",
  port: 13080,
  databaseUrl: "postgres://unused",
  sessionSecret: "test-secret",
  appOrigins: ["http://127.0.0.1:13080"],
  businessTimezone: "Asia/Shanghai",
  fanReportBackfillDays: 3,
  serveStatic: false,
  trustProxy: 0,
  cookieSecure: false,
  cookieSameSite: "lax",
  loginWindowMs: 60_000,
  loginMaxAttempts: 100
};

describe("orderRef 统一订单编号生成与并发保护", () => {
  it("按主成交渠道映射前缀并标准化日期与流水号", () => {
    expect(resolveOrderRefPrefix("live")).toBe("ZBJ");
    expect(resolveOrderRefPrefix(" LIVE ")).toBe("ZBJ");
    expect(resolveOrderRefPrefix("private")).toBe("ST");
    expect(resolveOrderRefPrefix("PRIVATE")).toBe("ST");
    expect(resolveOrderRefPrefix("")).toBe("ORD");
    expect(resolveOrderRefPrefix(undefined)).toBe("ORD");
    expect(resolveOrderRefPrefix("other")).toBe("ORD");

    expect(normalizeOrderRefDate("2026-12-08", config.businessTimezone)).toBe("20261208");
    const todayIso = businessToday(new Date(), config.businessTimezone);
    expect(normalizeOrderRefDate(undefined, config.businessTimezone)).toBe(todayIso.replaceAll("-", ""));
    expect(() => normalizeOrderRefDate("2026-02-30", config.businessTimezone)).toThrow(HttpError);

    expect(formatOrderRef("ZBJ", "20261208", 1)).toBe("ZBJ-20261208-001");
    expect(formatOrderRef("ZBJ", "20261208", 12)).toBe("ZBJ-20261208-012");
    expect(formatOrderRef("ST", "20261208", 999)).toBe("ST-20261208-999");
    expect(formatOrderRef("ZBJ", "20261208", 1000)).toBe("ZBJ-20261208-1000");

    expect(parseOrderRefSeq("ZBJ-20261208-001", "ZBJ", "20261208")).toBe(1);
    expect(parseOrderRefSeq("ZBJ-20261208-1000", "ZBJ", "20261208")).toBe(1000);
    expect(parseOrderRefSeq("ORD-20261208-A1B2C3", "ORD", "20261208")).toBeNull();
    expect(parseOrderRefSeq("IMP-20261208-001", "ZBJ", "20261208")).toBeNull();
    expect(parseOrderRefSeq("ST-20261208-001", "ZBJ", "20261208")).toBeNull();
  });

  it("按前缀+日期独立递增，兼容历史单号且超过999不截断", async () => {
    const mock = createMockDb([
      { order_ref: "ORD-20261208-A1B2C3", business_date: "2026-12-08" },
      { order_ref: "IMP-20261208-001", business_date: "2026-12-08" },
      { order_ref: "ORD-1", business_date: "2026-12-08" }
    ]);

    expect(await queryMaxOrderRefSeq(mock.client, "ORD", "20261208")).toBe(0);

    const live1 = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone },
      async (orderRef) => {
        mock.state.orders.push({
          id: randomUUID(),
          user_id: "cs-1",
          business_date: "2026-12-08",
          order_ref: orderRef,
          customer_label: "直播客户1",
          amount: "110.00",
          status: "placed",
          is_custom: false,
          custom_product_cost: "0.00",
          labor_cost: "0.00",
          shipping_cost: "0.00",
          note: null,
          last_submitted_by: "cs-1",
          material_cost_cny: null,
          material_lot_no: null,
          performance_team_id: null,
          customer_lead_id: null,
          review_version: 1,
          updated_at: "2026-12-08T00:00:00Z"
        });
        return orderRef;
      }
    );
    expect(live1.orderRef).toBe("ZBJ-20261208-001");

    const live2 = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone },
      async (orderRef) => {
        mock.state.orders.push({ ...mock.state.orders[0], id: randomUUID(), order_ref: orderRef });
        return orderRef;
      }
    );
    expect(live2.orderRef).toBe("ZBJ-20261208-002");

    const private1 = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "private", businessDate: "2026-12-08", timezone: config.businessTimezone },
      async (orderRef) => {
        mock.state.orders.push({ ...mock.state.orders[0], id: randomUUID(), order_ref: orderRef });
        return orderRef;
      }
    );
    expect(private1.orderRef).toBe("ST-20261208-001");

    const fallback1 = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "other", businessDate: "2026-12-08", timezone: config.businessTimezone },
      async (orderRef) => {
        mock.state.orders.push({ ...mock.state.orders[0], id: randomUUID(), order_ref: orderRef });
        return orderRef;
      }
    );
    expect(fallback1.orderRef).toBe("ORD-20261208-001");

    mock.state.orders.push({ ...mock.state.orders[0], id: randomUUID(), order_ref: "ZBJ-20261208-999" });
    const live1000 = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone },
      async (orderRef) => {
        mock.state.orders.push({ ...mock.state.orders[0], id: randomUUID(), order_ref: orderRef });
        return orderRef;
      }
    );
    expect(live1000.orderRef).toBe("ZBJ-20261208-1000");

    // 历史旧单号原样保留
    expect(mock.state.orders.slice(0, 3).map((o) => o.order_ref)).toEqual([
      "ORD-20261208-A1B2C3",
      "IMP-20261208-001",
      "ORD-1"
    ]);
  });

  it("遇唯一约束撞号时通过 SAVEPOINT 自动重试递增，并在超过重试上限或非撞号异常时正确终止", async () => {
    const mock = createMockDb();
    let seenAttempts: string[] = [];
    const res = await insertOrderWithGeneratedRef(
      mock.client,
      { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone, maxRetries: 5 },
      async (orderRef) => {
        seenAttempts.push(orderRef);
        if (seenAttempts.length <= 2) {
          throw createUniqueViolation();
        }
        return orderRef;
      }
    );
    expect(seenAttempts).toEqual(["ZBJ-20261208-001", "ZBJ-20261208-002", "ZBJ-20261208-003"]);
    expect(res.orderRef).toBe("ZBJ-20261208-003");
    expect(mock.state.rollbacks).toBe(2);
    expect(mock.state.releases).toBe(3);

    await expect(
      insertOrderWithGeneratedRef(
        mock.client,
        { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone, maxRetries: 5 },
        async () => {
          throw createUniqueViolation();
        }
      )
    ).rejects.toMatchObject({ status: 409 });

    await expect(
      insertOrderWithGeneratedRef(
        mock.client,
        { dealChannel: "live", businessDate: "2026-12-08", timezone: config.businessTimezone },
        async () => {
          throw new Error("db connection lost");
        }
      )
    ).rejects.toThrow("db connection lost");

    expect(isOrderRefUniqueViolation({ code: "23505", constraint: "orders_order_ref_key" })).toBe(true);
    expect(isOrderRefUniqueViolation({ code: "23505", constraint: "other_key" })).toBe(false);
    expect(isOrderRefUniqueViolation({ code: "22P02" })).toBe(false);
  });

  it("路由层 POST /api/order-records 与 /api/orders 按新规则生成并保持 PATCH 不可变", async () => {
    const mock = createMockDb([
      { id: randomUUID(), order_ref: "ORD-20261110-001", business_date: "2026-11-10" },
      { id: randomUUID(), order_ref: "IMP-20261110-009", business_date: "2026-11-10" }
    ]);
    const actor: PublicUser = {
      id: "cs-1",
      username: "cs_a1",
      displayName: "演示客服",
      role: "cs",
      isActive: true,
      mustChangePassword: false
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.actor = actor;
      next();
    });
    app.use("/api/order-records", createOrderRecordsRouter(mock.pool, config));
    app.use("/api/orders", createOrderRouter(mock.pool, config));
    app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof Error ? err.message : "error";
      res.status(status).json({ error: message });
    });

    const today = businessToday(new Date(), config.businessTimezone);
    const yyyymmdd = today.replaceAll("-", "");

    const livePayload = {
      requestKey: randomUUID(),
      businessDate: today,
      dealChannel: "live",
      personaName: "演示主页",
      personaCode: "P1",
      liveRoomCode: "一号直播间",
      hostName: "甜甜",
      customerCode: "C1",
      operatorName: "演示客服",
      customerLabel: "客户甲",
      customerCurrency: "CNY",
      items: [{ kind: "material", materialRef: "R-1", priceCny: "100.00" }]
    };

    const r1 = await request(app).post("/api/order-records").send(livePayload).expect(200);
    expect(r1.body.orderRef).toBe(`ZBJ-${yyyymmdd}-001`);

    // 幂等重放不消耗新序号，返回原单号
    const replayRes = await request(app).post("/api/order-records").send(livePayload).expect(200);
    expect(replayRes.body).toMatchObject({ id: r1.body.id, orderRef: `ZBJ-${yyyymmdd}-001`, replayed: true });

    const r2 = await request(app)
      .post("/api/order-records")
      .send({ ...livePayload, requestKey: randomUUID(), customerLabel: "客户乙" })
      .expect(200);
    expect(r2.body.orderRef).toBe(`ZBJ-${yyyymmdd}-002`);

    const r3 = await request(app)
      .post("/api/order-records")
      .send({
        requestKey: randomUUID(),
        businessDate: today,
        dealChannel: "private",
        operatorName: "演示客服",
        customerLabel: "私推客户",
        customerCurrency: "CNY",
        items: [{ kind: "finished", materialRef: "F-1", priceCny: "200.00" }]
      })
      .expect(200);
    expect(r3.body.orderRef).toBe(`ST-${yyyymmdd}-001`);

    // 即使遇到一次数据库撞号，路由插入也会自动重试并顺延递增到 004
    mock.setFailFirstAttempts(1);
    const r4 = await request(app)
      .post("/api/order-records")
      .send({ ...livePayload, requestKey: randomUUID(), customerLabel: "并发客户" })
      .expect(200);
    expect(r4.body.orderRef).toBe(`ZBJ-${yyyymmdd}-004`);

    // 修改订单渠道/日期或传入篡改 orderRef，原单号保持不变
    await request(app)
      .patch(`/api/order-records/${r1.body.id}`)
      .send({
        version: 1,
        reason: "更正渠道为私推",
        businessDate: today,
        orderRef: "HACK-999",
        dealChannel: "private",
        personaName: "",
        operatorName: "演示客服",
        customerLabel: "客户甲",
        customerCurrency: "CNY",
        customerCode: "C1",
        items: [{ kind: "finished", materialRef: "F-2", priceCny: "180.00" }]
      })
      .expect(200);
    expect(mock.state.orders.find((o) => o.id === r1.body.id)?.order_ref).toBe(`ZBJ-${yyyymmdd}-001`);

    // /api/orders 不传 orderRef 时统一走新规则生成，且 PATCH 不改单号
    const directRes = await request(app)
      .post("/api/orders")
      .send({ businessDate: today, dealChannel: "private", amount: "88.00", customerLabel: "直录私推" })
      .expect(201);
    expect(directRes.body.order.orderRef).toBe(`ST-${yyyymmdd}-002`);

    await request(app)
      .patch(`/api/orders/${directRes.body.order.id}`)
      .send({ orderRef: "TAMPER-123", amount: "99.00" })
      .expect(200);
    expect(mock.state.orders.find((o) => o.id === directRes.body.order.id)?.order_ref).toBe(`ST-${yyyymmdd}-002`);

    const directFallback = await request(app)
      .post("/api/orders")
      .send({ businessDate: today, amount: "66.00", customerLabel: "直录兜底" })
      .expect(201);
    expect(directFallback.body.order.orderRef).toBe(`ORD-${yyyymmdd}-001`);

    // 历史旧单号完全未改
    expect(mock.state.orders[0].order_ref).toBe("ORD-20261110-001");
    expect(mock.state.orders[1].order_ref).toBe("IMP-20261110-009");
  });
});
