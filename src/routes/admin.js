const express = require('express');
const router = express.Router();
const { db } = require('../db/db');
const menuCache = require('../cache/menu');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const uploadDir = path.join(__dirname, '..', '..', 'public', 'image', 'uploads');

// Create the folder if it doesn't exist
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const MAX_PRICE = 10000; // 10,000 PHP limit
// Safe centavos conversion (avoids 19.99 * 100 = 1998.999999)
const toCentavos = (amount) => Math.round(Number(amount) * 100);

// ---------- Employee rules ----------
const NAME_RULE = /^\p{L}[\p{L}\p{M} .'-]{1,59}$/u;
const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clean = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ---------- Employee code allocation ----------
// The next code comes from a high-water mark kept in settings, not from MAX(staff),
// so deleting an employee never makes their number available again. The seed value
// folds in the highest code already in use, so existing data keeps working.
const CODE_SEQ_KEY = 'employee_code_seq';

function takeEmployeeCode() {
  const row = db.prepare(`
    INSERT INTO settings (key, value)
    SELECT ?, MAX(
             COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = ?), 0),
             COALESCE((SELECT MAX(CAST(substr(employee_code, 5) AS INTEGER))
                       FROM staff WHERE employee_code LIKE 'EMP-%'), 0)
           ) + 1
    WHERE 1
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
    RETURNING value
  `).get(CODE_SEQ_KEY, CODE_SEQ_KEY);
  return `EMP-${String(Number(row.value)).padStart(3, '0')}`;
}

// Reserve a code and do the write in one transaction: if the insert fails, the
// reservation rolls back with it; if two requests overlap, the unique index on
// employee_code is the only arbiter and nothing is handed out twice.
function withNewEmployeeCode(write) {
  return db.transaction(() => {
    const code = takeEmployeeCode();
    return { code, result: write(code) };
  })();
}

const newPin = () => String(crypto.randomInt(100000, 1000000));
const newPassword = () => crypto.randomBytes(5).toString('hex'); // 10 characters

function countActiveAdmins() {
  return db.prepare("SELECT COUNT(*) AS n FROM staff WHERE role = 'admin' AND active = 1").get().n;
}

function employeeRow(id) {
  return db.prepare(`
    SELECT id, name, role, email, employee_code,
           CASE WHEN active = 1 THEN 'active' ELSE 'inactive' END AS status
    FROM staff WHERE id = ?
  `).get(id);
}

// Configure Multer for image uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    // Saves to public/image/uploads
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    // 1. Get the item name sent from the frontend
    const itemName = req.body.itemName || 'item';
    
    // 2. Slugify the name (e.g., "Iced Latte" -> "iced-latte")
    const baseSlug = itemName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    
    // 3. Keep the original extension (.jpg, .png)
    const ext = path.extname(file.originalname).toLowerCase();
    
    // Result: iced-latte.jpg
    cb(null, `${baseSlug}${ext}`);
  }
});
const fileFilter = (req, file, cb) => {
  if (file.mimetype === 'image/jpeg' || file.mimetype === 'image/png') {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPG and PNG are allowed.'), false);
  }
};

const upload = multer({ 
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // Optional: Limit to 5MB
  fileFilter: fileFilter
});

