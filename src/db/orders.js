const crypto = require('crypto');
const { db } = require('./db');
const { AppError } = require('./errors');
const { resolveLine } = require('./menu');
const settings = require('./settings');

const MAX_QTY = 20, MAX_LINES = 50, MAX_CASH_CENTAVOS = 100000000;  // 1 million pesos
const NAME_RULE = /^\p{L}[\p{L} ]{1,59}$/u;   // receiver name: letters and single spaces, 2 to 60
const PHONE_RULE = /^09\d{9}$/;
const DISCOUNT_ID_RULE = /^\d{1,17}$/;                    // PWD / senior ID: up to 17 digits
const DISCOUNT_NAME_RULE = /^\p{L}[\p{L} ]{0,59}$/u;      // letters and single spaces
const DELIV_NAME_RULE   = /^\p{L}[\p{L} ]{1,79}$/u;
const DELIV_STREET_RULE = /^[\p{L}\p{N}][\p{L}\p{N} .,#/-]*$/u;
const TYPES = { pickup: 'pickup', 'pick-up': 'pickup', 'pick up': 'pickup', delivery: 'delivery' };
const TYPE_LABEL = { pickup: 'Pick-up', delivery: 'Delivery' };
const PAY = ['cash', 'gcash', 'maya'];
const PAY_LABEL = { cash: 'Cash', gcash: 'GCash', maya: 'Maya' };

const STATUSES = ['pending', 'new', 'accepted', 'ready', 'done', 'rejected', 'voided'];
const OFFICIAL_REF = /^P-\d{4}-\d{6}$/;          // P-2026-000001, ours
const EDITABLE = ['pending', 'new', 'accepted', 'ready'];          // items can change only in these
// 'done' is not listed: an order only becomes done by recording a payment (Step 4).
const TRANSITIONS = {
  pending: ['new', 'rejected', 'voided'],
  new: ['accepted', 'rejected', 'voided'],
  accepted: ['ready', 'voided'],
  ready: ['voided'],
  done: [], rejected: [], voided: [],
};

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const normCode = (c) => clean(c, 30).toUpperCase().replace(/^CS:/, '');

/* ---------- rounding: half a centavo rounds up ---------- */
const discountAmount = (subCentavos, rateBps) => Math.floor((subCentavos * rateBps + 5000) / 10000);

/* ---------- reading ---------- */
function rowByCode(code) {
  const row = db.prepare('SELECT * FROM orders WHERE code = ?').get(normCode(code));
  if (!row) throw new AppError('Order not found.', 404);
  return row;
}

function hydrate(rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id), ph = ids.map(() => '?').join(',');
  const group = (list, key) => list.reduce((m, r) => { (m[r[key]] ||= []).push(r); return m; }, {});
  const q = (sql) => db.prepare(sql).all(...ids);

  const addr = Object.fromEntries(q(`SELECT * FROM delivery_addresses WHERE order_id IN (${ph})`).map((r) => [r.order_id, r]));
  const items = group(q(`SELECT * FROM order_items WHERE order_id IN (${ph}) ORDER BY id`), 'order_id');
  const opts = group(q(`SELECT o.* FROM order_item_options o JOIN order_items i ON i.id = o.order_item_id WHERE i.order_id IN (${ph}) ORDER BY o.id`), 'order_item_id');
  const disc = Object.fromEntries(q(`SELECT * FROM order_discounts WHERE order_id IN (${ph})`).map((r) => [r.order_id, r]));
  const pay = Object.fromEntries(q(`SELECT p.*, s.name AS cashier_name FROM payments p LEFT JOIN staff s ON s.id = p.staff_id AND COALESCE(s.role, '') <> 'admin' WHERE p.order_id IN (${ph})`).map((r) => [r.order_id, r]));
  // Who accepted the order. This is a fact on the order, so a reprint by another
  // staff member never borrows their name.
  const acceptedBy = q(`SELECT h.order_id, s.name AS staff_name FROM status_history h
                        JOIN staff s ON s.id = h.staff_id
                        WHERE h.order_id IN (${ph}) AND h.to_status = 'accepted'
                          AND h.staff_id IS NOT NULL AND COALESCE(s.role, '') <> 'admin'
                        ORDER BY h.id DESC`)
    .reduce((m, r) => { if (!(r.order_id in m)) m[r.order_id] = r.staff_name; return m; }, {});
  // The person who last handled the order (accepted it, or marked it done).
  // Website payments have no staff_id, so this is the only name we can print.
  const handled = q(`SELECT h.order_id, s.name AS staff_name FROM status_history h
                     JOIN staff s ON s.id = h.staff_id
                     WHERE h.order_id IN (${ph}) AND h.staff_id IS NOT NULL
                     ORDER BY h.id DESC`)
    .reduce((m, r) => { if (!(r.order_id in m)) m[r.order_id] = r.staff_name; return m; }, {});
  const rec = Object.fromEntries(q(`SELECT * FROM receipts WHERE order_id IN (${ph})`).map((r) => [r.order_id, r]));
  const refund = Object.fromEntries(q(`SELECT r.*, s.name AS staff_name FROM refunds r
                                        LEFT JOIN staff s ON s.id = r.staff_id
                                        WHERE r.order_id IN (${ph})`).map((r) => [r.order_id, r]));
  const pref = group(q(`SELECT * FROM payment_provider_refs WHERE order_id IN (${ph}) ORDER BY id`), 'order_id');

  return rows.map((o) => {
    const lines = (items[o.id] || []).map((it) => {
      const options = (opts[it.id] || []).map((x) => ({ name: x.name, price: x.price_centavos / 100 }));
      return {
        id: it.id, item: it.name, size: it.size, qty: it.quantity, price: it.unit_price_centavos / 100, options,
        name: options.length ? `${it.name} — ${options.map((x) => x.name).join(', ')}` : it.name,   // what the cart shows
      };
    });
    const subC = (items[o.id] || []).reduce((s, it) => s + it.unit_price_centavos * it.quantity, 0);
    const discC = disc[o.id] ? disc[o.id].amount_centavos : 0;
    const out = {
      id: o.code, status: o.status, channel: o.channel,
      type: TYPE_LABEL[o.order_type], receiverName: o.receiver_name, phone: o.phone,
      payPref: PAY_LABEL[o.pay_pref], note: o.note,
      time: new Date(o.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }),
      createdAt: o.created_at,
      address: addr[o.id] ? { fullName: addr[o.id].full_name, phone: addr[o.id].phone || '', street: addr[o.id].street,
                              barangay: addr[o.id].barangay, city: addr[o.id].city, notes: addr[o.id].notes || '' } : null,
      items: lines,
      totals: { sub: subC / 100, disc: discC / 100, total: (subC - discC) / 100 },
    };
    if (disc[o.id]) out.discount = { type: disc[o.id].type, id: disc[o.id].id_number, name: disc[o.id].name_on_id || '' };
    if (pay[o.id]) {
      const refNo = pay[o.id].reference_no || '';
      const official = OFFICIAL_REF.test(refNo);
      const refs = (pref[o.id] || []).map((r) => ({
        provider: r.provider, kind: r.ref_kind, value: r.ref_value, status: r.status, environment: r.environment,
      }));
      const wallet = refs.find((r) => r.kind === 'wallet');
      out.payment = {
        method: pay[o.id].method,
        cash: (pay[o.id].tendered_centavos || 0) / 100,
        ref: official ? refNo : '',
        // Legacy rows stored the customer's 13-digit number in reference_no:
        // surface it as a customer ref instead of rewriting history.
        customerRef: wallet ? wallet.value : (refNo && !official ? refNo : ''),
        refs,
      };
      // A payment has a cashier only when a staff member took it at the counter.
      // Website payments have no staff_id, so there is nobody to name.
      out.cashier = pay[o.id].cashier_name || null;
      out.paidAt = pay[o.id].paid_at;
      out.acceptedBy = handled[o.id] || null;
    }
    out.acceptedBy = acceptedBy[o.id] || null;
    if (rec[o.id]) out.receiptNo = rec[o.id].receipt_no;
    if (refund[o.id]) out.refund = {
      amount: refund[o.id].amount_centavos / 100,
      amountCentavos: refund[o.id].amount_centavos,
      reason: refund[o.id].reason,
      at: refund[o.id].created_at,
      staff: refund[o.id].staff_name || null,
    };
    return out;
  });
}

