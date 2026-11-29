const crypto = require('crypto');

const baseUrl = (process.env.HITPAY_API_URL || '').replace(/\/+$/, '');
const apiKey = process.env.HITPAY_API_KEY || '';
const salt = process.env.HITPAY_SALT || '';
// Both GCash and Maya buttons use QR Ph: one code, payable from either wallet.
const qrMethod = process.env.HITPAY_QR_METHOD || 'qrph_netbank';

const configured = Boolean(baseUrl && apiKey);

async function call(path, options = {}) {
  const res = await fetch(baseUrl + path, {
    ...options,
    headers: {
      'X-BUSINESS-API-KEY': apiKey,
      'X-Requested-With': 'XMLHttpRequest',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* HitPay returned a non-JSON error page */ }
  if (!res.ok) {
    const message = (data && (data.message || data.error)) || `HitPay responded ${res.status}`;
    throw Object.assign(new Error(String(message)), { status: 502 });
  }
  return data;
}

async function createQr({ amountCentavos, reference, purpose }) {
  const body = new URLSearchParams({
    amount: (amountCentavos / 100).toFixed(2),
    currency: 'php',
    'payment_methods[]': qrMethod,
    generate_qr: 'true',
    reference_number: reference,
    purpose: purpose || `Coffee Spot order ${reference}`,
  });

  const data = await call('/v1/payment-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const qr = (data.qr_code_data && data.qr_code_data.qr_code) || data.qr_code || '';
  if (!qr) throw Object.assign(new Error('HitPay did not return a QR code.'), { status: 502 });
  return { ref: data.id, qr, status: data.status };
}

async function getStatus(ref) {
  const data = await call(`/v1/payment-requests/${encodeURIComponent(ref)}`);
  return data.status;
}

function verifyWebhook(rawBody, signature) {
  if (!salt || !signature) return false;
  const expected = crypto.createHmac('sha256', salt).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { configured, qrMethod, createQr, getStatus, verifyWebhook };