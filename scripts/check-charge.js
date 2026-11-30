require('dotenv').config();

(async () => {
  const id = process.argv[2];
  if (!id) { console.log('usage: node scripts/check-charge.js <charge-id>'); process.exit(1); }
  const base = (process.env.HITPAY_API_URL || '').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1/charges/${encodeURIComponent(id)}`, {
    headers: { 'X-BUSINESS-API-KEY': process.env.HITPAY_API_KEY || '', 'X-Requested-With': 'XMLHttpRequest' },
  });
  console.log('HTTP', res.status);
  console.log(JSON.stringify(await res.json(), null, 2));
})();