/* ---------- customer tracker: status only, no names, no totals ---------- */
const STAGE = {
  pending: 'received', new: 'received', accepted: 'preparing',
  ready: 'ready', done: 'completed', rejected: 'cancelled', voided: 'cancelled',
};

function trackOrder(code) {
  const o = db.prepare('SELECT id, code, status, order_type, created_at, updated_at FROM orders WHERE code = ?').get(normCode(code));
  if (!o) throw new AppError('Order not found.', 404);

  const timeline = db.prepare('SELECT to_status, created_at FROM status_history WHERE order_id = ? ORDER BY id').all(o.id)
    .map((h) => ({ stage: STAGE[h.to_status] || 'received', at: h.created_at }))
    .filter((h, i, all) => all.findIndex((x) => x.stage === h.stage) === i);   // the first time each stage happened

  const refund = db.prepare('SELECT amount_centavos, created_at FROM refunds WHERE order_id = ?').get(o.id);

  return {
    code: o.code,
    status: o.status,
    stage: STAGE[o.status] || 'received',
    type: TYPE_LABEL[o.order_type],
    placedAt: o.created_at,
    updatedAt: o.updated_at,
    timeline,
    // Amount only, and even when the refund is hidden from the admin ledger:
    // the customer was told at the counter, so the card must keep saying it.
    refund: refund ? { amount: refund.amount_centavos / 100, at: refund.created_at } : null,
  };
}

