CREATE TABLE refunds (
  id              INTEGER PRIMARY KEY,
  order_id        INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  payment_id      INTEGER NOT NULL REFERENCES payments(id),
  amount_centavos INTEGER NOT NULL CHECK (amount_centavos > 0),
  reason          TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  staff_id        INTEGER REFERENCES staff(id),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_refunds_created ON refunds (created_at);