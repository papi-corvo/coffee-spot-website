/* =====================================================================
   src/middleware/trackLimit.js — per-client cap on the public order-status
   endpoint. 60 lookups a minute per real client.
   The customer tracker polls every 15s (4/min), so a normal customer never
   comes close; only a script does.
   TRACK_RATE_LIMIT=0 switches it off; any other number sets the cap.
   ===================================================================== */
const { clientIp } = require('../lib/clientIp');

const WINDOW_MS = 60 * 1000;
const MAX = Number(process.env.TRACK_RATE_LIMIT ?? 60);
const hits = new Map();      // ip -> [timestamps]
const MAX_KEYS = 20000;

function sweep(now) {
  const cutoff = now - WINDOW_MS;
  for (const [ip, times] of hits) {
    const fresh = times.filter((t) => t > cutoff);
    if (fresh.length) hits.set(ip, fresh); else hits.delete(ip);
  }
  // Hard cap: drop the oldest entries so one script can't grow memory forever.
  while (hits.size > MAX_KEYS) hits.delete(hits.keys().next().value);
}

module.exports = function trackLimit(req, res, next) {
  if (!MAX) return next();

  let ip = 'unknown';
  try { ip = clientIp(req) || 'unknown'; } catch { /* never crash on a header */ }

  const now = Date.now();
  const times = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);

  if (times.length >= MAX) {
    const retry = Math.max(1, Math.ceil((WINDOW_MS - (now - times[0])) / 1000));
    if (times.length === MAX) console.warn('[track-limit]', ip, 'hit', MAX, 'in 60s');
    res.set('Retry-After', String(retry));
    return res.status(429).json({ error: 'Too many status checks. Please wait a moment.' });
  }

  times.push(now);
  hits.set(ip, times);
  if (hits.size > MAX_KEYS) sweep(now);
  next();
};