const getOrder = (code) => hydrate([rowByCode(code)])[0];
const findOrder = (code) => { try { return getOrder(code); } catch (e) { if (e.status === 404) return null; throw e; } };

function listOrders({ status, limit = 500 } = {}) {
  const wanted = status ? [].concat(status) : [];
  for (const s of wanted) if (!STATUSES.includes(s)) throw new AppError(`Unknown status: ${s}.`);
  const where = wanted.length ? `WHERE status IN (${wanted.map(() => '?').join(',')})` : '';
  const rows = db.prepare(`SELECT * FROM (SELECT * FROM orders ${where} ORDER BY created_at DESC, id DESC LIMIT ?)
                           ORDER BY created_at ASC, id ASC`).all(...wanted, Math.min(Math.max(limit, 1), 1000));
  return hydrate(rows);
}

/* ---------- writing ---------- */
function validateHeader(input = {}) {
    const receiverName = clean(input.receiverName, 60).replace(/\s+/g, ' ').trim();
  if (!NAME_RULE.test(receiverName)) throw new AppError('Please enter a valid name for the order.');
  const type = TYPES[clean(input.type, 20).toLowerCase()];
  if (!type) throw new AppError('Order type must be pick-up or delivery.');
  const payPref = clean(input.payPref, 10).toLowerCase() || 'cash';
  if (!PAY.includes(payPref)) throw new AppError('Payment must be cash, GCash or Maya.');

  let phone = clean(input.phone, 20), address = null;
  if (type === 'delivery') {
    const a = input.address || {};
    address = { fullName: clean(a.fullName, 80), phone: clean(a.phone, 20), street: clean(a.street, 160),
                barangay: clean(a.barangay, 80), city: clean(a.city, 80), notes: clean(a.notes, 300) };
    for (const [k, label] of [['fullName', 'full name'], ['street', 'street'], ['barangay', 'barangay'], ['city', 'city']])
      if (!address[k]) throw new AppError(`Delivery ${label} is required.`);
    if (!DELIV_NAME_RULE.test(address.fullName)) throw new AppError('Full name can only contain letters and spaces.');
    if (!DELIV_STREET_RULE.test(address.street)) throw new AppError('House, unit, or street can only contain letters, numbers, spaces, and , . # / - .');
    if (address.phone && !PHONE_RULE.test(address.phone)) throw new AppError('Phone number must be 11 digits starting with 09.');
    phone = phone || address.phone;
  }
  if (phone && !PHONE_RULE.test(phone)) throw new AppError('Phone number must be 11 digits starting with 09.');
  return { receiverName, type, payPref, phone: phone || null, note: clean(input.note, 300), address };
}

