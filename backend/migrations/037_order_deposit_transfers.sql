CREATE TABLE order_deposit_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_order_id UUID NOT NULL REFERENCES orders(id),
  target_order_id UUID NOT NULL REFERENCES orders(id),
  cancellation_id UUID NOT NULL UNIQUE REFERENCES order_cancellations(id),
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL CHECK (currency IN ('CNY','USD','HKD','TWD','SGD')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  business_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  created_by UUID NOT NULL REFERENCES users(id),
  request_key UUID NOT NULL UNIQUE,
  payload_hash TEXT NOT NULL,
  target_payments JSONB NOT NULL,
  finance_settlement_ids UUID[] NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_on DATE,
  revoked_by UUID REFERENCES users(id),
  revoke_reason TEXT,
  CHECK (source_order_id <> target_order_id),
  CHECK (
    (revoked_at IS NULL AND revoked_on IS NULL AND revoked_by IS NULL AND revoke_reason IS NULL)
    OR (revoked_at IS NOT NULL AND revoked_on IS NOT NULL AND revoked_by IS NOT NULL
        AND revoke_reason IS NOT NULL AND length(trim(revoke_reason)) BETWEEN 1 AND 500)
  )
);
CREATE UNIQUE INDEX order_deposit_transfers_active_source
  ON order_deposit_transfers(source_order_id) WHERE revoked_at IS NULL;
CREATE INDEX order_deposit_transfers_target ON order_deposit_transfers(target_order_id);
CREATE INDEX order_deposit_transfers_business_date ON order_deposit_transfers(business_date);
CREATE INDEX order_deposit_transfers_revoked_on ON order_deposit_transfers(revoked_on);

CREATE TABLE order_deposit_transfer_receipts (
  transfer_id UUID NOT NULL REFERENCES order_deposit_transfers(id),
  payment_id UUID NOT NULL REFERENCES customer_payments(id),
  proof_attachment_id UUID REFERENCES order_attachments(id),
  PRIMARY KEY (transfer_id, payment_id)
);
CREATE INDEX order_deposit_transfer_receipts_payment ON order_deposit_transfer_receipts(payment_id);

CREATE TABLE order_addon_links (
  target_order_id UUID PRIMARY KEY REFERENCES orders(id),
  parent_order_id UUID NOT NULL REFERENCES orders(id),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (target_order_id <> parent_order_id)
);
CREATE INDEX order_addon_links_parent ON order_addon_links(parent_order_id);

CREATE TABLE order_deposit_transfer_photos (
  request_key UUID NOT NULL,
  source_order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  item_index SMALLINT NOT NULL CHECK (item_index BETWEEN 0 AND 11),
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  image_bytes BYTEA NOT NULL CHECK (octet_length(image_bytes) <= 8388608),
  sha256 TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (request_key, item_index)
);
CREATE INDEX order_deposit_transfer_photos_expiration ON order_deposit_transfer_photos(updated_at);