// Local date key (YYYY-MM-DD) on the shop's clock.
// toISOString() gives a UTC date, which is still yesterday for the first 8 hours
// of a Manila day, so "today" read yesterday's money.
function localDay(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// GET: Dashboard Stats
router.get('/stats', (req, res) => {
  try {
    // Sales are net of money given back, so the dashboard matches the till.
    const grossToday = db.prepare(`
      SELECT COALESCE(SUM(amount_centavos), 0) as total 
      FROM payments WHERE date(paid_at, 'localtime') = date('now', 'localtime')
    `).get().total;

    const refundedToday = db.prepare(`
      SELECT COALESCE(SUM(amount_centavos), 0) as total, COUNT(*) as count
      FROM refunds WHERE date(created_at, 'localtime') = date('now', 'localtime')
    `).get();

    const todaySales = grossToday - refundedToday.total;

    const todayOrders = db.prepare(`
      SELECT COUNT(*) as count FROM orders WHERE date(created_at, 'localtime') = date('now', 'localtime')
    `).get().count;

    const openOrders = db.prepare(`
      SELECT COUNT(*) as count FROM orders WHERE status IN ('new', 'accepted', 'ready')
    `).get().count;

    const weekData = [];
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = localDay(-i);
      const dayName = days[d.getDay()];
      
      const dailyGross = db.prepare(`
        SELECT COALESCE(SUM(amount_centavos), 0) as total 
        FROM payments WHERE date(paid_at, 'localtime') = ?
      `).get(dateStr).total;
      const dailyRefunds = db.prepare(`
        SELECT COALESCE(SUM(amount_centavos), 0) as total 
        FROM refunds WHERE date(created_at, 'localtime') = ?
      `).get(dateStr).total;
      
      weekData.push([dayName, (dailyGross - dailyRefunds) / 100]);
    }

    const topItemsRaw = db.prepare(`
      SELECT name, SUM(quantity) as count 
      FROM order_items GROUP BY name ORDER BY count DESC LIMIT 5
    `).all();
    const topItems = topItemsRaw.map(item => [item.name, item.count]);

    const recentOrdersRaw = db.prepare(`
      SELECT o.code as id, o.receiver_name as name, o.order_type as type,
             CASE WHEN r.id IS NOT NULL THEN 'refunded' ELSE o.status END as status,
             o.created_at
      FROM orders o LEFT JOIN refunds r ON r.order_id = o.id
      WHERE o.id IN (SELECT id FROM orders ORDER BY created_at DESC LIMIT 5)
         OR (r.id IS NOT NULL AND date(r.created_at, 'localtime') = date('now', 'localtime'))
      ORDER BY o.created_at DESC LIMIT 20
    `).all();
    
    const recentOrders = recentOrdersRaw.map(o => {
      const orderTotal = db.prepare(`
        SELECT COALESCE(SUM(unit_price_centavos * quantity), 0) as total FROM order_items WHERE order_id = (SELECT id FROM orders WHERE code = ?)
      `).get(o.id).total;
      
      return {
        id: o.id,
        name: o.name,
        type: o.type,
        total: orderTotal / 100,
        status: o.status,
        time: new Date(o.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })
      };
    });

    res.json({
      week: weekData,
      salesToday: todaySales / 100,
      ordersToday: todayOrders,
      openOrders,
      top: topItems,
      orders: recentOrders,
      refundedToday: refundedToday.total / 100,
      refundCount: refundedToday.count
    });
  } catch (error) {
    console.error("Stats error:", error);
    res.status(500).json({ error: error.message });
  }
});

// GET: All Menu Items (with variants)
router.get('/menu', (req, res) => {
  try {
    // Add WHERE deleted_at IS NULL to hide soft-deleted items
    const items = db.prepare('SELECT id, slug, name, category, group_name, active FROM menu_items WHERE deleted_at IS NULL').all();
    const variants = db.prepare('SELECT * FROM menu_variants ORDER BY sort_order').all();

    const variantsByItem = variants.reduce((acc, v) => {
      if (!acc[v.item_id]) acc[v.item_id] = [];
      acc[v.item_id].push({
        id: v.id,
        code: v.code,
        label: v.label,
        price: v.price_centavos / 100,
        price_centavos: v.price_centavos
      });
      return acc;
    }, {});

    const formattedMenu = items.map(m => {
      const itemVariants = variantsByItem[m.id] || [];
      
      // Only consider variants with a valid price to find the base price
      const validVariants = itemVariants.filter(v => v.price_centavos !== null && v.price_centavos > 0);
      
      const baseVariant = validVariants.length > 0 
        ? validVariants.reduce((min, v) => v.price < min.price ? v : min, validVariants[0])
        : null;

      return {
        slug: m.slug,
        name: m.name,
        category: m.category,
        group_name: m.group_name,
        price: baseVariant ? baseVariant.price : 0,
        active: m.active === 1,
        variants: itemVariants
      };
    });

    res.json(formattedMenu);
  } catch (error) {
    console.error("Menu fetch error:", error);
    res.status(500).json({ error: error.message });
  }
});

