const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { JWT_SECRET } = require('../config/security');
const { slugify } = require('../utils/slug');
const paypalService = require('../services/paypalService');
const notificationService = require('../services/notificationService');
const sse = require('../services/sseService');

const router = express.Router();

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many password reset requests. Please wait 15 minutes.' },
});

const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many password reset attempts. Please wait 15 minutes.' },
});

const kioskLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many failed kiosk login attempts. Please wait 15 minutes.' },
});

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
router.post('/auth/forgot-password', forgotPasswordLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email required' });

    const [[user]] = await db.query('SELECT id FROM users WHERE email = ? AND is_active = 1 LIMIT 1', [email]);
    if (user) {
      const code = String(crypto.randomInt(100000, 999999));
      const codeHash = await bcrypt.hash(code, 10);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      // Invalidate previous unused codes for this email
      await db.query('UPDATE password_resets SET used = 1 WHERE email = ? AND used = 0', [email]);
      await db.query('INSERT INTO password_resets (email, code, expires_at, attempts) VALUES (?, ?, ?, 0)', [email, codeHash, expiresAt]);
      await notificationService.sendEmail(email, 'Password Reset Code', `Your reset code is: ${code} (expires in 15 min).`);
    }
    res.json({ ok: true, message: 'If that email exists, a reset code has been sent.' });
  } catch (err) {
    next(err);
  }
});

