-- 036: 客服填报端三大业务闭环（合并发货、加工费关联与客户预存、赠品库存与按单核销）
-- 严格向后兼容，不破坏历史订单、收款、报销与库房数据。

-- 1. 合并发货批次表与订单关联字段
CREATE TABLE IF NOT EXISTS shipment_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID REFERENCES fan_leads(id),
  ship_date DATE NOT NULL,
  primary_order_id UUID NOT NULL REFERENCES orders(id),
  freight_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (freight_amount >= 0),
  freight_expense_id UUID REFERENCES order_expenses(id),
  proof_image_ids UUID[] NOT NULL DEFAULT '{}',
  request_key UUID UNIQUE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shipment_batches_customer_date_idx
  ON shipment_batches(customer_id, ship_date);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS shipment_batch_id UUID REFERENCES shipment_batches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS orders_shipment_batch_idx
  ON orders(shipment_batch_id)
  WHERE shipment_batch_id IS NOT NULL;

-- 2. 加工费关联商品与客户预存余额流水表
ALTER TABLE order_charges
  ADD COLUMN IF NOT EXISTS item_id UUID REFERENCES order_items(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS order_charges_item_idx
  ON order_charges(item_id)
  WHERE item_id IS NOT NULL;

ALTER TABLE customer_payments
  ADD COLUMN IF NOT EXISTS is_prepay_deduction BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS prepay_overpay_cny NUMERIC(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'customer_payments_prepay_overpay_check'
  ) THEN
    ALTER TABLE customer_payments
      ADD CONSTRAINT customer_payments_prepay_overpay_check
      CHECK (prepay_overpay_cny >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS customer_prepay_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES fan_leads(id),
  order_id UUID REFERENCES orders(id),
  payment_id UUID REFERENCES customer_payments(id),
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_cny NUMERIC(14,2) NOT NULL CHECK (amount_cny > 0),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS customer_prepay_ledger_customer_idx
  ON customer_prepay_ledger(customer_id, status, created_at);

CREATE INDEX IF NOT EXISTS customer_prepay_ledger_payment_idx
  ON customer_prepay_ledger(payment_id)
  WHERE payment_id IS NOT NULL;

-- 3. 赠品库存表、订单赠品核销表及报销/费用分类扩展（口径 2：采购入库存，按单送出核销进毛利）
CREATE TABLE IF NOT EXISTS gift_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 128),
  unit_cost NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS gift_inventory_name_unique
  ON gift_inventory (lower(btrim(name)));

CREATE TABLE IF NOT EXISTS order_gifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  gift_id UUID NOT NULL REFERENCES gift_inventory(id),
  gift_name TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost NUMERIC(14,2) NOT NULL CHECK (unit_cost >= 0),
  total_cost NUMERIC(14,2) NOT NULL CHECK (total_cost >= 0),
  expense_id UUID REFERENCES order_expenses(id),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  voided_by UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS order_gifts_order_idx
  ON order_gifts(order_id);

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'order_expenses'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%category%'
  LOOP
    EXECUTE format('ALTER TABLE order_expenses DROP CONSTRAINT %I', r.conname);
  END LOOP;
  ALTER TABLE order_expenses
    ADD CONSTRAINT order_expenses_category_check
    CHECK (category IN ('goods','labor','certificate','box','shipping','other','sourcing','accessory','design','gift'));
END $$;

ALTER TABLE reimbursement_claims DROP CONSTRAINT IF EXISTS reimbursement_claims_claim_type_check;
ALTER TABLE reimbursement_claims
  ADD CONSTRAINT reimbursement_claims_claim_type_check
  CHECK (claim_type IN ('live_room', 'business', 'welfare', 'office', 'gift_purchase'));

ALTER TABLE reimbursement_claims
  ADD COLUMN IF NOT EXISTS gift_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gift_qty INTEGER,
  ADD COLUMN IF NOT EXISTS gift_unit_cost NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS gift_inventory_id UUID REFERENCES gift_inventory(id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_gift_name_check') THEN
    ALTER TABLE reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_gift_name_check CHECK (char_length(gift_name) <= 128);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_gift_qty_check') THEN
    ALTER TABLE reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_gift_qty_check CHECK (gift_qty IS NULL OR gift_qty > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_gift_unit_cost_check') THEN
    ALTER TABLE reimbursement_claims
      ADD CONSTRAINT reimbursement_claims_gift_unit_cost_check CHECK (gift_unit_cost IS NULL OR gift_unit_cost >= 0);
  END IF;
END $$;
