-- Ensure teams.is_active exists idempotently for CS team soft-deactivation.
ALTER TABLE teams ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
