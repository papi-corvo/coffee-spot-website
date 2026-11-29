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

// A paid payment request carries one entry per successful payment; that id is the
// transaction reference the provider can be checked against later.
function transactionIdOf(data) {
  const list = Array.isArray(data && data.payments) ? data.payments : [];
  const last = list.length ? list[list.length - 1] : null;
  if (!last) return String((data && data.payment_id) || '').trim();
  // The dashboard's "Reference number" (MOCKREF_… in sandbox) is what a checker
  // searches for, so prefer it over the internal charge uuid.
  const method = Array.isArray(last.payment_methods) ? last.payment_methods[0] : null;
  return String(last.reference_number
    || (method && method.reference_number)
    || last.reference
    || last.id || '').trim();
}

async function getPayment(ref) {
  const data = await call(`/v1/payment-requests/${encodeURIComponent(ref)}`);
  const list = Array.isArray(data && data.payments) ? data.payments : [];
  const last = list.length ? list[list.length - 1] : null;
  return {
    status: data && data.status,
    transactionId: transactionIdOf(data),
    chargeId: last ? String(last.id || '') : '',
  };
}

/* The QR Ph "Reference number" the dashboard shows (MOCKREF_… in sandbox) lives on
   the charge, not on the payment request. Best effort: the sale is already settled,
   so a lookup failure must never block it. */
function findReference(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 5) return '';
  for (const value of Object.values(node)) {
    if (typeof value === 'string' && /^MOCKREF_/i.test(value.trim())) return value.trim();
  }
  for (const [key, value] of Object.entries(node)) {
    if (/^reference/i.test(key) && typeof value === 'string' && value.trim()) return value.trim();
    if (value && typeof value === 'object') {
      const found = findReference(value, depth + 1);
      if (found) return found;
    }
  }
  return '';
}

async function getChargeReference(chargeId) {
  const id = String(chargeId || '').trim();
  if (!id) return '';
  try {
    return findReference(await call(`/v1/charges/${encodeURIComponent(id)}`));
  } catch (err) {
    console.warn('[hipay] charge lookup failed:', err.message);
    return '';
  }
}

async function getStatus(ref) {
  return (await getPayment(ref)).status;
}

function verifyWebhook(rawBody, signature) {
  if (!salt || !signature) return false;
  const expected = crypto.createHmac('sha256', salt).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { configured, qrMethod, createQr, getPayment, getChargeReference, getStatus, verifyWebhook };