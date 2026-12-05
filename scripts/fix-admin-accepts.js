// One-off cleanup: an admin account must never be the one who accepted an order.
// Removes those history rows and puts the orders back to 'new' so an employee can
// accept them properly.
const { db } = require('../src/db/db');

const rows = db.prepare(`
  SELECT h.id, h.order_id, o.code, s.name
  FROM status_history h
  JOIN orders o ON o.id = h.order_id
  JOIN staff s ON s.id = h.staff_id
  WHERE h.to_status = 'accepted' AND s.role = 'admin'
`).all();

if (!rows.length) {
  console.log('Nothing to fix: no order was accepted by an admin account.');
  process.exit(0);
}

const clear = db.prepare('DELETE FROM status_history WHERE id = ?');
const reopen = db.prepare("UPDATE orders SET status = 'new' WHERE id = ? AND status = 'accepted'");

for (const r of rows) {
  clear.run(r.id);
  reopen.run(r.order_id);
  console.log(`${r.code}: removed admin accept by ${r.name}, order is back to new.`);
}