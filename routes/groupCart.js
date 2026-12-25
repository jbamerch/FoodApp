const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const groupCreateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many group orders created. Please wait a few minutes.' },
});

// =================== SAVED FAVORITE DISHES ===================

router.get('/favorites', async (req, res, next) => {
  try {
    if (!req.user || !req.user.id) {
      return res.json({ item_ids: [], logged_in: false });
    }
    const [rows] = await db.query(
      'SELECT item_id FROM customer_favorites WHERE user_id = ? ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({ item_ids: rows.map((r) => Number(r.item_id)), logged_in: true });
  } catch (err) {
    next(err);
  }
});

router.post('/favorites/:itemId/toggle', requireAuth, async (req, res, next) => {
  try {
    const itemId = Number(req.params.itemId);
    if (!itemId) return res.status(400).json({ error: 'Invalid item_id' });
    if (!req.user.id) return res.status(400).json({ error: 'Favorites require a customer account' });

    const [[existing]] = await db.query(
      'SELECT id FROM customer_favorites WHERE user_id = ? AND item_id = ? LIMIT 1',
      [req.user.id, itemId]
    );
    let favorited = false;
    if (existing) {
      await db.query('DELETE FROM customer_favorites WHERE id = ?', [existing.id]);
      favorited = false;
    } else {
      await db.query('INSERT IGNORE INTO customer_favorites (user_id, item_id) VALUES (?, ?)', [req.user.id, itemId]);
      favorited = true;
    }

    const [rows] = await db.query('SELECT item_id FROM customer_favorites WHERE user_id = ?', [req.user.id]);
    res.json({ ok: true, favorited, item_ids: rows.map((r) => Number(r.item_id)) });
  } catch (err) {
    next(err);
  }
});

// =================== GROUP ORDERING LINK ===================

function genGroupCode() {
  return 'GRP-' + crypto.randomBytes(6).toString('hex').toUpperCase();
}

function parseJsonSafe(val, fallback = []) {
  if (Array.isArray(val)) return val;
  if (!val) return fallback;
  try { return JSON.parse(val); } catch { return fallback; }
}

function formatGroupItem(r, branchId) {
  const varIds = parseJsonSafe(r.variation_ids_json, []);
  const varDetails = parseJsonSafe(r.variation_details_json, []);
  const extIds = parseJsonSafe(r.extra_ids_json, []);
  const extDetails = parseJsonSafe(r.extra_details_json, []);
  return {
    id: r.id,
    participant_name: r.participant_name || 'Guest',
    branch_id: String(branchId || ''),
    item_id: Number(r.item_id),
    name: r.item_name,
    base_price: Number(r.base_price || 0),
    qty: Math.max(1, Number(r.quantity || 1)),
    variation_id: varIds[0] || null,
    variation_ids: varIds,
    variation_details: varDetails,
    variation: varDetails.length ? varDetails.map((v) => v.name).join(', ') : null,
    extra_ids: extIds,
    extra_details: extDetails,
    extras: extDetails.map((e) => e.name),
    notes: r.notes || '',
    lineTotal: Number(r.line_total || 0),
  };
}

router.post('/group-cart', groupCreateLimiter, async (req, res, next) => {
  try {
    const hostName = String(req.body.host_name || (req.user && req.user.name) || 'Host').trim().slice(0, 100);
    const branchId = req.body.branch_id ? Number(req.body.branch_id) : null;
    const code = genGroupCode();

    const [ins] = await db.query(
      'INSERT INTO group_carts (code, branch_id, host_name, status) VALUES (?, ?, ?, ?)',
      [code, branchId, hostName, 'open']
    );

    // Optionally seed with host's existing personal bag items
    const seedItems = Array.isArray(req.body.items) ? req.body.items : [];
    for (const it of seedItems.slice(0, 50)) {
      const qty = Math.max(1, Number(it.qty || 1));
      await db.query(
        `INSERT INTO group_cart_items
          (group_cart_id, participant_name, item_id, item_name, base_price, quantity,
           variation_ids_json, variation_details_json, extra_ids_json, extra_details_json, notes, line_total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ins.insertId,
          hostName,
          Number(it.item_id),
          String(it.name || 'Item').slice(0, 160),
          Number(it.base_price || 0),
          qty,
          JSON.stringify(Array.isArray(it.variation_ids) ? it.variation_ids : (it.variation_id ? [it.variation_id] : [])),
          JSON.stringify(Array.isArray(it.variation_details) ? it.variation_details : []),
          JSON.stringify(Array.isArray(it.extra_ids) ? it.extra_ids : []),
          JSON.stringify(Array.isArray(it.extra_details) ? it.extra_details : []),
          String(it.notes || '').slice(0, 300),
          Number(it.lineTotal || 0),
        ]
      );
    }

    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const shareUrl = `${baseUrl}/menu?group=${encodeURIComponent(code)}`;
    res.status(201).json({ code, share_url: shareUrl, host_name: hostName, branch_id: branchId });
  } catch (err) {
    next(err);
  }
});

router.get('/group-cart/:code', async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    const [[cart]] = await db.query('SELECT * FROM group_carts WHERE code = ? LIMIT 1', [code]);
    if (!cart) return res.status(404).json({ error: 'Group order not found' });

    const [rows] = await db.query(
      'SELECT * FROM group_cart_items WHERE group_cart_id = ? ORDER BY id ASC',
      [cart.id]
    );
    const items = rows.map((r) => formatGroupItem(r, cart.branch_id));
    const subtotal = Number(items.reduce((s, x) => s + Number(x.lineTotal || 0), 0).toFixed(2));
    const totalQty = items.reduce((s, x) => s + Number(x.qty || 0), 0);

    res.json({ cart, items, subtotal, total_qty: totalQty });
  } catch (err) {
    next(err);
  }
});

router.post('/group-cart/:code/items', async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    const [[cart]] = await db.query("SELECT * FROM group_carts WHERE code = ? AND status = 'open' LIMIT 1", [code]);
    if (!cart) return res.status(404).json({ error: 'Group order not found or already closed' });

    const [[countRow]] = await db.query('SELECT COUNT(*) AS cnt FROM group_cart_items WHERE group_cart_id = ?', [cart.id]);
    if (Number(countRow?.cnt || 0) >= 50) {
      return res.status(400).json({ error: 'This group order has reached the 50-item limit.' });
    }

    const participantName = String(req.body.participant_name || 'Guest').trim().slice(0, 80) || 'Guest';
    const it = req.body.item || req.body;
    const itemId = Number(it.item_id);
    if (!itemId) return res.status(400).json({ error: 'item_id is required' });

    const qty = Math.max(1, Number(it.qty || 1));
    await db.query(
      `INSERT INTO group_cart_items
        (group_cart_id, participant_name, item_id, item_name, base_price, quantity,
         variation_ids_json, variation_details_json, extra_ids_json, extra_details_json, notes, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cart.id,
        participantName,
        itemId,
        String(it.name || 'Item').slice(0, 160),
        Number(it.base_price || 0),
        qty,
        JSON.stringify(Array.isArray(it.variation_ids) ? it.variation_ids : (it.variation_id ? [it.variation_id] : [])),
        JSON.stringify(Array.isArray(it.variation_details) ? it.variation_details : []),
        JSON.stringify(Array.isArray(it.extra_ids) ? it.extra_ids : []),
        JSON.stringify(Array.isArray(it.extra_details) ? it.extra_details : []),
        String(it.notes || '').slice(0, 300),
        Number(it.lineTotal || 0),
      ]
    );
    await db.query('UPDATE group_carts SET updated_at = NOW() WHERE id = ?', [cart.id]);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/group-cart/:code/items/:itemId', async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    const [[cart]] = await db.query("SELECT * FROM group_carts WHERE code = ? AND status = 'open' LIMIT 1", [code]);
    if (!cart) return res.status(404).json({ error: 'Group order not found' });

    await db.query('DELETE FROM group_cart_items WHERE id = ? AND group_cart_id = ?', [Number(req.params.itemId), cart.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