router.post('/auth/reset-password', resetPasswordLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const code = String(req.body.code || '').trim();
    const password = String(req.body.password || '');
    if (!email || !/^\d{6}$/.test(code) || password.length < 8) {
      return res.status(400).json({ error: 'Email, 6-digit code, and password (8+ chars) required' });
    }
    const [[row]] = await db.query(
      `SELECT * FROM password_resets WHERE email = ? AND used = 0 AND expires_at >= NOW() ORDER BY id DESC LIMIT 1`,
      [email]
    );
    if (!row || Number(row.attempts || 0) >= 5) {
      return res.status(400).json({ error: 'Invalid or expired reset code. Please request a new code.' });
    }
    await db.query('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    const isBcrypt = String(row.code || '').startsWith('$2');
    const match = isBcrypt ? await bcrypt.compare(code, row.code) : (row.code === code);
    if (!match) {
      return res.status(400).json({ error: 'Invalid or expired reset code' });
    }
    const hash = await bcrypt.hash(password, 12);
    await db.query('UPDATE users SET password_hash = ? WHERE email = ?', [hash, email]);
    await db.query('UPDATE password_resets SET used = 1 WHERE id = ?', [row.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Kiosk Login
router.post('/auth/kiosk-login', kioskLoginLimiter, async (req, res, next) => {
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

// PayPal Return URL Capture (verifies PayPal token belongs to this exact order & amount)
router.get('/payments/paypal/capture', async (req, res) => {
  const paypalToken = String(req.query.token || '').trim();
  const orderNumber = String(req.query.order || '').trim();
  if (!paypalToken || !orderNumber) return res.redirect('/menu');
  try {
    const [[txRow]] = await db.query(
      `SELECT t.id AS tx_id, t.amount AS tx_amount, o.id, o.order_number, o.branch_id, o.status, o.payment_status, o.total
       FROM transactions t
       JOIN orders o ON o.id = t.order_id
       WHERE t.provider_ref = ? AND t.payment_method = 'paypal' AND o.order_number = ?
       LIMIT 1`,
      [paypalToken, orderNumber]
    );
    if (!txRow) {
      return res.redirect(`/order/${encodeURIComponent(orderNumber)}?payment_failed=1`);
    }
    if (txRow.payment_status === 'paid') {
      return res.redirect(`/order/${encodeURIComponent(orderNumber)}?paid=1`);
    }

    const capture = await paypalService.capturePayPalOrder(paypalToken);
    if (capture.status === 'COMPLETED') {
      const capturedVal = Number(
        capture.purchase_units?.[0]?.payments?.captures?.[0]?.amount?.value ??
        capture.purchase_units?.[0]?.amount?.value ??
        txRow.total
      );
      if (Number.isFinite(capturedVal) && Math.abs(capturedVal - Number(txRow.total)) > 0.05) {
        console.error('[PayPal Capture Amount Mismatch]', { orderNumber, expected: txRow.total, capturedVal });
        return res.redirect(`/order/${encodeURIComponent(orderNumber)}?payment_failed=1`);
      }

      await db.query("UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status = 'unpaid'", [txRow.id]);
      await db.query(
        "UPDATE transactions SET status = 'succeeded', raw_payload = ? WHERE id = ?",
        [JSON.stringify(capture), txRow.tx_id]
      );
      sse.broadcast('order.updated', {
        id: txRow.id,
        order_number: txRow.order_number,
        branch_id: txRow.branch_id,
        status: txRow.status,
        payment_status: 'paid',
      });
      return res.redirect(`/order/${encodeURIComponent(orderNumber)}?paid=1`);
    }
    return res.redirect(`/order/${encodeURIComponent(orderNumber)}?payment_failed=1`);
  } catch (err) {
    console.error('[PayPal Capture Error]', err.message);
    return res.redirect(`/order/${encodeURIComponent(orderNumber)}?payment_failed=1`);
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

// =================== BULK MENU JSON EXPORT / SAMPLE / IMPORT ===================

router.get('/admin/menu/export/json', requireAuth, requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [categories] = await db.query('SELECT * FROM item_categories ORDER BY sort_order ASC, id ASC');
    const [catTrans] = await db.query('SELECT * FROM item_category_translations');
    const [items] = await db.query('SELECT * FROM items ORDER BY sort_order ASC, id ASC');
    const [itemTrans] = await db.query('SELECT * FROM item_translations');
    const [variations] = await db.query(
      `SELECT v.*, a.name AS attribute_name
       FROM item_variations v
       JOIN item_attributes a ON a.id = v.attribute_id
       ORDER BY v.id ASC`
    );
    const [extras] = await db.query('SELECT * FROM item_extras ORDER BY id ASC');

    const catTrMap = {};
    for (const tr of catTrans) {
      if (!catTrMap[tr.category_id]) catTrMap[tr.category_id] = {};
      catTrMap[tr.category_id][tr.language_code] = { name: tr.name, description: tr.description || '' };
    }
    const itemTrMap = {};
    for (const tr of itemTrans) {
      if (!itemTrMap[tr.item_id]) itemTrMap[tr.item_id] = {};
      itemTrMap[tr.item_id][tr.language_code] = {
        name: tr.name,
        description: tr.description || '',
        caution: tr.caution || '',
      };
    }
    const varMap = {};
    for (const v of variations) {
      (varMap[v.item_id] = varMap[v.item_id] || []).push({
        attribute: v.attribute_name,
        name: v.name,
        price: Number(v.price),
        display_style: v.display_style === 'dropdown' ? 'dropdown' : 'radio',
      });
    }
    const extMap = {};
    for (const e of extras) {
      (extMap[e.item_id] = extMap[e.item_id] || []).push({
        name: e.name,
        price: Number(e.price),
      });
    }

    const itemsByCat = {};
    for (const item of items) {
      const tr = itemTrMap[item.id] || {};
      (itemsByCat[item.category_id] = itemsByCat[item.category_id] || []).push({
        slug: item.slug,
        name: tr.en?.name || item.slug,
        description: tr.en?.description || '',
        price: Number(item.price),
        dietary_type: item.dietary_type,
        is_featured: Boolean(item.is_featured),
        is_active: Boolean(item.is_active),
        sort_order: item.sort_order,
        image_url: item.image_url || null,
        translations: tr,
        variations: varMap[item.id] || [],
        extras: extMap[item.id] || [],
      });
    }

    const payload = {
      categories: categories.map((c) => {
        const tr = catTrMap[c.id] || {};
        return {
          slug: c.slug,
          name: tr.en?.name || c.slug,
          description: tr.en?.description || '',
          sort_order: c.sort_order,
          is_active: Boolean(c.is_active),
          image_url: c.image_url || null,
          translations: tr,
          items: itemsByCat[c.id] || [],
        };
      }),
    };

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="menu-export.json"');
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) { next(err); }
});

router.get('/admin/menu/sample-json', requireAuth, requirePermission('menu.manage'), (_req, res) => {
  const sample = {
    categories: [
      {
        slug: 'appetizers',
        name: 'Appetizers',
        description: 'Crispy starters & street favorites',
        sort_order: 1,
        is_active: true,
        translations: {
          en: { name: 'Appetizers', description: 'Crispy starters & street favorites' },
          hi: { name: 'ऐपेटाइज़र', description: 'कुरकुरे स्टार्टर' },
          pa: { name: 'ਐਪੇਟਾਈਜ਼ਰ', description: 'ਕਰਾਰੇ ਸਟਾਰਟਰ' },
        },
        items: [
          {
            slug: 'veg-samosa',
            name: 'Vegetable Samosa (2 pcs)',
            description: 'Crispy pastry filled with spiced potatoes and peas.',
            price: 6.99,
            dietary_type: 'vegan',
            is_featured: true,
            is_active: true,
            sort_order: 1,
            variations: [],
            extras: [
              { name: 'Extra Mint Chutney', price: 1.5 },
              { name: 'Extra Tamarind Chutney', price: 1.5 },
            ],
          },
        ],
      },
      {
        slug: 'curries',
        name: 'Signature Curries',
        description: 'Slow-cooked house curries',
        sort_order: 2,
        is_active: true,
        items: [
          {
            slug: 'butter-chicken',
            name: 'Butter Chicken',
            description: 'Tandoori chicken simmered in rich tomato cream sauce.',
            price: 16.99,
            dietary_type: 'non_veg',
            is_featured: true,
            is_active: true,
            sort_order: 1,
            variations: [
              { attribute: 'Spice Level', name: '1 - Mild', price: 0 },
              { attribute: 'Spice Level', name: '2 - Medium', price: 0 },
              { attribute: 'Spice Level', name: '3 - Spicy', price: 0 },
            ],
            extras: [{ name: 'Side Basmati Rice', price: 3.99 }],
          },
        ],
      },
    ],
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', 'attachment; filename="menu-sample.json"');
  res.send(JSON.stringify(sample, null, 2));
});

router.post('/admin/menu/import/json', requireAuth, requirePermission('menu.manage'), async (req, res) => {
  const conn = await db.getConnection();
  try {
    const body = req.body;
    const rawCategories = Array.isArray(body)
      ? body
      : (Array.isArray(body?.categories) ? body.categories : []);
    const rawTopItems = !Array.isArray(body) && Array.isArray(body?.items) ? body.items : [];

    if (!rawCategories.length && !rawTopItems.length) {
      return res.status(400).json({ error: 'JSON must include a non-empty "categories" or "items" array.' });
    }

    await conn.beginTransaction();

    // Cache existing attributes by lowercase name
    const [existingAttrs] = await conn.query('SELECT id, name FROM item_attributes');
    const attrCache = new Map(existingAttrs.map((a) => [String(a.name).trim().toLowerCase(), a.id]));
    async function ensureAttribute(attrName) {
      const clean = String(attrName || 'Spice Level').trim() || 'Spice Level';
      const key = clean.toLowerCase();
      if (attrCache.has(key)) return attrCache.get(key);
      const [r] = await conn.query('INSERT INTO item_attributes (name, is_active) VALUES (?, 1)', [clean]);
      attrCache.set(key, r.insertId);
      return r.insertId;
    }

    const catIdBySlug = new Map();
    let categoriesUpserted = 0;
    let itemsUpserted = 0;
    let variationsImported = 0;
    let extrasImported = 0;

    async function upsertCategory(cat) {
      const enName = String(cat?.translations?.en?.name || cat?.name || cat?.slug || '').trim();
      if (!enName) return null;
      const slug = slugify(cat?.slug || enName);
      if (!slug) return null;

      await conn.query(
        `INSERT INTO item_categories (slug, image_url, sort_order, is_active)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           image_url = COALESCE(VALUES(image_url), image_url),
           sort_order = VALUES(sort_order),
           is_active = VALUES(is_active)`,
        [slug, cat.image_url || null, Number(cat.sort_order || 0), cat.is_active === false ? 0 : 1]
      );
      const [[row]] = await conn.query('SELECT id FROM item_categories WHERE slug = ? LIMIT 1', [slug]);
      const catId = row.id;

      const translations = { ...(cat.translations || {}) };
      if (!translations.en || !translations.en.name) {
        translations.en = { name: enName, description: cat.description || '' };
      }
      for (const [code, val] of Object.entries(translations)) {
        if (!val?.name) continue;
        await conn.query(
          `INSERT INTO item_category_translations (category_id, language_code, name, description)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
          [catId, code.toLowerCase(), String(val.name).trim(), val.description || null]
        );
      }

      catIdBySlug.set(slug, catId);
      categoriesUpserted++;
      return catId;
    }

    async function upsertItem(item, categoryId) {
      const enName = String(item?.translations?.en?.name || item?.name || item?.slug || '').trim();
      if (!enName || !categoryId) return;
      const slug = slugify(item?.slug || enName);
      if (!slug) return;
      const diet = ['veg', 'non_veg', 'vegan', 'other'].includes(item.dietary_type) ? item.dietary_type : 'other';

      await conn.query(
        `INSERT INTO items (category_id, slug, price, dietary_type, image_url, is_featured, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           category_id = VALUES(category_id),
           price = VALUES(price),
           dietary_type = VALUES(dietary_type),
           image_url = COALESCE(VALUES(image_url), image_url),
           is_featured = VALUES(is_featured),
           is_active = VALUES(is_active),
           sort_order = VALUES(sort_order)`,
        [
          categoryId,
          slug,
          Number(item.price || 0),
          diet,
          item.image_url || null,
          item.is_featured ? 1 : 0,
          item.is_active === false ? 0 : 1,
          Number(item.sort_order || 0),
        ]
      );
      const [[row]] = await conn.query('SELECT id FROM items WHERE slug = ? LIMIT 1', [slug]);
      const itemId = row.id;

      const translations = { ...(item.translations || {}) };
      if (!translations.en || !translations.en.name) {
        translations.en = { name: enName, description: item.description || '', caution: item.caution || '' };
      }
      for (const [code, val] of Object.entries(translations)) {
        if (!val?.name) continue;
        await conn.query(
          `INSERT INTO item_translations (item_id, language_code, name, description, caution)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), caution = VALUES(caution)`,
          [itemId, code.toLowerCase(), String(val.name).trim(), val.description || null, val.caution || null]
        );
      }

      if (Array.isArray(item.variations)) {
        await conn.query('DELETE FROM item_variations WHERE item_id = ?', [itemId]);
        for (const v of item.variations) {
          if (!v?.name) continue;
          const attrId = await ensureAttribute(v.attribute || v.attribute_name || 'Spice Level');
          const displayStyle = v.display_style === 'dropdown' ? 'dropdown' : 'radio';
          await conn.query(
            'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
            [itemId, attrId, String(v.name).trim(), Number(v.price || 0), displayStyle]
          );
          variationsImported++;
        }
      }

      if (Array.isArray(item.extras)) {
        await conn.query('DELETE FROM item_extras WHERE item_id = ?', [itemId]);
        for (const e of item.extras) {
          if (!e?.name) continue;
          await conn.query(
            'INSERT INTO item_extras (item_id, name, price, is_active) VALUES (?, ?, ?, 1)',
            [itemId, String(e.name).trim(), Number(e.price || 0)]
          );
          extrasImported++;
        }
      }

      itemsUpserted++;
    }

    // 1. Nested categories -> items
    for (const cat of rawCategories) {
      const catId = await upsertCategory(cat);
      if (catId && Array.isArray(cat.items)) {
        for (const item of cat.items) await upsertItem(item, catId);
      }
    }

    // 2. Top-level items referencing category_slug or category name
    for (const item of rawTopItems) {
      const catRef = String(item?.category_slug || item?.category || '').trim();
      if (!catRef) continue;
      const catSlug = slugify(catRef);
      let catId = catIdBySlug.get(catSlug);
      if (!catId) {
        const [[existing]] = await conn.query('SELECT id FROM item_categories WHERE slug = ? LIMIT 1', [catSlug]);
        if (existing) {
          catId = existing.id;
          catIdBySlug.set(catSlug, catId);
        } else {
          catId = await upsertCategory({ slug: catSlug, name: catRef });
        }
      }
      if (catId) await upsertItem(item, catId);
    }

    await conn.commit();
    res.json({
      ok: true,
      categories_upserted: categoriesUpserted,
      items_upserted: itemsUpserted,
      variations_imported: variationsImported,
      extras_imported: extrasImported,
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    res.status(400).json({ error: err.message || 'JSON menu import failed' });
  } finally {
    conn.release();
  }
});

module.exports = router;
