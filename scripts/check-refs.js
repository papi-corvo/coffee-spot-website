// Temporary diagnostic. Delete after use.
const { db } = require('../src/db/db');

const code = process.argv[2] || 'A-36CF5628';

const order = db.prepare('SELECT id, code, status FROM orders WHERE code = ?').get(code);
if (!order) {
  console.log('No order with code', code);
  process.exit(1);
}

const tables = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
);

console.log('order   :', order);
console.log('items   :', db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id));
console.log('payments:', db.prepare('SELECT * FROM payments WHERE order_id = ?').all(order.id));

console.log('history :', db.prepare('SELECT * FROM status_history WHERE order_id = ? ORDER BY id').all(order.id));

if (tables.has('payment_provider_refs')) {
  console.log('refs    :', db.prepare('SELECT * FROM payment_provider_refs WHERE order_id = ?').all(order.id));
} else {
  console.log('refs    : table payment_provider_refs is MISSING (migration 007 did not apply)');
}