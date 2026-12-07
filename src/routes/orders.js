const express = require('express');
const router = express.Router();
const orderService = require('../db/orders');
const { verifyToken } = require('../middleware/authMiddleware');
const { db } = require('../db/db');
const trackLimit = require('../middleware/trackLimit');

// Orders are taken by employees. An admin account has its own pages and must
// never be recorded as the person who accepted or paid for an order.
function employeeOnly(req, res, next) {
  const row = db.prepare('SELECT role FROM staff WHERE id = ?').get(req.staff && req.staff.id);
  if (!row || row.role === 'admin') {
    return res.status(403).json({ error: 'Only employee accounts can handle orders.' });
  }
  next();
}

// POST: Customer places an order
router.post('/', (req, res) => {
  try {
    const newOrder = orderService.createOrder(req.body);
    res.status(201).json(newOrder);
  } catch (error) {
    console.error('Order creation failed:', error.message);
    res.status(400).json({ error: error.message });
  }
});

// GET: Cashier fetches orders
router.get('/', verifyToken, (req, res) => {
  try {
    const orders = orderService.listOrders({ status: req.query.status });
    res.json(orders);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// GET: Public order status for the customer tracker (no login, no prices).
// NOTE: this route used to be registered three times \u2014 only the first one
// ever ran. It is now a single route and must stay ABOVE router.get('/:code').
router.get('/track/:code', trackLimit, (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const lookup = orderService.trackOrder || orderService.findOrder || orderService.getOrder;
    if (!lookup) return res.status(500).json({ error: 'Could not load this order' });
    const order = lookup.call(orderService, req.params.code);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const rawType = String(order.type || order.order_type || '').toLowerCase();
    res.json({
      code: order.code || order.id,
      status: String(order.status || '').toLowerCase(),
      type: rawType === 'delivery' ? 'delivery' : 'pickup',
      placedAt: order.placedAt || order.createdAt || order.created_at || '',
      updatedAt: order.updatedAt || order.updated_at || '',
      refund: order.refund || null
    });
  } catch (error) {
    if (error.status === 404 || /not found/i.test(error.message || '')) {
      return res.status(404).json({ error: 'Order not found' });
    }
    console.error('Order tracking lookup failed:', error.message);
    res.status(500).json({ error: 'Could not load this order' });
  }
});

// GET a single order by code (staff only)
router.get('/:code', verifyToken, (req, res) => {
  try {
    const order = orderService.getOrder(req.params.code);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST a payment for an order
router.post('/:code/pay', verifyToken, employeeOnly, (req, res) => {
  try {
    const staffId = req.staff.id;
    const paidOrder = orderService.payOrder(req.params.code, { ...req.body, staffId });
    res.json(paidOrder);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// POST: Give the money back on a paid order (record only, never erases the sale)
router.post('/:code/refund', verifyToken, employeeOnly, (req, res) => {
  try {
    const staffId = req.staff.id;
    const refunded = orderService.refundOrder(req.params.code, { reason: req.body && req.body.reason, staffId });
    res.json(refunded);
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

// POST: Update order status (Accept, Reject, Void)
router.post('/:code/status', verifyToken, employeeOnly, (req, res) => {
  try {
    const { status, reason } = req.body;
    const staffId = req.staff.id;
    const updatedOrder = orderService.setStatus(req.params.code, status, { reason, staffId });
    res.json(updatedOrder);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// POST: Close a paid order (accepted -> done). No money changes hands here.
router.post('/:code/complete', verifyToken, employeeOnly, (req, res) => {
  try {
    const completed = orderService.completeOrder(req.params.code, { staffId: req.staff.id });
    res.json(completed);
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

module.exports = router;