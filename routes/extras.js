const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { slugify } = require('../utils/slug');
const paypalService = require('../services/paypalService');
const notificationService = require('../services/notificationService');
const sse = require('../services/sseService');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_replace_in_production';

// =================== PUBLIC / CUSTOMER APIs ===================

// Active Offers
router.get('/offers', async (_req, res, next) => {
  try {
    const [offers] = await db.query(
      `SELECT * FROM offers WHERE is_active = 1 AND (ends_at IS NULL OR ends_at >= NOW()) ORDER BY id DESC LIMIT 20`
    );
    res.json({ offers });
  } catch (err) {
    next(err);
  }
});

// Active Homepage Sliders
router.get('/sliders', async (_req, res, next) => {
  try {
    const [sliders] = await db.query('SELECT * FROM sliders WHERE is_active = 1 ORDER BY sort_order ASC, id DESC');
    res.json({ sliders });
  } catch (err) {
    next(err);
  }
});

// Pickup Time Slots for a branch (today & tomorrow)
router.get('/time-slots', async (req, res, next) => {
  try {
    const branchId = Number(req.query.branch_id || 0);
    if (!branchId) return res.json({ slots: [] });
    const [rows] = await db.query(
      'SELECT * FROM time_slots WHERE branch_id = ? AND is_active = 1 ORDER BY day_of_week ASC, opening_time ASC',
      [branchId]
    );
    res.json({ slots: rows });
  } catch (err) {
    next(err);
  }
});

// Newsletter Subscriber Signup
router.post('/subscribers', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Valid email required' });
    await db.query('INSERT IGNORE INTO subscribers (email) VALUES (?)', [email]);
    res.status(201).json({ ok: true, email });
  } catch (err) {
    next(err);
  }
});

// Forgot Password & Reset Password
router.post('/auth/forgot-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email required' });
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await db.query('INSERT INTO password_resets (email, code, expires_at) VALUES (?, ?, ?)', [email, code, expiresAt]);
    await notificationService.sendEmail(email, 'Password Reset Code', `Your reset code is: ${code} (expires in 15 min).`);
    res.json({ ok: true, message: 'If that email exists, a reset code has been sent.' });
  } catch (err) {
    next(err);
  }
});

