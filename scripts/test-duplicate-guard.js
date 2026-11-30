/* Run:  node scripts/test-duplicate-guard.js [order code]
   Proves payOrder() refuses a second payment on an already-paid order.
   Everything runs inside one transaction that is always rolled back, so the
   real data file is left exactly as it was. */
const { db } = require('../src/db/db');
const orders = require('../src/db/orders');

const CODE = process.argv[2] || 'A-EE5C5828';
const read = (code) => db.prepare(
  `SELECT o.status, p.method, p.reference_no
     FROM orders o LEFT JOIN payments p ON p.order_id = o.id
    WHERE o.code = ?`).get(code);

const before = read(CODE);
if (!before) { console.log('No order with code', CODE); process.exit(1); }
if (!before.method) { console.log(CODE, 'has no payment yet; pick a paid order.'); process.exit(1); }
console.log('before :', CODE, '| status', before.status, '| payment', before.method, before.reference_no);

let pass = false;
db.exec('BEGIN');
try {
  // Put the order where an employee would find it: paid, waiting to be closed.
  db.prepare("UPDATE orders SET status = 'accepted' WHERE code = ?").run(CODE);
  try {
    orders.payOrder(CODE, { method: 'maya', walletRef: '1234567890123', tenderedCentavos: 25000 });
    console.log('refused: no - a second payment was accepted');
  } catch (e) {
    console.log('refused:', e.status, '-', e.message);
    pass = e.status === 409 && /already been paid/i.test(e.message);
  }
} catch (e) {
  console.log('test error:', e.message);
} finally {
  db.exec('ROLLBACK');
}

const after = read(CODE);
const same = after.status === before.status && after.method === before.method
          && after.reference_no === before.reference_no;
console.log('after  :', CODE, '| status', after.status, '| payment', after.method, after.reference_no,
            same ? '(unchanged)' : '(CHANGED!)');
console.log(pass && same ? '\nPASS - second payment refused with 409, data untouched'
                         : '\nFAIL - see the lines above');
process.exit(pass && same ? 0 : 1);