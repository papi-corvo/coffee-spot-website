/* =====================================================================
   src/middleware/rateLimit.js — per-client request caps, memory only.
   The live counters live in this process; a restart starts them over.
   The wrong-PIN lockouts are NOT here: they are in SQLite
   (db/migrations/008_rate_limits.sql) because they must survive a restart.
   RATE_LIMIT=0 turns every rule off (handy while seeding or testing).
   ===================================================================== */
const jwt = require('jsonwebtoken');
const { clientIp } = require('../lib/clientIp');

const OFF = process.env.RATE_LIMIT === '0';
const SWEEP_MS = 60 * 1000;   // drop expired buckets at most once a minute
const MAX_KEYS = 20000;       // hard cap so one script can't grow memory forever

const buckets = new Map();    // key -> { count, resetAt }; Map keeps insertion order
let sweptAt = 0;

function sweep(now) {
  if (now - sweptAt < SWEEP_MS) return;
  sweptAt = now;
  for (const [key, b] of buckets) if (b.resetAt <= now) buckets.delete(key);
  while (buckets.size > MAX_KEYS) buckets.delete(buckets.keys().next().value); // evict oldest
}

// per-user when the cookie is good, per-IP otherwise
function userOrIp(req) {
  // Cashier sessions use auth_token, admin sessions use admin_token.
  const token = req.cookies && (req.cookies.auth_token || req.cookies.admin_token);
  if (token) {
    try {
      const user = jwt.verify(token, process.env.JWT_SECRET);
      if (user && user.id) return 'user:' + user.id;
    } catch { /* expired or bad token: count it per IP instead */ }
  }
  return 'ip:' + clientIp(req);
}

function limit({ scope, limit, windowMs = 60 * 1000, identity = clientIp, writeOnly = false, message }) {
  return function rateLimit(req, res, next) {
    if (OFF) return next();
    if (writeOnly && (req.method === 'GET' || req.method === 'HEAD')) return next();

    const now = Date.now();
    sweep(now);

    let who = 'unknown';
    try { who = identity(req) || 'unknown'; } catch { /* never let a header crash a request */ }

    const key = scope + '|' + who;
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(key, b);
    }

    b.count += 1;               // counted once, whether it is let through or not
    if (b.count <= limit) return next();

    const seconds = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
    // One line per window: the first request over the cap logs, the rest stay quiet.
    if (b.count === limit + 1) console.warn('[rate-limit]', key, 'hit', limit, 'in', Math.ceil(windowMs / 1000) + 's; retry in', seconds + 's');
    res.set('Retry-After', String(seconds));
    return res.status(429).json({ error: message || 'Too many requests. Please slow down and try again.' });
  };
}

module.exports = { limit, userOrIp, clientIp };