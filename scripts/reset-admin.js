/* Rotate an admin password from the terminal - the only lockout recovery.
   Usage:  node scripts/reset-admin.js                  (lists admin accounts)
           node scripts/reset-admin.js owner@coffeespot.com */
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db } = require('../src/db/db');

const email = String(process.argv[2] || '').trim().toLowerCase();

if (!email) {
  const admins = db.prepare(`
    SELECT name, email, active FROM staff
    WHERE role = 'admin' AND email IS NOT NULL
    ORDER BY name COLLATE NOCASE
  `).all();

  console.log('Usage: node scripts/reset-admin.js <admin email>');
  console.log(admins.length ? '\nAdmin accounts:' : '\nNo admin account has an email yet.');
  for (const a of admins) console.log(`  ${a.email}  (${a.name})${a.active ? '' : '  - inactive'}`);
  process.exit(admins.length ? 1 : 0);
}

const admin = db.prepare(`
  SELECT id, name, email FROM staff WHERE email = ? AND role = 'admin'
`).get(email);

if (!admin) {
  console.log(`No admin account uses ${email}. Run this script with no email to list them.`);
  process.exit(1);
}

const password = crypto.randomBytes(5).toString('hex'); // 10 characters, same as the panel
db.prepare('UPDATE staff SET password_hash = ?, active = 1 WHERE id = ?')
  .run(bcrypt.hashSync(password, 10), admin.id);

console.log(`\nPassword reset for ${admin.name} <${admin.email}>`);
console.log(`  Password: ${password}`);
console.log('  Shown once. Sign in at /admin-login.html. The previous password stops working now.');
console.log('  The account was also set to active, so a deactivated admin can sign in again.');