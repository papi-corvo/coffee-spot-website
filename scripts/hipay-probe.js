/* =====================================================================
   scripts/hipay-probe.js — one-off sandbox check.
   Confirms HitPay will mint a QR Ph code with your key before we build
   the checkout UI. Costs nothing; it only creates a pending request.
   Run:  node scripts/hipay-probe.js
   ===================================================================== */
require('dotenv').config();

const API_URL = (process.env.HITPAY_API_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.HITPAY_API_KEY || '';
const METHOD = process.env.HITPAY_QR_METHOD || 'qrph_netbank';

function fail(msg) {
  console.error('\n[probe] ' + msg + '\n');
  process.exit(1);
}

if (!API_URL) fail('HITPAY_API_URL is missing from .env');
if (!API_KEY) fail('HITPAY_API_KEY is missing from .env');
if (!/sandbox/i.test(API_URL)) {
  fail('Refusing to run: HITPAY_API_URL is not a sandbox URL (' + API_URL + ').');
}
if (!API_KEY.startsWith('test_') && /^sk_/.test(API_KEY)) {
  console.warn('[probe] Warning: this looks like a live key, not a test key.');
}

const form = new URLSearchParams();
form.set('amount', '20.00');
form.set('currency', 'php');
form.append('payment_methods[]', METHOD);
form.set('generate_qr', 'true');
form.set('reference_number', 'probe-' + Date.now());

(async () => {
  console.log('[probe] POST ' + API_URL + '/v1/payment-requests');
  console.log('[probe] method=' + METHOD + '  amount=20.00 php  key=' + API_KEY.slice(0, 9) + '...');

  let res;
  try {
    res = await fetch(API_URL + '/v1/payment-requests', {
      method: 'POST',
      headers: {
        'X-BUSINESS-API-KEY': API_KEY,
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json'
      },
      body: form.toString(),
      signal: AbortSignal.timeout(20000)
    });
  } catch (err) {
    fail('Network error: ' + err.message);
  }

  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }

  console.log('\n[probe] HTTP ' + res.status);
  console.log('[probe] body:\n' + text.slice(0, 2000) + '\n');

  if (!res.ok) {
    console.log('[probe] RESULT: FAILED.');
    console.log('[probe] If the body mentions the payment method not being enabled,');
    console.log('[probe] set HITPAY_QR_METHOD=gcash in .env, restart, and run again.');
    process.exit(2);
  }

  const qr = json && json.qr_code_data && json.qr_code_data.qr_code;
  console.log('[probe] request id : ' + (json && json.id));
  console.log('[probe] status     : ' + (json && json.status));
  console.log('[probe] qr         : ' + (qr || '(none returned)'));
  console.log(qr
    ? '[probe] RESULT: OK — a QR was minted. Part 2 can be built.'
    : '[probe] RESULT: request created but no QR in the response. Send me the body.');
})().catch((err) => fail(err.stack || String(err)));