CREATE TABLE online_payments (
  id               INTEGER PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders(id),
  provider         TEXT NOT NULL DEFAULT 'hitpay',
  provider_ref     TEXT NOT NULL UNIQUE,
  method           TEXT NOT NULL CHECK (method IN ('gcash', 'maya')),
  amount_centavos  INTEGER NOT NULL CHECK (amount_centavos > 0),
  qr_code          TEXT,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'completed', 'failed', 'expired', 'canceled')),
  expires_at       TEXT NOT NULL,
  paid_at          TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_online_payments_order ON online_payments (order_id, created_at);