function priceLines(items) {
  if (!Array.isArray(items) || !items.length) throw new AppError('The order has no items.');
  if (items.length > MAX_LINES) throw new AppError(`An order can have at most ${MAX_LINES} lines.`);

  return items.map((line) => {
    const qty = Number(line?.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new AppError(`Quantity must be a whole number from 1 to ${MAX_QTY}.`);
    
    return { ...resolveLine(line), qty };        // the price comes from the menu table, whatever the browser sent
  });
}

function insertLines(orderId, lines) {
  const addLine = db.prepare('INSERT INTO order_items (order_id, menu_item_id, name, size, unit_price_centavos, quantity) VALUES (?, ?, ?, ?, ?, ?)');
  const addOpt = db.prepare('INSERT INTO order_item_options (order_item_id, name, price_centavos) VALUES (?, ?, ?)');
  for (const l of lines) {
    const id = addLine.run(orderId, l.menuItemId, l.name, l.size, l.unitCentavos, l.qty).lastInsertRowid;
    for (const o of l.options) addOpt.run(id, o.name, o.centavos);
  }
}
const touch = (id) => db.prepare(`UPDATE orders SET updated_at = ${NOW} WHERE id = ?`).run(id);
const history = (orderId, from, to, staffId, reason) =>
  db.prepare('INSERT INTO status_history (order_id, from_status, to_status, staff_id, reason) VALUES (?, ?, ?, ?, ?)').run(orderId, from, to, staffId ?? null, reason || null);

function newCode() {
  for (let i = 0; i < 8; i++) {
    const code = 'A-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    if (!db.prepare('SELECT 1 FROM orders WHERE code = ?').get(code)) return code;
  }
  throw new AppError('Could not create an order code. Please try again.', 500);
}

function createOrder(input) {
  return db.transaction(() => {
    const h = validateHeader(input);
    const lines = priceLines(input?.items);
    const orderId = db.prepare(
      'INSERT INTO orders (code, status, order_type, receiver_name, phone, pay_pref, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(newCode(), h.payPref === 'cash' ? 'new' : 'pending', h.type, h.receiverName, h.phone, h.payPref, h.note).lastInsertRowid;
    if (h.address) db.prepare('INSERT INTO delivery_addresses (order_id, full_name, phone, street, barangay, city, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(orderId, h.address.fullName, h.address.phone || null, h.address.street, h.address.barangay, h.address.city, h.address.notes || null);
    insertLines(orderId, lines);
    history(orderId, null, h.payPref === 'cash' ? 'new' : 'pending', null, h.payPref === 'cash' ? 'Order placed' : 'Awaiting online payment');
    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId)])[0];
  })();
}

function replaceItems(code, items, { staffId = null } = {}) {
  return db.transaction(() => {
    const o = rowByCode(code);
    if (!EDITABLE.includes(o.status)) throw new AppError(`A ${o.status} order can no longer be edited.`, 409);
    const lines = priceLines(items);              // also rejects an empty list: void the order instead
    db.prepare('DELETE FROM order_items WHERE order_id = ?').run(o.id);   // its options go with it
    insertLines(o.id, lines);
    touch(o.id);
    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)])[0];
  })();
}

function setNote(code, note) {
  const o = rowByCode(code);
  if (!EDITABLE.includes(o.status)) throw new AppError(`A ${o.status} order can no longer be edited.`, 409);
  db.prepare('UPDATE orders SET note = ? WHERE id = ?').run(clean(note, 300), o.id);
  touch(o.id);
  return getOrder(code);
}

function setStatus(code, to, { staffId = null, reason = null } = {}) {
  if (!STATUSES.includes(to)) throw new AppError(`Unknown status: ${to}.`);
  if (to === 'done') throw new AppError('An order is completed by recording its payment.');
  return db.transaction(() => {
    const o = rowByCode(code);
    if (!TRANSITIONS[o.status].includes(to)) throw new AppError(`An order cannot go from ${o.status} to ${to}.`, 409);
    // The same rule on the server: a paid order is not rejected or voided. It is
    // refunded, which is an admin job with its own record.
    if ((to === 'rejected' || to === 'voided') &&
        db.prepare('SELECT 1 FROM payments WHERE order_id = ?').get(o.id))
      throw new AppError('This order is already paid, so it cannot be rejected or voided.', 409);
    if ((to === 'rejected' || to === 'voided') && !clean(reason, 120)) throw new AppError('A reason is required.');
    db.prepare(`UPDATE orders SET status = ?, updated_at = ${NOW} WHERE id = ?`).run(to, o.id);
    history(o.id, o.status, to, staffId, clean(reason, 120));
    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)])[0];
  })();
}

