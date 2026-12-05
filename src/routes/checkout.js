/* =====================================================================
   src/routes/checkout.js — online (QR Ph) checkout for the website.

   POST /api/checkout/start          browser asks for a QR: order is created,
                                     parked as 'pending', HitPay mints the code.
   GET  /api/checkout/:code/status   the open modal polls this until paid.
   POST /api/checkout/webhook        HitPay tells us it was paid (after deploy).

   An unpaid attempt is never shown to the cashier: the order stays 'pending'
   until payments-online settles it, and a failed start voids it again.
   ===================================================================== */
const express = require('express');
const router = express.Router();
const { db } = require('../db/db');
const orders = require('../db/orders');
const online = require('../db/payments-online');
const hipay = require('../config/hipay');

const MIN_ONLINE_CENTAVOS = 2000;   // HitPay refuses anything below PHP 20.00
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const WALLETS = ['gcash', 'maya'];

const fail = (res, status, message) => res.status(status).json({ error: message });
const httpStatus = (err, fallback) => (Number.isInteger(err && err.status) ? err.status : fallback);

/* The browser posts the same body it posts to POST /api/orders, plus the
   wallet it picked. Accept that flat, or wrapped as { order: {...} }. */
function readInput(body) {
  const src = body && typeof body === 'object' ? body : {};
  const order = src.order && typeof src.order === 'object' ? src.order
    : src.payload && typeof src.payload === 'object' ? src.payload : src;
  const wallet = String(src.payMethod || src.payPref || order.payMethod || order.payPref || '')
    .trim().toLowerCase();
  return { order, wallet };
}

/* Keep the order out of the cashier queue until the wallet actually pays. */
function park(code) {
  const row = db.prepare('SELECT id, status FROM orders WHERE code = ?').get(code);
  if (!row || row.status !== 'new') return;
  db.prepare(`UPDATE orders SET status = 'pending', updated_at = ${NOW} WHERE id = ?`).run(row.id);
  db.prepare(`INSERT INTO status_history (order_id, from_status, to_status, staff_id, reason)
              VALUES (?, 'new', 'pending', NULL, 'Waiting for online payment')`).run(row.id);
}

/* A start that dies half-way must not leave a live order behind. */
function discard(code, reason) {
  try {
    orders.setStatus(code, 'voided', { reason });
  } catch (err) {
    try { db.prepare('DELETE FROM orders WHERE code = ?').run(code); } catch (e) { /* already gone */ }
  }
}

/* ---------- 1. customer asks for a QR ---------- */
router.post('/start', async (req, res) => {
  const { order, wallet } = readInput(req.body);
  const given = String((req.body && (req.body.code || req.body.orderCode)) || '').trim().toUpperCase();
  const resuming = Boolean(given) && !Array.isArray(order.items);

  let code = given;
  if (!resuming) {
    if (!WALLETS.includes(wallet)) return fail(res, 400, 'Please choose GCash or Maya for online payment.');

    let created;
    try {
      created = orders.createOrder({ ...order, payPref: wallet });
    } catch (err) {
      return fail(res, httpStatus(err, 400), err.message);
    }
    code = created.id;              // hydrate() exposes the code as id
    park(code);
  }

  try {
    const totals = orders.quoteTotals(code, 'regular');
    if (totals.totalCentavos < MIN_ONLINE_CENTAVOS) {
      if (!resuming) discard(code, 'Below the online minimum');
      return fail(res, 400,
        `Online payment needs at least PHP ${(MIN_ONLINE_CENTAVOS / 100).toFixed(2)}. ` +
        'Please add more items, or choose Cash and pay at the counter.');
    }

    const pay = await online.start(code);
    return res.status(201).json({
      code: pay.code || code,
      orderCode: code,
      method: pay.method,
      amount: pay.amount,
      qr: pay.qr,
      expiresAt: pay.expiresAt,
    });
  } catch (err) {
    if (!resuming) discard(code, 'QR code could not be created');
    console.error('[checkout] start failed:', err.message);
    return fail(res, httpStatus(err, 502), err.message || 'Could not start the online payment.');
  }
});

/* ---------- 2. the modal polls this ---------- */
router.get('/:code/status', async (req, res) => {
  try {
    const state = await online.refresh(req.params.code);
    const paid = state.status === 'completed';
    return res.json({
      code: state.code,
      status: state.status,                       // pending | completed | expired | failed | canceled | none
      paid,
      orderStatus: state.orderStatus,
      order: paid ? orders.findOrder(state.code) : null,
    });
  } catch (err) {
    return fail(res, httpStatus(err, 500), err.message);
  }
});

/* ---------- 3. HitPay confirms the payment ---------- */
function settleByOrderCode(code) {
  const row = db.prepare(`SELECT p.provider_ref FROM online_payments p
                          JOIN orders o ON o.id = p.order_id
                          WHERE o.code = ? ORDER BY p.id DESC LIMIT 1`).get(String(code).toUpperCase());
  return row ? online.completeFromWebhook(row.provider_ref) : false;
}

function webhook(req, res) {
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const signature = req.get('hitpay-signature') || '';
    if (!hipay.verifyWebhook(raw, signature)) {
      console.warn('[checkout] webhook rejected: missing or wrong signature');
      return res.status(401).json({ error: 'Invalid signature.' });
    }

    let body;
    try { body = JSON.parse(raw.toString('utf8') || '{}'); }
    catch { return res.status(400).json({ error: 'Body is not JSON.' }); }

    const status = String(body.status || '').toLowerCase();
    const refs = [body.payment_request_id, body.payment_request, body.id, body.payment_id]
      .filter(Boolean).map(String);

    let settled = false;
    if (status === 'completed') {
      for (const ref of refs) {
        try { if (online.completeFromWebhook(ref, String(body.payment_id || ''))) { settled = true; break; } }
        catch (err) { console.error('[checkout] webhook settle failed for', ref, err.message); }
      }
      if (!settled && body.reference_number) settled = settleByOrderCode(String(body.reference_number));
    }

    console.log(`[checkout] webhook ${status || '(no status)'} refs=${refs.join(',') || '-'} settled=${settled}`);
    return res.json({ received: true, settled });
  } catch (err) {
    console.error('[checkout] webhook error:', err.message);
    return res.status(200).json({ received: true, settled: false });   // never make HitPay loop forever
  }
}

module.exports = { router, webhook };