router.post('/auth/reset-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const password = String(req.body.password || '');
    if (!email || !code || password.length < 8) {
      return res.status(400).json({ error: 'Email, code, and password (8+ chars) required' });
    }
    const [[row]] = await db.query(
      `SELECT * FROM password_resets WHERE email = ? AND code = ? AND used = 0 AND expires_at >= NOW() ORDER BY id DESC LIMIT 1`,
      [email, code]
    );
    if (!row) return res.status(400).json({ error: 'Invalid or expired reset code' });
    const hash = await bcrypt.hash(password, 12);
    await db.query('UPDATE users SET password_hash = ? WHERE email = ?', [hash, email]);
    await db.query('UPDATE password_resets SET used = 1 WHERE id = ?', [row.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Kiosk Login
router.post('/auth/kiosk-login', async (req, res, next) => {
  try {
    const machineCode = String(req.body.machine_code || '').trim();
    const passcode = String(req.body.passcode || '');
    const [[kiosk]] = await db.query('SELECT * FROM kiosk_machines WHERE machine_code = ? AND is_active = 1 LIMIT 1', [machineCode]);
    if (!kiosk || !(await bcrypt.compare(passcode, kiosk.passcode_hash))) {
      return res.status(401).json({ error: 'Invalid kiosk credentials' });
    }
    const token = jwt.sign({ kioskId: kiosk.id, branchId: kiosk.branch_id, type: 'kiosk' }, JWT_SECRET, { expiresIn: '24h' });
    res.json({ kiosk: { id: kiosk.id, name: kiosk.name, branch_id: kiosk.branch_id }, token });
  } catch (err) {
    next(err);
  }
});

// PayPal Return URL Capture
router.get('/payments/paypal/capture', async (req, res) => {
  const paypalToken = req.query.token;
  const orderNumber = String(req.query.order || '');
  if (!paypalToken || !orderNumber) return res.redirect('/menu');
  try {
    const capture = await paypalService.capturePayPalOrder(paypalToken);
    if (capture.status === 'COMPLETED') {
      const [[order]] = await db.query('SELECT * FROM orders WHERE order_number = ? LIMIT 1', [orderNumber]);
      if (order) {
        await db.query("UPDATE orders SET payment_status = 'paid' WHERE id = ?", [order.id]);
        await db.query(
          "INSERT INTO transactions (order_id, payment_method, provider_ref, amount, currency, status, raw_payload) VALUES (?, 'paypal', ?, ?, 'CAD', 'succeeded', ?)",
          [order.id, paypalToken, order.total, JSON.stringify(capture)]
        );
        sse.broadcast('order.updated', { id: order.id, order_number: order.order_number, branch_id: order.branch_id, status: order.status, payment_status: 'paid' });
      }
      return res.redirect(`/order/${orderNumber}?paid=1`);
    }
    return res.redirect(`/order/${orderNumber}?payment_failed=1`);
  } catch (err) {
    console.error('[PayPal Capture Error]', err.message);
    return res.redirect(`/order/${orderNumber}?payment_failed=1`);
  }
});

// Customer Wallet Balance & Ledger
router.get('/wallet', requireAuth, async (req, res, next) => {
  try {
    const [[u]] = await db.query('SELECT balance FROM users WHERE id = ?', [req.user.id]);
    const [transactions] = await db.query(
      'SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
      [req.user.id]
    );
    res.json({ balance: Number(u?.balance || 0), transactions });
  } catch (err) {
    next(err);
  }
});

// Customer <-> Branch Messages
router.get('/messages', requireAuth, async (req, res, next) => {
  try {
    const [threads] = await db.query(
      `SELECT m.*, b.name AS branch_name
       FROM messages m JOIN branches b ON b.id = m.branch_id
       WHERE m.user_id = ? ORDER BY m.updated_at DESC`,
      [req.user.id]
    );
    const ids = threads.map((t) => t.id);
    let histories = [];
    if (ids.length) {
      [histories] = await db.query(
        `SELECT h.*, u.name AS sender_name FROM message_histories h JOIN users u ON u.id = h.sender_id
         WHERE h.message_id IN (?) ORDER BY h.created_at ASC`,
        [ids]
      );
    }
    const byMsg = {};
    for (const h of histories) (byMsg[h.message_id] = byMsg[h.message_id] || []).push(h);
    res.json({ messages: threads.map((t) => ({ ...t, histories: byMsg[t.id] || [] })) });
  } catch (err) {
    next(err);
  }
});

router.post('/messages', requireAuth, async (req, res, next) => {
  try {
    const branchId = Number(req.body.branch_id);
    const body = String(req.body.body || '').trim();
    const subject = String(req.body.subject || 'Pickup Inquiry').trim();
    if (!branchId || !body) return res.status(400).json({ error: 'Branch and message body required' });

    const [r] = await db.query('INSERT INTO messages (branch_id, user_id, subject) VALUES (?, ?, ?)', [branchId, req.user.id, subject]);
    await db.query('INSERT INTO message_histories (message_id, sender_id, body) VALUES (?, ?, ?)', [r.insertId, req.user.id, body]);
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    next(err);
  }
});

// =================== ADMIN EXTRAS APIs (Default-Deny) ===================

router.get('/admin/offers', requireAuth, requirePermission('offers.manage'), async (_req, res, next) => {
  try {
    const [offers] = await db.query('SELECT * FROM offers ORDER BY id DESC');
    res.json({ offers });
  } catch (err) { next(err); }
});

router.post('/admin/offers', requireAuth, requirePermission('offers.manage'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Offer name required' });
    const slug = slugify(`${name}-${Date.now().toString(36).slice(-4)}`);
    const [r] = await db.query(
      'INSERT INTO offers (branch_id, name, slug, discount_percent, ends_at, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      [req.body.branch_id ? Number(req.body.branch_id) : null, name, slug, Number(req.body.discount_percent || 0), req.body.ends_at || null]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) { next(err); }
});

router.delete('/admin/offers/:id', requireAuth, requirePermission('offers.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM offers WHERE id = ?', [Number(req.params.id)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Sliders CRUD
router.get('/admin/sliders', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try { const [sliders] = await db.query('SELECT * FROM sliders ORDER BY sort_order ASC, id DESC'); res.json({ sliders }); } catch (err) { next(err); }
});

router.post('/admin/sliders', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Title required' });
    const [r] = await db.query(
      'INSERT INTO sliders (title, subtitle, image_url, link_url, sort_order, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      [title, req.body.subtitle || null, req.body.image_url || null, req.body.link_url || '/menu', Number(req.body.sort_order || 0)]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) { next(err); }
});

router.delete('/admin/sliders/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM sliders WHERE id = ?', [Number(req.params.id)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Time Slots CRUD
router.get('/admin/time-slots', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [slots] = await db.query(
      'SELECT ts.*, b.name AS branch_name FROM time_slots ts JOIN branches b ON b.id = ts.branch_id ORDER BY ts.branch_id, ts.day_of_week, ts.opening_time'
    );
    res.json({ slots });
  } catch (err) { next(err); }
});

router.post('/admin/time-slots', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const [r] = await db.query(
      'INSERT INTO time_slots (branch_id, day_of_week, opening_time, closing_time, is_active) VALUES (?, ?, ?, ?, 1)',
      [Number(req.body.branch_id), Number(req.body.day_of_week), req.body.opening_time, req.body.closing_time]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) { next(err); }
});

router.delete('/admin/time-slots/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM time_slots WHERE id = ?', [Number(req.params.id)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Subscribers
router.get('/admin/subscribers', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try { const [subscribers] = await db.query('SELECT * FROM subscribers ORDER BY id DESC'); res.json({ subscribers }); } catch (err) { next(err); }
});

router.get('/admin/subscribers/export', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [rows] = await db.query('SELECT email, created_at FROM subscribers ORDER BY id DESC');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="subscribers.csv"');
    res.send(['Email,Subscribed At', ...rows.map((r) => `${r.email},${new Date(r.created_at).toISOString()}`)].join('\n'));
  } catch (err) { next(err); }
});

router.post('/admin/subscribers/broadcast', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const subject = String(req.body.subject || '').trim();
    const body = String(req.body.body || '').trim();
    if (!subject || !body) return res.status(400).json({ error: 'Subject and message required' });
    const [rows] = await db.query('SELECT email FROM subscribers');
    for (const r of rows) await notificationService.sendEmail(r.email, subject, body);
    res.json({ ok: true, count: rows.length });
  } catch (err) { next(err); }
});

router.delete('/admin/subscribers/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM subscribers WHERE id = ?', [Number(req.params.id)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Item Addons (link another menu item as an addon)
router.get('/admin/items/:id/addons', requireAuth, requirePermission('menu.manage'), async (req, res, next) => {
  try {
    const [addons] = await db.query(
      `SELECT ia.id, ia.addon_item_id, i.price, COALESCE(it.name, i.slug) AS name
       FROM item_addons ia
       JOIN items i ON i.id = ia.addon_item_id
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       WHERE ia.item_id = ?`,
      [Number(req.params.id)]
    );
    res.json({ addons });
  } catch (err) { next(err); }
});

router.post('/admin/items/:id/addons', requireAuth, requirePermission('menu.manage'), async (req, res, next) => {
  try {
    await db.query('INSERT IGNORE INTO item_addons (item_id, addon_item_id) VALUES (?, ?)', [Number(req.params.id), Number(req.body.addon_item_id)]);
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/admin/items/:id/addons/:addonId', requireAuth, requirePermission('menu.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM item_addons WHERE item_id = ? AND addon_item_id = ?', [Number(req.params.id), Number(req.params.addonId)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Messages (Admin reply)
router.get('/admin/messages', requireAuth, requirePermission('orders.view'), async (_req, res, next) => {
  try {
    const [threads] = await db.query(
      `SELECT m.*, b.name AS branch_name, u.name AS customer_name, u.email AS customer_email
       FROM messages m JOIN branches b ON b.id = m.branch_id JOIN users u ON u.id = m.user_id
       ORDER BY m.updated_at DESC LIMIT 50`
    );
    res.json({ messages: threads });
  } catch (err) { next(err); }
});

router.post('/admin/messages/:id/reply', requireAuth, requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const body = String(req.body.body || '').trim();
    if (!body) return res.status(400).json({ error: 'Reply required' });
    await db.query('INSERT INTO message_histories (message_id, sender_id, body) VALUES (?, ?, ?)', [Number(req.params.id), req.user.id, body]);
    await db.query('UPDATE messages SET updated_at = NOW() WHERE id = ?', [Number(req.params.id)]);
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

// Kiosk Machines CRUD
router.get('/admin/kiosks', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [kiosks] = await db.query(
      'SELECT k.id, k.branch_id, k.name, k.machine_code, k.is_active, b.name AS branch_name FROM kiosk_machines k JOIN branches b ON b.id = k.branch_id ORDER BY k.id DESC'
    );
    res.json({ kiosks });
  } catch (err) { next(err); }
});

router.post('/admin/kiosks', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const machineCode = String(req.body.machine_code || '').trim().toUpperCase();
    const passcode = String(req.body.passcode || '');
    if (!name || !machineCode || passcode.length < 4) return res.status(400).json({ error: 'Name, code, and passcode (4+ chars) required' });
    const hash = await bcrypt.hash(passcode, 10);
    const [r] = await db.query(
      'INSERT INTO kiosk_machines (branch_id, name, machine_code, passcode_hash, is_active) VALUES (?, ?, ?, ?, 1)',
      [Number(req.body.branch_id), name, machineCode, hash]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Machine code already exists' });
    next(err);
  }
});

router.delete('/admin/kiosks/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try { await db.query('DELETE FROM kiosk_machines WHERE id = ?', [Number(req.params.id)]); res.json({ ok: true }); } catch (err) { next(err); }
});

// Wallet Credit / Debit Adjustment
router.post('/admin/users/:id/wallet', requireAuth, requirePermission('staff.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const userId = Number(req.params.id);
    const type = req.body.type === 'debit' ? 'debit' : 'credit';
    const amount = Number(req.body.amount || 0);
    if (amount <= 0) return res.status(400).json({ error: 'Amount must be positive' });

    await conn.beginTransaction();
    await conn.query(
      type === 'credit'
        ? 'UPDATE users SET balance = balance + ? WHERE id = ?'
        : 'UPDATE users SET balance = GREATEST(0, balance - ?) WHERE id = ?',
      [amount, userId]
    );
    await conn.query(
      'INSERT INTO wallet_transactions (user_id, type, amount, note) VALUES (?, ?, ?, ?)',
      [userId, type, amount, req.body.note || 'Admin adjustment']
    );
    await conn.commit();
    const [[u]] = await db.query('SELECT balance FROM users WHERE id = ?', [userId]);
    res.json({ balance: Number(u?.balance || 0) });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// Bulk Menu CSV Export & Import
router.get('/admin/items/export/csv', requireAuth, requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT i.slug, c.slug AS category_slug, i.price, i.dietary_type, i.is_active,
              COALESCE(it.name, i.slug) AS name, COALESCE(it.description, '') AS description
       FROM items i
       JOIN item_categories c ON c.id = i.category_id
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       ORDER BY c.sort_order, i.sort_order`
    );
    const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const csv = [
      'slug,category_slug,name,description,price,dietary_type,is_active',
      ...rows.map((r) => [esc(r.slug), esc(r.category_slug), esc(r.name), esc(r.description), r.price, r.dietary_type, r.is_active].join(',')),
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="menu-items.csv"');
    res.send(csv);
  } catch (err) { next(err); }
});

router.post('/admin/items/import/csv', requireAuth, requirePermission('menu.manage'), async (req, res, next) => {
  try {
    const csvText = String(req.body.csv || '').trim();
    if (!csvText) return res.status(400).json({ error: 'CSV content required' });
    const lines = csvText.split(/\r?\n/).slice(1).filter(Boolean);
    let imported = 0;
    for (const line of lines) {
      const [rawSlug, rawCat, rawName, rawDesc, rawPrice, rawDiet] = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      if (!rawName || !rawCat) continue;
      const [[cat]] = await db.query('SELECT id FROM item_categories WHERE slug = ? LIMIT 1', [slugify(rawCat)]);
      if (!cat) continue;
      const slug = slugify(rawSlug || rawName);
      const diet = ['veg', 'non_veg', 'vegan', 'other'].includes(rawDiet) ? rawDiet : 'other';
      const [r] = await db.query(
        `INSERT INTO items (category_id, slug, price, dietary_type, is_active) VALUES (?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE price = VALUES(price), dietary_type = VALUES(dietary_type)`,
        [cat.id, slug, Number(rawPrice || 0), diet]
      );
      const [[itemRow]] = await db.query('SELECT id FROM items WHERE slug = ? LIMIT 1', [slug]);
      if (itemRow) {
        await db.query(
          `INSERT INTO item_translations (item_id, language_code, name, description) VALUES (?, 'en', ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
          [itemRow.id, rawName, rawDesc || null]
        );
        imported++;
      } else if (r.insertId) imported++;
    }
    res.json({ ok: true, imported });
  } catch (err) { next(err); }
});

module.exports = router;
