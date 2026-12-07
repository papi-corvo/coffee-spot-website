// Per-IP limiter for the public order-status endpoint.
// 60 requests a minute; set TRACK_RATE_LIMIT=0 to switch it off.
const WINDOW_MS = 60 * 1000;
const MAX = Number(process.env.TRACK_RATE_LIMIT ?? 60);
const hits = new Map();

setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS;
  for (const [ip, times] of hits) {
    const fresh = times.filter((t) => t > cutoff);
    if (fresh.length) hits.set(ip, fresh); else hits.delete(ip);
  }
}, WINDOW_MS).unref();

module.exports = function trackLimit(req, res, next) {
  if (!MAX) return next();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const times = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (times.length >= MAX) {
    res.set('Retry-After', String(Math.ceil((WINDOW_MS - (now - times[0])) / 1000)));
    return res.status(429).json({ error: 'Too many status checks. Please wait a moment.' });
  }
  times.push(now);
  hits.set(ip, times);
  next();
};