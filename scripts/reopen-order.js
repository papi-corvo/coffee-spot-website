const { db } = require('../src/db/db');
const code = process.argv[2];
if (!code) {
  console.log('usage: node scripts/reopen-order.js A-FE3D037E');
  process.exit(1);
}
const o = db.prepare('SELECT id, status FROM orders WHERE code = ?').get(code);
if (!o) { console.log('No order with that code.'); process.exit(1); }
db.prepare("DELETE FROM status_history WHERE order_id = ? AND to_status = 'accepted'").run(o.id);
db.prepare("UPDATE orders SET status = 'new' WHERE id = ?").run(o.id);
console.log(`${code}: was ${o.status}, now new. Accept it again as an employee.`);