// Closing a paid order. Money is already recorded, so this is only the
// hand-over step: accepted (or ready) -> done. It refuses an order with no
// payment, so nothing can reach 'done' without money.
function completeOrder(code, { staffId = null } = {}) {
  return db.transaction(() => {
    const o = rowByCode(code);
    if (o.status === 'done') throw new AppError('This order is already completed.', 409);
    if (!['accepted', 'ready'].includes(o.status)) throw new AppError('Accept the order before completing it.', 409);
    if (!db.prepare('SELECT 1 FROM payments WHERE order_id = ?').get(o.id))
      throw new AppError('This order has no payment. Record the payment instead.', 409);
    db.prepare(`UPDATE orders SET status = 'done', updated_at = ${NOW} WHERE id = ?`).run(o.id);
    history(o.id, o.status, 'done', staffId, 'Order completed');
    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)])[0];
  })();
}

function quoteTotals(code, discountType = 'regular') {
  if (!['regular', 'pwd', 'senior'].includes(discountType)) throw new AppError('Discount must be regular, PWD or senior.');
  const o = rowByCode(code);
  // Team decision: a delivery order never carries the PWD / senior discount.
  // This is the one function every payment path quotes through, so the rule
  // holds for the cashier, the API and the online checkout alike.
  if (discountType !== 'regular' && o.order_type === 'delivery')
    throw new AppError('PWD and senior discounts are not available on delivery orders.');
  const sub = db.prepare('SELECT COALESCE(SUM(unit_price_centavos * quantity), 0) AS s FROM order_items WHERE order_id = ?').get(o.id).s;
  const rateBps = discountType === 'regular' ? 0 : settings.getInt(`discount_${discountType}_bps`, 0);
  const disc = discountAmount(sub, rateBps);
  return { subCentavos: sub, discCentavos: disc, totalCentavos: sub - disc, rateBps,
           sub: sub / 100, disc: disc / 100, total: (sub - disc) / 100 };
}

/* ---------- reference numbering + external refs ---------- */
function nextPaymentRef() {
  const year = new Date().getFullYear();
  db.prepare('INSERT OR IGNORE INTO payment_sequences (year, last_number) VALUES (?, 0)').run(year);
  db.prepare('UPDATE payment_sequences SET last_number = last_number + 1 WHERE year = ?').run(year);
  const seq = db.prepare('SELECT last_number FROM payment_sequences WHERE year = ?').get(year).last_number;
  return `P-${year}-${String(seq).padStart(6, '0')}`;
}

