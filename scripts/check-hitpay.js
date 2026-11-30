require('dotenv').config();
const { db } = require('../src/db/db');

(async () => {
  const code = String(process.argv[2] || '').toUpperCase();
  if (!code) { console.log('usage: node scripts/check-hitpay.js A-C374DC4D'); process.exit(1); }

  const intent = db.prepare(`SELECT p.* FROM online_payments p JOIN orders o ON o.id = p.order_id
                             WHERE o.code = ? ORDER BY p.id DESC LIMIT 1`).get(code);
  if (!intent) { console.log('No online payment for that order code.'); process.exit(1); }

  const base = (process.env.HITPAY_API_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/payment-requests/${encodeURIComponent(intent.provider_ref)}`, {
    headers: { 'X-BUSINESS-API-KEY': process.env.HITPAY_API_KEY || '', 'X-Requested-With': 'XMLHttpRequest' },
  });
  const data = await res.json();
  console.log('status  :', data.status);
  console.log('payments:', JSON.stringify(data.payments, null, 2));
})();