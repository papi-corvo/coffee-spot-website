const jwt = require('jsonwebtoken');
const { db } = require('../db/db');

// A browser asking for a page gets sent to the login screen; fetch()/XHR still gets JSON.
// Browsers send  Accept: text/html...  on navigation; fetch sends */* and never matches.
function refuse(req, res, status, message) {
  if (String(req.headers.accept || '').includes('text/html')) {
    const loginPath = req.path === '/admin' ? '/admin-login.html' : '/staff-login.html';
    return res.redirect(302, loginPath);
  }
  return res.status(status).json({ error: message });
}

function verifyAdmin(req, res, next) {
  const token = req.cookies.admin_token || req.cookies.auth_token;   // keep old sessions working
  if (!token) {
    return refuse(req, res, 401, 'Access denied. Please log in.');
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('JWT_SECRET is missing. Add it to .env and restart the server.');
    return res.status(500).json({ error: 'Server is not configured for logins.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, secret);
  } catch {
     return refuse(req, res, 401, 'Invalid or expired session. Please log in again.');
  }

  // Trust the database, not the token: the role and active flag may have changed.
  const staff = db.prepare('SELECT id, name, role, active FROM staff WHERE id = ?').get(decoded.id);
  if (!staff) {
    return refuse(req, res, 401, 'This account no longer exists. Please log in again.');
  }
  if (staff.active !== 1) {
    return refuse(req, res, 403, 'This account has been deactivated.');
  }
  if (staff.role !== 'admin') {
    return refuse(req, res, 403, 'Forbidden. Admin access required.');
  }

  req.staff = { id: staff.id, name: staff.name, role: staff.role };
  next();
}

module.exports = { verifyAdmin };