function addProviderRef(orderId, { paymentId = null, provider, kind, value, status = 'confirmed', environment = 'live' }) {
  db.prepare(`INSERT OR IGNORE INTO payment_provider_refs
                (order_id, payment_id, provider, ref_kind, ref_value, status, environment, confirmed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(orderId, paymentId, provider, kind, String(value).trim(),
         status, environment, status === 'confirmed' ? new Date().toISOString() : null);
}

function payOrder(code, { method, tenderedCentavos, walletRef, referenceNo, reference_no, staffId, discountType = 'regular', discountId, discountName } = {}) {
  return db.transaction(() => {
    const o = rowByCode(code);
    if (o.status === 'done') throw new AppError('This order is already paid.', 409);
    if (o.status === 'voided' || o.status === 'rejected') throw new AppError('Cannot pay a voided or rejected order.', 409);

    // Money is already recorded for this order. The UNIQUE(order_id) index would
    // catch it too, but as a raw constraint error; refuse it in words instead.
    if (db.prepare('SELECT 1 FROM payments WHERE order_id = ?').get(o.id))
      throw new AppError('This order has already been paid.', 409);

    // 1. Validate the payment method and reference number before any money is recorded
    const payMethod = clean(method, 10).toLowerCase();
    if (!['cash', 'gcash', 'maya'].includes(payMethod)) throw new AppError('Payment must be cash, GCash or Maya.');

    // The customer's GCash/Maya reference is exactly 13 digits. Cash carries none.
    // The official merchant ref is generated further down; nobody types it.
    let customerRef = null;
    if (payMethod !== 'cash') {
      const rawRef = String(walletRef ?? reference_no ?? referenceNo ?? '').trim();
      if (!rawRef) throw new AppError('Enter the reference number shown in the customer’s GCash or Maya app.');
      if (!/^\d{13}$/.test(rawRef)) throw new AppError('A GCash or Maya reference number must be exactly 13 digits.');
      customerRef = rawRef;
    }

    // 2. Validate the discount ID before the discount is applied
    const totals = quoteTotals(o.code, discountType);
    const totalCentavos = totals.totalCentavos;

    let discount = null;
    if (discountType !== 'regular') {
      const idNumber = clean(discountId, 40);
      if (!idNumber) throw new AppError(`Enter the ${discountType === 'pwd' ? 'PWD' : 'senior citizen'} ID number for the discount.`);
      if (!DISCOUNT_ID_RULE.test(idNumber)) throw new AppError('The ID number must be 1 to 17 digits, numbers only.');
      const nameOnId = clean(discountName, 80).replace(/\s+/g, ' ').trim();
      if (nameOnId && !DISCOUNT_NAME_RULE.test(nameOnId)) throw new AppError('The name on the ID must use letters and spaces only.');
      discount = {
        type: discountType,
        rateBps: totals.rateBps,
        amountCentavos: totals.discCentavos,
        idNumber,
        nameOnId: nameOnId || null,
      };
    }

    // 3. Validate the cash received
    let tendered = totalCentavos;
    let changeCentavos = null;
    if (payMethod === 'cash') {
      tendered = Number(tenderedCentavos);
      if (!Number.isSafeInteger(tendered) || tendered < 0) throw new AppError('Cash received must be a whole number of centavos.');
      if (tendered > MAX_CASH_CENTAVOS) throw new AppError('Cash received is larger than this till can accept.');
      if (tendered < totalCentavos) throw new AppError('Cash tendered is less than the total amount.');
      changeCentavos = tendered - totalCentavos;
    }

    // ==========================================
    // NEW: RECEIPT GENERATION LOGIC
    // ==========================================
    const currentYear = new Date().getFullYear();
    
    // Get the current sequence for this year, or create it if it doesn't exist
    let seqRow = db.prepare('SELECT last_number FROM receipt_sequences WHERE year = ?').get(currentYear);
    if (!seqRow) {
      db.prepare('INSERT INTO receipt_sequences (year, last_number) VALUES (?, 0)').run(currentYear);
      seqRow = { last_number: 0 };
    }

    const nextNumber = seqRow.last_number + 1;
    
    // Update the sequence for the next order
    db.prepare('UPDATE receipt_sequences SET last_number = ? WHERE year = ?').run(nextNumber, currentYear);

    // Format: R-2026-000001 (Padded to 6 digits)
    const receiptNo = `R-${currentYear}-${String(nextNumber).padStart(6, '0')}`;

    // The official payment ref, same transaction as the receipt. Every sale gets
    // one, cash included: it is our own sequence, unrelated to the provider.
    const merchantRef = nextPaymentRef();

    // Create a JSON snapshot of the entire order for BIR compliance
    const shopSettings = settings.all(); // Gets your store name, TIN, address from the settings table
    const items = db.prepare('SELECT name, size, unit_price_centavos, quantity FROM order_items WHERE order_id = ?').all(o.id);
    
    // Record the PWD / Senior discount so the receipt, the order totals and BIR reporting agree
    if (discount) {
      db.prepare(`
        INSERT INTO order_discounts (order_id, type, rate_bps, amount_centavos, id_number, name_on_id)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        o.id,
        discount.type,
        discount.rateBps,
        discount.amountCentavos,
        discount.idNumber,
        discount.nameOnId
      );
    }

    const snapshot = {
      shop: shopSettings,
      receipt_no: receiptNo,
      order_code: o.code,
      date: new Date().toISOString(),
      cashier_id: staffId,
      items: items,
      totals: totals,
      discount: discount ? { type: discount.type, rate_bps: discount.rateBps, amount_centavos: discount.amountCentavos, id_number: discount.idNumber, name_on_id: discount.nameOnId } : null,
      payment: { method: payMethod, tenderedCentavos: tendered, change: changeCentavos, referenceNo: merchantRef, customerRef }
    };

    // Insert the receipt into the database
    db.prepare(`
      INSERT INTO receipts (
        receipt_no, order_id, issued_by, subtotal_centavos, discount_centavos, total_centavos, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      receiptNo,
      o.id,
      staffId || null,
      totals.subCentavos,
      totals.discCentavos,
      totalCentavos,
      JSON.stringify(snapshot)
    );
    // ==========================================
    // END NEW RECEIPT LOGIC
    // ==========================================

    // 2. Insert into payments table
    const paymentId = db.prepare(`
      INSERT INTO payments (order_id, method, amount_centavos, tendered_centavos, change_centavos, staff_id, reference_no)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      o.id,
      payMethod,
      totalCentavos,
      tenderedCentavos || totalCentavos,
      changeCentavos,
      staffId || null,
      merchantRef                 // P-YYYY-NNNNNN, never null
    ).lastInsertRowid;

    // 2b. Keep the customer's reference beside it, labelled as theirs.
    if (customerRef) {
      addProviderRef(o.id, { paymentId, provider: 'customer', kind: 'wallet', value: customerRef });
    }

    // 3. Update order status
    db.prepare(`UPDATE orders SET status = 'done', updated_at = ${NOW} WHERE id = ?`).run(o.id);
    
    // 4. Add to history
    history(o.id, o.status, 'done', staffId || null, 'Order paid');

    // 5. Return the hydrated order (which now includes the receiptNo)
    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)])[0];
  })();
}

