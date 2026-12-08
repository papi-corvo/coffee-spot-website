const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db/db');
const { verifyAdmin } = require('../middleware/adminMiddleware');
const { verifyToken } = require('../middleware/authMiddleware');

const JWT_SECRET = process.env.JWT_SECRET;

// ---------- login input rules (mirror of the two login pages) ----------
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_RULE = /^[A-Za-z0-9][A-Za-z0-9-]{1,19}$/;
const PIN_RULE = /^\d{4,8}$/;
const PASSWORD_MAX = 72;   // bcrypt reads only the first 72 bytes

const asText = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// ---------- wrong-PIN lockout (SQLite, so it survives a restart) ----------
const LOCK_AFTER = 5;                  // wrong tries before the lock
const LOCK_MS = 15 * 60 * 1000;        // 15 minutes
const ISO = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function lockedFor(key) {
  const row = db.prepare('SELECT locked_until FROM login_lockouts WHERE account_key = ?').get(key);
  if (!row || !row.locked_until) return 0;
  const left = Date.parse(row.locked_until) - Date.now();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

// Returns { attemptsLeft } or { lockedFor } — the number the page shows next.
function bumpFailures(key) {
  db.prepare(`INSERT INTO login_lockouts (account_key, failures, updated_at) VALUES (?, 1, ${ISO})
              ON CONFLICT(account_key) DO UPDATE SET failures = failures + 1, updated_at = ${ISO}`).run(key);
  const { failures } = db.prepare('SELECT failures FROM login_lockouts WHERE account_key = ?').get(key);
  if (failures >= LOCK_AFTER) {
    db.prepare(`UPDATE login_lockouts SET failures = 0, locked_until = ?, updated_at = ${ISO}
                WHERE account_key = ?`).run(new Date(Date.now() + LOCK_MS).toISOString(), key);
    return { lockedFor: Math.ceil(LOCK_MS / 1000) };
  }
  return { attemptsLeft: LOCK_AFTER - failures };
}

function clearFailures(key) {
  db.prepare('DELETE FROM login_lockouts WHERE account_key = ?').run(key);
}

function tooMany(res, seconds) {
  res.set('Retry-After', String(seconds));
  return res.status(423).json({
    error: 'Too many wrong tries. Please wait a few minutes and try again.',
    retryAfter: seconds
  });
}

router.post('/login', async (req, res) => {
  try {
    const employeeCode = asText(req.body && req.body.employeeCode, 20);
    const pin = typeof (req.body && req.body.pin) === 'string' ? req.body.pin.trim() : '';

    if (!employeeCode || !pin) {
      return res.status(400).json({ error: 'Employee ID and PIN are required.' });
    }
    if (!CODE_RULE.test(employeeCode)) {
      return res.status(400).json({ error: 'Employee ID: letters, numbers and dashes only.' });
    }
    if (!PIN_RULE.test(pin)) {
      return res.status(400).json({ error: 'PIN must be 4 to 8 numbers.' });
    }

    // per-account lockout: keyed on the employee code, not the IP
    const lockKey = 'staff:' + String(employeeCode).trim().toLowerCase();
    const locked = lockedFor(lockKey);
    if (locked) return tooMany(res, locked);

    // Find staff by employee code
    const staff = db.prepare("SELECT * FROM staff WHERE employee_code = ? COLLATE NOCASE AND active = 1 AND role <> 'admin'").get(String(employeeCode).trim());
    if (!staff) {
      const state = bumpFailures(lockKey);   // same generic answer, and it still counts toward the lock
      if (state.lockedFor) return tooMany(res, state.lockedFor);
      return res.status(401).json({ error: 'Invalid Employee ID or PIN.', attemptsLeft: state.attemptsLeft });
    }

    // Compare provided PIN with hashed PIN
    const isMatch = await bcrypt.compare(pin, staff.pin_hash);
    if (!isMatch) {
      const state = bumpFailures(lockKey);
      if (state.lockedFor) return tooMany(res, state.lockedFor);
      return res.status(401).json({ error: 'Invalid Employee ID or PIN.', attemptsLeft: state.attemptsLeft });
    }
    clearFailures(lockKey);

    // Generate JWT token (expires in 12 hours)
    const token = jwt.sign(
      { id: staff.id, name: staff.name, role: staff.role },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    // Set token as HttpOnly cookie
    // Set token as HttpOnly cookie
    res.cookie('auth_token', token, {
      httpOnly: true,
      // Trust the proxy if it's using HTTPS (like Cloudflare Tunnel)
      secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
      sameSite: 'lax', // 'lax' works better with redirects than 'strict'
      maxAge: 12 * 60 * 60 * 1000 // 12 hours
    });

    res.json({ 
      message: 'Login successful', 
      staff: { name: staff.name, role: staff.role } 
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST: Admin Login (Email + Password)
router.post('/admin-login', async (req, res) => {
  try {
    const email = asText(req.body && req.body.email, 254).toLowerCase();
    const password = typeof (req.body && req.body.password) === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    if (!EMAIL_RULE.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (password.length > PASSWORD_MAX) {
      return res.status(400).json({ error: 'Password is too long.' });
    }

    // per-account lockout: keyed on the email, not the IP
    const lockKey = 'admin:' + String(email).trim().toLowerCase();
    const locked = lockedFor(lockKey);
    if (locked) return tooMany(res, locked);

    // Find admin by email
    const admin = db.prepare('SELECT * FROM staff WHERE email = ? AND role = ? AND active = 1').get(String(email).trim().toLowerCase(), 'admin');
    if (!admin) {
      const state = bumpFailures(lockKey);   // still answers with the same generic message
      if (state.lockedFor) return tooMany(res, state.lockedFor);
      return res.status(401).json({ error: 'Invalid email or password.', attemptsLeft: state.attemptsLeft });
    }

    // Compare password
    const isMatch = await bcrypt.compare(password, admin.password_hash);
    if (!isMatch) {
      const state = bumpFailures(lockKey);
      if (state.lockedFor) return tooMany(res, state.lockedFor);
      return res.status(401).json({ error: 'Invalid email or password.', attemptsLeft: state.attemptsLeft });
    }
    clearFailures(lockKey);

    // Generate JWT
    const token = jwt.sign(
      { id: admin.id, name: admin.name, role: admin.role },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    // Set cookie
    res.cookie('admin_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 12 * 60 * 60 * 1000
    });

    res.json({ message: 'Admin login successful', staff: { name: admin.name, role: admin.role } });
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET: Who is signed in right now (cashier or admin)
router.get('/session', verifyToken, (req, res) => {
  res.json({ staff: { id: req.staff.id, name: req.staff.name, role: req.staff.role } });
});

// GET: Check if the current user is a valid Admin
router.get('/me', verifyAdmin, (req, res) => {
  // If they reach here, the middleware verified they are an admin
  res.json({ staff: req.staff });
});

module.exports = router;