// GET: All Employees
router.get('/employees', (req, res) => {
  try {
    const employees = db.prepare(`
      SELECT id, name, role, email, employee_code,
             CASE WHEN active = 1 THEN 'active' ELSE 'inactive' END AS status
      FROM staff
      ORDER BY (role = 'admin') DESC, active DESC, name COLLATE NOCASE ASC
    `).all();
    res.json(employees);
  } catch (error) {
    console.error('Employees fetch error:', error);
    res.status(500).json({ error: 'Could not load employees.' });
  }
});

// POST: Register an employee and hand back their first login, once
router.post('/employees', (req, res) => {
  try {
    const name = clean(req.body.name, 60);
    const role = req.body.role;

    if (!NAME_RULE.test(name)) {
      return res.status(400).json({ error: "Enter the employee's full name." });
    }
    if (role !== 'cashier' && role !== 'admin') {
      return res.status(400).json({ error: 'Choose a role: cashier or admin.' });
    }

    const insertStaff = db.prepare(`
      INSERT INTO staff (name, role, email, employee_code, pin_hash, password_hash)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const credentials = {};

    if (role === 'admin') {
      const email = clean(req.body.email, 120).toLowerCase();
      if (!EMAIL_RULE.test(email)) {
        return res.status(400).json({ error: 'Admins need a valid email address to log in.' });
      }
      if (db.prepare('SELECT 1 FROM staff WHERE email = ?').get(email)) {
        return res.status(409).json({ error: 'That email is already used by another employee.' });
      }
      const password = newPassword();
      const passwordHash = bcrypt.hashSync(password, 10);
      const info = insertStaff.run(name, role, email, null, null, passwordHash);

      credentials.login = email;
      credentials.password = password;
      return res.status(201).json({ employee: employeeRow(info.lastInsertRowid), credentials });
    }

    const pin = newPin();
    const pinHash = bcrypt.hashSync(pin, 10);
    const { code, result: info } = withNewEmployeeCode((employeeCode) =>
      insertStaff.run(name, role, null, employeeCode, pinHash, null)
    );

    credentials.login = code;
    credentials.employeeCode = code;
    credentials.pin = pin;
    res.status(201).json({ employee: employeeRow(info.lastInsertRowid), credentials });

  } catch (error) {
    console.error('Employee create error:', error);
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'That email or employee code is already taken.' });
    }
    res.status(500).json({ error: 'Could not register the employee.' });
  }
});

// PATCH: Rename, change role, activate or deactivate an employee
router.patch('/employees/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid employee.' });

    const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (!target) return res.status(404).json({ error: 'Employee not found.' });

    const sets = [];
    const values = [];
    const credentials = {};

    if (req.body.name !== undefined) {
      const name = clean(req.body.name, 60);
      if (!NAME_RULE.test(name)) {
        return res.status(400).json({ error: "Enter the employee's full name." });
      }
      sets.push('name = ?');
      values.push(name);
    }

    if (req.body.role !== undefined && req.body.role !== target.role) {
      const nextRole = req.body.role;
      if (nextRole !== 'cashier' && nextRole !== 'admin') {
        return res.status(400).json({ error: 'Choose a role: cashier or admin.' });
      }
      if (target.id === req.staff.id) {
        return res.status(400).json({ error: 'You cannot change your own role.' });
      }
      if (target.role === 'admin' && target.active === 1 && countActiveAdmins() <= 1) {
        return res.status(400).json({ error: 'At least one active admin must remain.' });
      }

      sets.push('role = ?');
      values.push(nextRole);

      if (nextRole === 'admin') {
        // Promoting: an admin logs in with email + password, so we need an email now.
        const email = clean(req.body.email ?? target.email ?? '', 120).toLowerCase();
        if (!EMAIL_RULE.test(email)) {
          return res.status(400).json({ error: 'Promoting to admin needs a valid email. Send it with this change.' });
        }
        if (db.prepare('SELECT 1 FROM staff WHERE email = ? AND id <> ?').get(email, id)) {
          return res.status(409).json({ error: 'That email is already used by another employee.' });
        }
        const password = newPassword();
        sets.push('email = ?');
        values.push(email);
        sets.push('password_hash = ?');
        values.push(bcrypt.hashSync(password, 10));
        credentials.login = email;
        credentials.password = password;
      } else {
        // Demoting: a cashier logs in with employee code + PIN.
        if (!target.employee_code) {
          const code = takeEmployeeCode();
          sets.push('employee_code = ?');
          values.push(code);
          credentials.login = code;
          credentials.employeeCode = code;
        } else {
          credentials.login = target.employee_code;
          credentials.employeeCode = target.employee_code;
        }
        const pin = newPin();
        sets.push('pin_hash = ?');
        values.push(bcrypt.hashSync(pin, 10));
        credentials.pin = pin;
      }
    }

    if (req.body.active !== undefined) {
      const active = req.body.active ? 1 : 0;
      if (!active && target.id === req.staff.id) {
        return res.status(400).json({ error: 'You cannot deactivate your own account.' });
      }
      if (!active && target.role === 'admin' && target.active === 1 && countActiveAdmins() <= 1) {
        return res.status(400).json({ error: 'At least one active admin must remain.' });
      }
      sets.push('active = ?');
      values.push(active);
    }

    if (sets.length === 0) return res.status(400).json({ error: 'Nothing to change.' });

    values.push(id);
    db.prepare(`UPDATE staff SET ${sets.join(', ')} WHERE id = ?`).run(...values);

    res.json({ employee: employeeRow(id), credentials });
  } catch (error) {
    console.error('Employee update error:', error);
    if (String(error.code || '').startsWith('SQLITE_CONSTRAINT')) {
      return res.status(409).json({ error: 'That email or employee code is already taken.' });
    }
    res.status(500).json({ error: 'Could not update the employee.' });
  }
});

// POST: Issue a new PIN (cashier) or password (admin)
router.post('/employees/:id/credentials', (req, res) => {
  try {
    const id = Number(req.params.id);
    const target = db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
    if (!target) return res.status(404).json({ error: 'Employee not found.' });

    if (target.role === 'admin') {
      if (!target.email) {
        return res.status(400).json({ error: 'Give this admin an email address first.' });
      }
      const password = newPassword();
      db.prepare('UPDATE staff SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), id);
      return res.json({ credentials: { login: target.email, password } });
    }

    let code = target.employee_code;
    if (!code) {
      code = takeEmployeeCode();
      db.prepare('UPDATE staff SET employee_code = ? WHERE id = ?').run(code, id);
    }
    const pin = newPin();
    db.prepare('UPDATE staff SET pin_hash = ? WHERE id = ?').run(bcrypt.hashSync(pin, 10), id);
    res.json({ credentials: { login: code, employeeCode: code, pin } });
  } catch (error) {
    console.error('Credential reset error:', error);
    res.status(500).json({ error: 'Could not reset the login.' });
  }
});

// PATCH: Update a menu item (base price or availability)
router.patch('/menu/:slug', (req, res) => {
  try {
    const { slug } = req.params;
    const { price, active } = req.body;
    
    const item = db.prepare('SELECT id FROM menu_items WHERE slug = ?').get(slug);
    if (!item) return res.status(404).json({ error: 'Menu item not found' });

    // 1. Validate Availability
    if (active !== undefined) {
      db.prepare('UPDATE menu_items SET active = ? WHERE id = ?').run(active ? 1 : 0, item.id);
    }

    // 2. Validate and Update Base Price
    if (price !== undefined) {
      const numPrice = Number(price);
      
      if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > MAX_PRICE) {
        return res.status(400).json({ error: `Price must be between 0.01 and ${MAX_PRICE}.` });
      }

      const priceCentavos = toCentavos(numPrice);
      
      // Update the FIRST (lowest/base) variant for this item
      db.prepare(`
        UPDATE menu_variants 
        SET price_centavos = ? 
        WHERE id = (SELECT id FROM menu_variants WHERE item_id = ? ORDER BY price_centavos ASC LIMIT 1)
      `).run(priceCentavos, item.id);
    }

    menuCache.invalidate();
    res.json({ message: 'Menu item updated successfully' });
  } catch (error) {
    console.error("Admin menu update error:", error);
    res.status(500).json({ error: error.message });
  }
});

// PATCH: Update all variants for a specific item
router.patch('/menu/:slug/variants', (req, res) => {
  try {
    const { slug } = req.params;
    const { variants } = req.body;

    if (!Array.isArray(variants) || variants.length === 0) {
      return res.status(400).json({ error: 'Variants must be a non-empty array.' });
    }

    const item = db.prepare('SELECT id FROM menu_items WHERE slug = ?').get(slug);
    if (!item) return res.status(404).json({ error: 'Menu item not found' });

    // Validation: Check all prices before touching the DB
    let hasAtLeastOnePrice = false;
    
    for (const v of variants) {
      if (v.price === null) continue; // Null is allowed (means unavailable)
      
      const numPrice = Number(v.price);
      if (!Number.isFinite(numPrice) || numPrice <= 0 || numPrice > MAX_PRICE) {
        return res.status(400).json({ error: `All prices must be between 0.01 and ${MAX_PRICE}.` });
      }
      hasAtLeastOnePrice = true;
    }

    // Claude's Rule: Prevent items where ALL sizes are null
    if (!hasAtLeastOnePrice) {
      return res.status(400).json({ error: 'At least one size must have a valid price.' });
    }

    // Execute inside a transaction so it's all-or-nothing
    db.transaction(() => {
      const updateStmt = db.prepare('UPDATE menu_variants SET price_centavos = ? WHERE id = ? AND item_id = ?');
      
      variants.forEach(v => {
        // If it's null, save null. Otherwise, safely convert to centavos.
        const priceCentavos = v.price === null ? null : toCentavos(v.price);
        updateStmt.run(priceCentavos, v.id, item.id);
      });
    })();

    menuCache.invalidate();
    res.json({ message: 'Variants updated successfully' });
  } catch (error) {
    console.error("Variant update error:", error);
    res.status(500).json({ error: error.message });
  }
});

// POST: Create a new menu item
router.post('/menu', (req, res) => {
  try {
    const { name, category, group_name, description, image, variants } = req.body;

    // 1. Shape checks first: everything below assumes these exist.
    if (!Array.isArray(variants) || variants.length === 0) {
      return res.status(400).json({ error: 'Category and at least one size are required.' });
    }
    if (!['coffee', 'soda', 'tea', 'pastries', 'food'].includes(category)) {
      return res.status(400).json({ error: 'Invalid category.' });
    }

    // 2. Text rules.
    // Item name and description: letters and single spaces only.
    const ITEM_NAME_RULE = /^\p{L}[\p{L}\p{M} ]{0,58}\p{L}$/u;
    const ITEM_DESC_RULE = /^\p{L}[\p{L}\p{M} ]{0,198}\p{L}$/u;
    // Group names keep . ' - because existing groups use them: "Milk-Based Frappe".
    const GROUP_RULE = /^\p{L}[\p{L}\p{M} .'-]{1,59}$/u;

    const cleanName  = String(name ?? '').replace(/\s+/g, ' ').trim();
    const cleanDesc  = String(description ?? '').replace(/\s+/g, ' ').trim();
    const cleanGroup = String(group_name ?? '').replace(/\s+/g, ' ').trim();

    if (!ITEM_NAME_RULE.test(cleanName)) {
      return res.status(400).json({ error: 'Item name: letters and spaces only, 2 to 60 characters.' });
    }
    if (!ITEM_DESC_RULE.test(cleanDesc)) {
      return res.status(400).json({ error: 'Description: letters and spaces only, 2 to 200 characters.' });
    }
    if (!GROUP_RULE.test(cleanGroup)) {
      return res.status(400).json({ error: "Group name: letters and spaces, 2 to 60 characters ( . ' - allowed )." });
    }

    // 3. Size labels: letters + digits + the punctuation real sizes need ("16oz", "w/ Rice").
    const SIZE_RULE = /^(?=.*\p{L})[\p{L}\p{N}\p{M} .'\/+-]{1,20}$/u;
    for (const v of variants) {
      const label = String(v?.label ?? '').replace(/\s+/g, ' ').trim();
      if (!SIZE_RULE.test(label)) {
        return res.status(400).json({ error: `"${label || 'Size'}" isn't a valid size. Use letters or numbers, up to 20 characters.` });
      }
      v.label = label;
    }

    // 2. Generate a safe, unique slug
    let baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    let slug = baseSlug;
    let counter = 1;
    
    // Check if slug exists, if so, append a number (e.g., 'iced-latte-1')
    while (db.prepare('SELECT id FROM menu_items WHERE slug = ?').get(slug)) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    // 3. Insert using a Transaction (all-or-nothing)
    const insertItem = db.prepare(`
      INSERT INTO menu_items (slug, name, category, group_name, description, image, active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    
    const insertVariant = db.prepare(`
      INSERT INTO menu_variants (item_id, code, label, price_centavos, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);

    const createNewItem = db.transaction(() => {
      // Insert the main item
      const info = insertItem.run(slug, cleanName, category, cleanGroup, cleanDesc, image || null);
      const itemId = info.lastInsertRowid;

      // Insert all the variants (sizes)
      variants.forEach((v, index) => {
        const safeCode = v.label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const priceCentavos = toCentavos(v.price);
        insertVariant.run(itemId, safeCode, v.label, priceCentavos, index);
      });

      return itemId;
    });

    const newItemId = createNewItem();

    menuCache.invalidate();
    res.status(201).json({ message: 'Menu item created successfully', id: newItemId, slug });
  } catch (error) {
    console.error("Admin menu create error:", error);
    res.status(500).json({ error: error.message });
  }
});