/* Money given back. Deliberately not setStatus(): a refund does not undo the
   sale, it records the give-back and closes the order. The payment row and the
   receipt keep their numbers; the receipt is stamped void, never renumbered. */
function refundOrder(code, { staffId = null, reason = null } = {}) {
  const why = clean(reason, 120);
  if (!why) throw new AppError('A reason is required for a refund.');

  return db.transaction(() => {
    const o = rowByCode(code);
    const pay = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(o.id);
    if (!pay) throw new AppError('Only a paid order can be refunded.', 409);
    if (db.prepare('SELECT 1 FROM refunds WHERE order_id = ?').get(o.id))
      throw new AppError('This order has already been refunded.', 409);

    // Refund window: 1 hour after this order's payment time.
    const REFUND_WINDOW_MS = 60 * 60 * 1000;
    const paidAt = Date.parse(pay.paid_at);
    if (!Number.isFinite(paidAt) || Date.now() - paidAt > REFUND_WINDOW_MS) {
      throw new AppError('The 1-hour refund window for this order has closed.', 409);
    }

    if (db.prepare('SELECT 1 FROM refunds WHERE order_id = ?').get(o.id))
      throw new AppError('This order has already been refunded.', 409);

    db.prepare(`INSERT INTO refunds (order_id, payment_id, amount_centavos, reason, staff_id)
                VALUES (?, ?, ?, ?, ?)`).run(o.id, pay.id, pay.amount_centavos, why, staffId || null);

    db.prepare(`UPDATE receipts SET voided_at = ${NOW}, void_reason = ? WHERE order_id = ?`)
      .run(`Refunded: ${why}`, o.id);

    db.prepare(`UPDATE orders SET status = 'voided', updated_at = ${NOW} WHERE id = ?`).run(o.id);
    history(o.id, o.status, 'voided', staffId, `Refunded: ${why}`);

    return hydrate([db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)])[0];
  })();
}

module.exports = { createOrder, getOrder, findOrder, listOrders, replaceItems, setNote, setStatus, quoteTotals, trackOrder,
                   payOrder, completeOrder, refundOrder, discountAmount, nextPaymentRef, addProviderRef,
                   STATUSES, EDITABLE, TRANSITIONS, MAX_QTY };