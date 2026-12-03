/* Who sent this request, for rate limiting. */
const SOURCE = String(process.env.CLIENT_IP_SOURCE || '').toLowerCase();

function forwarded(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
}

function clientIp(req) {
  if (SOURCE === 'req') return String(req.ip || '').trim();
  if (SOURCE === 'xff') return forwarded(req) || String(req.ip || '').trim();
  // default: Cloudflare sets cf-connecting-ip; then X-Forwarded-For, then Express's own answer
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  return cf || forwarded(req) || String(req.ip || '').trim();
}

module.exports = { clientIp };