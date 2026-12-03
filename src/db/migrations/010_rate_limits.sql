-- 010_rate_limits.sql
-- Wrong-PIN lockouts live in SQLite so they survive a restart.
-- Live request counters stay in memory in src/middleware/rateLimit.js, so there
-- is no rate_limits table here: the plan sketched one, but nothing would read it.
CREATE TABLE IF NOT EXISTS login_lockouts (
  account_key  TEXT PRIMARY KEY,            -- 'staff:emp01' or 'admin:me@x.com'
  failures     INTEGER NOT NULL DEFAULT 0,  -- wrong tries since the last success
  locked_until TEXT,                       -- ISO time, NULL when not locked
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);