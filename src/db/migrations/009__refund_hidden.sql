-- 008_refund_hidden.sql — hide a refund from the ledger without deleting it.
-- The row stays in refunds and keeps counting towards "Refunded today"; only
-- the list stops showing it. Nothing here changes money.

ALTER TABLE refunds ADD COLUMN hidden_at TEXT;
ALTER TABLE refunds ADD COLUMN hidden_by INTEGER REFERENCES staff(id);

CREATE INDEX IF NOT EXISTS idx_refunds_visible ON refunds (hidden_at, created_at);