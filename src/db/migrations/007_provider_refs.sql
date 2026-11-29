-- =====================================================================
-- 007_provider_refs.sql — official payment refs + external references
--   * payments.reference_no now holds P-YYYY-NNNNNN, generated here.
--   * Every other reference (HitPay request id, the customer's wallet
--     number) lives in payment_provider_refs, append-only, for lookup.
--   * No existing row is rewritten.
-- =====================================================================

-- Counter used to hand out payment refs in order, e.g. P-2026-000001
CREATE TABLE payment_sequences (
  year        INTEGER PRIMARY KEY,
  last_number INTEGER NOT NULL DEFAULT 0
);

-- One row per reference issued by anybody other than us.
CREATE TABLE payment_provider_refs (
  id           INTEGER PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_id   INTEGER REFERENCES payments(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,                -- 'hitpay', 'customer', later 'paymongo'
  ref_kind     TEXT NOT NULL,                -- 'payment_request', 'wallet', 'transaction'
  ref_value    TEXT NOT NULL CHECK (length(trim(ref_value)) > 0),
  status       TEXT NOT NULL DEFAULT 'confirmed'
               CHECK (status IN ('waiting', 'confirmed', 'failed')),
  environment  TEXT NOT NULL DEFAULT 'live'
               CHECK (environment IN ('sandbox', 'live')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  confirmed_at TEXT,
  UNIQUE (provider, ref_value)
);

CREATE INDEX idx_provider_refs_order ON payment_provider_refs (order_id);
CREATE INDEX idx_provider_refs_payment ON payment_provider_refs (payment_id);