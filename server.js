// server.js
require('dotenv').config();
const express = require('express');
const path = require('path');
const compression = require('compression');

// Import the auth routes
const cookieParser = require('cookie-parser');
const authRoutes = require('./src/routes/auth');
const adminRoutes = require('./src/routes/admin');
const menuRoutes = require('./src/routes/menu');
const checkout = require('./src/routes/checkout');
const { verifyAdmin } = require('./src/middleware/adminMiddleware');
const { verifyToken } = require('./src/middleware/authMiddleware');
const { limit, userOrIp } = require('./src/middleware/rateLimit');

// 1. Initialize Express
const app = express();

// Trust the proxy if it's behind one (like Cloudflare Tunnel)
app.set('trust proxy', 1);

// gzip/brotli for JSON, HTML, CSS and JS. Images are already compressed.
app.use(compression());

// 2. The HitPay webhook must see the RAW body, so it goes BEFORE express.json()
app.post('/api/checkout/webhook', express.raw({ type: '*/*' }), checkout.webhook);

// 3. Middleware to read JSON from the frontend
app.use(express.json());

app.use(cookieParser());

// Rate limits (memory, one process). RATE_LIMIT=0 turns them all off.
// Every /api call: 120 a minute, per signed-in user or per IP.
app.use('/api', limit({ scope: 'api', limit: 120, identity: userOrIp }));
// Guest orders: 30 a minute and 300 an hour per IP.
app.use('/api/orders', limit({ scope: 'orders-minute', limit: 30, writeOnly: true }));
app.use('/api/orders', limit({ scope: 'orders-hour', limit: 300, windowMs: 60 * 60 * 1000, writeOnly: true }));
// Uploads: 60 an hour, mounted before the general admin limiter.
app.use('/api/admin/upload', limit({ scope: 'upload', limit: 60, windowMs: 60 * 60 * 1000 }));

app.use('/api/auth/login', limit({ scope: 'login-staff', limit: 10 }));
app.use('/api/auth/admin-login', limit({ scope: 'login-admin', limit: 10 }));

app.use('/api/auth', authRoutes);

// Protect all admin routes with the verifyAdmin bouncer
app.use('/api/admin', verifyAdmin, limit({ scope: 'admin-write', limit: 60, writeOnly: true }), adminRoutes);

// Connect your Menu Routes
app.use('/api/menu', menuRoutes);

// 4. Ensure the upload directory exists, then serve frontend files
const fs = require('fs');
const uploadDir = path.join(__dirname, 'public', 'image', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
// Headers must be set before express.static sends the file.
// A month is wrong for uploads: admin.js names the file after the item,
// so a re-upload reuses the filename and immutable would pin the old photo.
const CACHE_RULES = [
  [/^\/image\/uploads\//, 'public, max-age=300, must-revalidate'],
  [/^\/image\//, 'public, max-age=2592000, immutable'],
  [/\.(css|js)$/, 'public, max-age=300, must-revalidate'],
  [/\.html?$/, 'no-cache'],
];
app.use((req, res, next) => {
  const rule = CACHE_RULES.find(([pattern]) => pattern.test(req.path));
  if (rule) res.set('Cache-Control', rule[1]);
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Protect the Cashier HTML
app.get('/cashier', verifyToken, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'src', 'views', 'employeeView.html'));
});


// Old or autocompleted URLs land on the real pages instead of a bare "Cannot GET".
app.get('/admin.html', (req, res) => res.redirect(301, '/admin'));
app.get('/employeeView.html', (req, res) => res.redirect(301, '/cashier'));
// Protect the Admin Dashboard HTML
app.get('/admin', verifyAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'src', 'views', 'admin.html'));
});

// 5. Connect your API Routes
const orderRoutes = require('./src/routes/orders');
app.use('/api/orders', orderRoutes);

// Online (QR Ph) checkout — after express.json(), because /start reads JSON
app.use('/api/checkout', checkout.router);

// Anything reaching here matched no route: 60 a minute per client
app.use(limit({ scope: 'unmatched', limit: 60 }));

// Global error handler
app.use((err, req, res, next) => {
  console.error("GLOBAL SERVER ERROR:", err.message);
  res.status(500).json({ error: err.message || 'Internal Server Error' });
});

// 6. Start the server
const PORT = 3000;
app.listen(PORT, () => {
  console.log(`
======================================================
                  COFFEE SPOT SERVER
======================================================
Customer View  : http://localhost:${PORT}
Staff Login    : http://localhost:${PORT}/staff-login.html
Admin Login    : http://localhost:${PORT}/admin-login.html

Menu API JSON  : http://localhost:${PORT}/api/menu

------------------------------------------------------

Press Ctrl+C to stop the server.
  `);
});