const { db } = require('./db');
const { AppError } = require('./errors');
const settings = require('./settings');
const orders = require('./orders');
const hipay = require('../config/hipay');

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const TTL_MINUTES = 15;
const LABEL = { gcash: 'GCash', maya: 'Maya' };
const ENV_NAME = /sandbox/i.test(process.env.HITPAY_API_URL || '') ? 'sandbox' : 'live';

const rowByCode = (code) => {
  const row = db.prepare('SELECT * FROM orders WHERE code = ?').get(String(code).trim().toUpperCase());
  if (!row) throw new AppError('Order not found.', 404);
  return row;
};

/* ---------- start a payment ---------- */
function start(code) {
  if (!hipay.configured) throw new AppError('Online payment is not configured yet.', 503);

  const o = rowByCode(code);
  if (o.status === 'done') throw new AppError('This order is already paid.', 409);
  if (o.status === 'voided' || o.status === 'rejected') throw new AppError('This order can no longer be paid.', 409);
  if (o.pay_pref === 'cash') throw new AppError('This order is set to pay at the counter.');

  const totals = orders.quoteTotals(o.code, 'regular');
  if (totals.totalCentavos < 100) throw new AppError('Amount is below the QR Ph minimum.');

  return hipay.createQr({
    amountCentavos: totals.totalCentavos,
    reference: o.code,
    purpose: `Coffee Spot order ${o.code}`,
  }).then((qr) => {
    const expiresAt = new Date(Date.now() + TTL_MINUTES * 60000).toISOString();
    db.prepare(`INSERT INTO online_payments (order_id, provider_ref, method, amount_centavos, qr_code, expires_at)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .run(o.id, qr.ref, o.pay_pref, totals.totalCentavos, qr.qr, expiresAt);

    // The provider's reference exists from the start, labelled as not yet paid.
    orders.addProviderRef(o.id, { provider: 'hitpay', kind: 'payment_request',
                                  value: qr.ref, status: 'waiting', environment: ENV_NAME });

    return { code: o.code, method: o.pay_pref, amount: totals.total, qr: qr.qr, expiresAt, providerRef: qr.ref };
  });
}

/* ---------- confirm with HitPay ---------- */
async function refresh(code) {
  const o = rowByCode(code);
  const intent = db.prepare(`SELECT * FROM online_payments WHERE order_id = ?
                             ORDER BY id DESC LIMIT 1`).get(o.id);

  if (!intent) return { code: o.code, orderStatus: o.status, status: 'none' };
  if (intent.status === 'completed') return { code: o.code, orderStatus: o.status, status: 'completed' };

  const expired = Date.parse(intent.expires_at) < Date.now();
  let status = intent.status, transactionRef = '', chargeId = '';

  try {
    const seen = await hipay.getPayment(intent.provider_ref);
    status = seen.status;
    transactionRef = seen.transactionId;
    chargeId = seen.chargeId;
  } catch (err) {
    // Provider unreachable: report what we know, keep polling on the next request.
    if (expired) status = 'expired';
  }

  if (status === 'completed') {
    // The dashboard's Reference number (MOCKREF_…), not the internal charge uuid.
    const providerRef = await hipay.getChargeReference(chargeId);
    return { code: o.code, orderStatus: settle(intent, providerRef || transactionRef).status, status };
  }
  if (status !== intent.status) {
    db.prepare('UPDATE online_payments SET status = ? WHERE id = ?').run(status, intent.id);
  }
  return { code: o.code, orderStatus: o.status, status: expired && status === 'pending' ? 'expired' : status };
}

/* ---------- record the sale ---------- */
// One row per provider transaction, attached to the payment it paid for.
function saveTransaction(orderId, paymentId, transactionRef) {
  const txn = String(transactionRef || '').trim();
  if (!txn) return;
  const exists = db.prepare(`SELECT 1 FROM payment_provider_refs
                             WHERE payment_id = ? AND ref_kind = 'transaction'`).get(paymentId);
  if (exists) return;
  orders.addProviderRef(orderId, { paymentId, provider: 'hitpay', kind: 'transaction',
                                   value: txn, environment: ENV_NAME });
}

const settle = (intent, transactionRef = '') => db.transaction(() => {
  const already = db.prepare('SELECT 1 FROM payments WHERE order_id = ?').get(intent.order_id);
  if (already) {
    saveTransaction(intent.order_id, already.id, transactionRef);   // late webhook, ref still lands
    return db.prepare('SELECT * FROM orders WHERE id = ?').get(intent.order_id);
  }

  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(intent.order_id);
  const atm = new Date().toISOString();

  db.prepare('UPDATE online_payments SET status = ?, paid_at = ? WHERE id = ?').run('completed', atm, intent.id);

  // Same shape the counter writes, minus a staff member: the wallet paid it.
  const merchantRef = orders.nextPaymentRef();
  const paymentId = db.prepare(`INSERT INTO payments (order_id, method, amount_centavos, tendered_centavos, change_centavos, reference_no, staff_id)
              VALUES (?, ?, ?, ?, ?, ?, NULL)`)
    .run(o.id, intent.method, intent.amount_centavos, intent.amount_centavos, 0, merchantRef).lastInsertRowid;

  // The HitPay ref we stored at /start is now confirmed and linked to the payment.
  const linked = db.prepare(`UPDATE payment_provider_refs
                                SET payment_id = ?, status = 'confirmed', confirmed_at = ?
                              WHERE order_id = ? AND status = 'waiting'`)
    .run(paymentId, atm, o.id).changes;
  if (!linked) {
    orders.addProviderRef(o.id, { paymentId, provider: 'hitpay', kind: 'payment_request',
                                  value: intent.provider_ref, environment: ENV_NAME });
  }
  saveTransaction(o.id, paymentId, transactionRef);

  issueReceipt(o, intent, merchantRef);

  if (o.status === 'pending') {
    db.prepare(`UPDATE orders SET status = 'new', updated_at = ${NOW} WHERE id = ?`).run(o.id);
    db.prepare('INSERT INTO status_history (order_id, from_status, to_status, staff_id, reason) VALUES (?, ?, ?, NULL, ?)')
      .run(o.id, 'pending', 'new', 'Paid online with ' + LABEL[intent.method]);
  }
  return db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id);
})();

function issueReceipt(o, intent, merchantRef) {
  const exists = db.prepare('SELECT 1 FROM receipts WHERE order_id = ?').get(o.id);
  if (exists) return;

  const year = new Date().getFullYear();
  if (!db.prepare('SELECT 1 FROM receipt_sequences WHERE year = ?').get(year)) {
    db.prepare('INSERT INTO receipt_sequences (year, last_number) VALUES (?, 0)').run(year);
  }
  db.prepare('UPDATE receipt_sequences SET last_number = last_number + 1 WHERE year = ?').run(year);
  const seq = db.prepare('SELECT last_number FROM receipt_sequences WHERE year = ?').get(year).last_number;
  const receiptNo = `R-${year}-${String(seq).padStart(6, '0')}`;

  const items = db.prepare('SELECT name, size, unit_price_centavos, quantity FROM order_items WHERE order_id = ?').all(o.id);
  const totals = orders.quoteTotals(o.code, 'regular');
  const snapshot = {
    shop: settings.all(), receipt_no: receiptNo, order_code: o.code, date: new Date().toISOString(),
    cashier_id: null, paid_online: intent.method, provider_ref: intent.provider_ref, merchant_ref: merchantRef || null,
    items, totals, payment: { method: intent.method, amount: intent.amount_centavos / 100 },
  };

  db.prepare(`INSERT INTO receipts (receipt_no, order_id, issued_by, subtotal_centavos, discount_centavos, total_centavos, snapshot_json)
              VALUES (?, ?, NULL, ?, ?, ?, ?)`)
    .run(receiptNo, o.id, totals.subCentavos, totals.discCentavos, totals.totalCentavos, JSON.stringify(snapshot));
}

/* ---------- webhook entry point ---------- */
function completeFromWebhook(reference, transactionRef = '') {
  const intent = db.prepare('SELECT * FROM online_payments WHERE provider_ref = ?').get(reference);
  if (!intent) return false;
  settle(intent, transactionRef);
  return true;
}

module.exports = { start, refresh, completeFromWebhook };