// POST: Upload an image (WITH ERROR CATCHING)
router.post('/upload', (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided.' });
    }
    
    const imagePath = `image/uploads/${req.file.filename}`;
    menuCache.invalidate();
    res.json({ imagePath });
  });
});

// DELETE: Soft delete a menu item
router.delete('/menu/:slug', (req, res) => {
  try {
    const { slug } = req.params;
    const item = db.prepare('SELECT id FROM menu_items WHERE slug = ?').get(slug);
    
    if (!item) return res.status(404).json({ error: 'Menu item not found' });

    // Soft delete: set deleted_at to current timestamp
    db.prepare('UPDATE menu_items SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.id);
    
    menuCache.invalidate();
    res.json({ message: 'Menu item removed successfully' });
  } catch (error) {
    console.error("Admin delete error:", error);
    res.status(500).json({ error: error.message });
  }
});

// GET: refunded orders, 25 at a time, newest first. Hidden rows are left out of
// the list but still count in the "Refunded today" stat: hiding tidies the
// ledger, it never changes the money.
const REFUND_PAGE = 25;

router.get('/refunds', (req, res) => {
  try {
    const before = String(req.query.before || '').trim();
    const rows = db.prepare(`
      SELECT r.id, r.amount_centavos, r.reason, r.created_at,
             o.code, o.receiver_name, o.order_type,
             COALESCE(s.name, 'Staff member') AS staff_name
      FROM refunds r
      JOIN orders o ON o.id = r.order_id
      LEFT JOIN staff s ON s.id = r.staff_id
      WHERE r.hidden_at IS NULL
        AND (:before = '' OR r.created_at < :before)
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT :limit
    `).all({ before, limit: REFUND_PAGE + 1 });

    const hasMore = rows.length > REFUND_PAGE;
    const page = hasMore ? rows.slice(0, REFUND_PAGE) : rows;

    const today = db.prepare(`
      SELECT COALESCE(SUM(amount_centavos), 0) AS total, COUNT(*) AS count
      FROM refunds
      WHERE date(created_at, 'localtime') = date('now', 'localtime')
    `).get();

    res.json({
      refunds: page.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.receiver_name,
        type: r.order_type,
        amount: r.amount_centavos / 100,
        reason: r.reason,
        staff: r.staff_name,
        createdAt: r.created_at,
      })),
      count: today.count,
      total: today.total / 100,
      page: REFUND_PAGE,
      nextBefore: hasMore ? page[page.length - 1].created_at : null,
    });
  } catch (error) {
    console.error('Refund list error:', error);
    res.status(500).json({ error: error.message });
  }
});

