const express = require('express');
const router = express.Router();
const { db } = require('../db/db');

const menuCache = require('../cache/menu');

function loadMenu() {
  // 1. Get all active menu items
  const items = db.prepare('SELECT * FROM menu_items WHERE deleted_at IS NULL').all();

  // 2. Get all variants (sizes/prices)
  const variants = db.prepare('SELECT * FROM menu_variants').all();

  // 3. Group variants by their item_id
  const variantsByItem = variants.reduce((acc, v) => {
    if (!acc[v.item_id]) acc[v.item_id] = [];
    acc[v.item_id].push({
      code: v.code,        // 'medium'
      label: v.label,      // 'Medium'
      price: v.price_centavos / 100
    });
    return acc;
  }, {});

  // 4. Combine items and their variants
  return items.map(item => ({
    id: item.id,
    name: item.name,
    category: item.category,
    group_name: item.group_name,
    image: item.image,
    description: item.description || 'Freshly prepared for you.',
    active: item.active === 1,
    variants: variantsByItem[item.id] || []
  }));
}

router.get('/', (req, res) => {
  try {
    const hit = menuCache.get();
    const body = hit ? hit.body : JSON.stringify(loadMenu());
    const etag = hit ? hit.etag : menuCache.set(body).etag;

    res.set('Cache-Control', 'public, max-age=0, must-revalidate');
    res.set('ETag', etag);

    // The browser sending it back means nothing changed: no body, no bytes.
    if (req.headers['if-none-match'] === etag) return res.status(304).end();

    res.type('application/json').send(body);
  } catch (error) {
    console.error("Menu fetch failed:", error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;