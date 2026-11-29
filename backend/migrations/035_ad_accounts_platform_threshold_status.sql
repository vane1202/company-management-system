ALTER TABLE ad_accounts
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT ''
    CHECK (char_length(platform) <= 64),
  ADD COLUMN IF NOT EXISTS low_balance_threshold_usd NUMERIC(14,2) NOT NULL DEFAULT 50.00
    CHECK (low_balance_threshold_usd >= 0),
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