// GET: one refund, in full, for the refund record dialog. A refund is never
// edited or deleted, so this is a straight read; the order code is the key.
router.get('/refunds/:code', (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    const row = db.prepare(`
      SELECT o.code, o.receiver_name, o.order_type, r.reason, r.amount_centavos,
             r.created_at AS refunded_at, s.name AS staff_name,
             p.method, p.reference_no, p.paid_at
      FROM refunds r
      JOIN orders o   ON o.id = r.order_id
      JOIN payments p ON p.id = r.payment_id
      LEFT JOIN staff s ON s.id = r.staff_id
      WHERE o.code = ?
    `).get(code);

    if (!row) return res.status(404).json({ error: 'This order has no refund recorded.' });

    const at = new Date(row.refunded_at);
    const paidAt = row.paid_at ? new Date(row.paid_at) : null;
    const date = (d) => d.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
    const time = (d) => d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });

    res.json({
      code: row.code,
      customer: row.receiver_name,
      type: row.order_type === 'delivery' ? 'Delivery' : 'Pick-up',
      reason: row.reason,
      staff: row.staff_name || null,
      amount: row.amount_centavos / 100,
      date: date(at),
      time: time(at),
      method: { cash: 'Cash', gcash: 'GCash', maya: 'Maya' }[row.method] || String(row.method || '').toUpperCase(),
      merchantRef: row.reference_no || '',
      paidDate: paidAt ? date(paidAt) : '',
      paidTime: paidAt ? time(paidAt) : '',
    });
  } catch (error) {
    console.error('Refund read error:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST: take a refund out of the ledger without touching the money.
// The row stays in refunds and keeps counting in the totals.
router.post('/refunds/:id/hide', (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'Invalid refund.' });
    }

    const row = db.prepare('SELECT id, hidden_at FROM refunds WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Refund not found.' });
    if (row.hidden_at) return res.json({ id, hidden: true });

    db.prepare(`
      UPDATE refunds
      SET hidden_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), hidden_by = ?
      WHERE id = ?
    `).run(req.staff ? req.staff.id : null, id);

    res.json({ id, hidden: true });
  } catch (error) {
    console.error('Refund hide error:', error);
    res.status(500).json({ error: 'Could not hide that refund.' });
  }
});

// GET: Who is locked out right now (staff + admin), with time left
router.get('/lockouts', (req, res) => {
  try {
    const now = Date.now();
    const rows = db.prepare(`
      SELECT l.account_key, l.failures, l.locked_until, s.name
      FROM login_lockouts l
      LEFT JOIN staff s
        ON lower(l.account_key) = 'staff:' || lower(s.employee_code)
        OR lower(l.account_key) = 'admin:' || lower(s.email)
    `).all();

    const lockouts = rows
      .map((r) => {
        // locked_until is ISO text; still accept seconds or milliseconds
        const until = typeof r.locked_until === 'number'
          ? (r.locked_until > 1e12 ? r.locked_until : r.locked_until * 1000)
          : new Date(r.locked_until).getTime();
        if (!Number.isFinite(until)) return null;
        const secondsLeft = Math.ceil((until - now) / 1000);
        const [type, ...rest] = String(r.account_key).split(':');
        return {
          key: r.account_key,
          type: type === 'admin' ? 'admin' : 'staff',
          account: type === 'staff' ? rest.join(':').toUpperCase() : rest.join(':'),
          name: r.name || '',
          failures: r.failures,
          secondsLeft: secondsLeft > 0 ? secondsLeft : 0
        };
      })
      .filter((r) => r && r.secondsLeft > 0)
      .sort((a, b) => b.secondsLeft - a.secondsLeft);

    res.json({ lockouts });
  } catch (error) {
    console.error('Lockouts list error:', error);
    res.status(500).json({ error: error.message });
  }
});

// POST: Clear one lockout so they can try again immediately
router.post('/lockouts/unlock', (req, res) => {
  try {
    const key = String(req.body.key || '').trim();

    if (!/^(staff|admin):.{1,120}$/.test(key)) {
      return res.status(400).json({ error: 'Send { key: "staff:<code>" } or { key: "admin:<email>" }.' });
    }

    const info = db.prepare('DELETE FROM login_lockouts WHERE account_key = ?').run(key);
    if (info.changes === 0) return res.status(404).json({ error: 'That account is not locked.' });

    console.log(`[lockout] ${req.staff?.name || 'admin'} unlocked ${key}`);
    res.json({ message: 'Lockout cleared.' });
  } catch (error) {
    console.error('Lockout unlock error:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;