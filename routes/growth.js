const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { getSiteSettings, saveSiteSettings } = require('../services/settingsService');
const { getStripeClient } = require('../services/paymentService');
const { sendEmail } = require('../services/notificationService');
const { logAudit } = require('../services/auditService');

const router = express.Router();

const giftValidateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many gift card checks. Please wait a few minutes.' },
});

function genGiftCode() {
  const part = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `GIFT-${part()}-${part()}-${part()}`;
}

async function activateGiftCard(gc) {
  if (!gc || gc.status !== 'pending') return gc;
  const [upd] = await db.query("UPDATE gift_cards SET status = 'active' WHERE id = ? AND status = 'pending'", [gc.id]);
  if (!upd.affectedRows) return gc;
  const site = await getSiteSettings();
  const brand = site.brand_name || 'Our Restaurant';
  const body = [
    `You received a $${Number(gc.initial_amount).toFixed(2)} Digital Gift Card for ${brand}!`,
    '',
    `Gift Card Code: ${gc.code}`,
    gc.message ? `Personal Message: "${gc.message}"` : '',
    gc.purchaser_name ? `From: ${gc.purchaser_name}` : '',
    '',
    `Enter code ${gc.code} at checkout to redeem your balance.`,
  ].filter(Boolean).join('\n');

  if (gc.recipient_email) {
    await sendEmail(gc.recipient_email, `🎁 You received a $${Number(gc.initial_amount).toFixed(2)} ${brand} Gift Card!`, body);
  }
  if (gc.purchaser_email && gc.purchaser_email !== gc.recipient_email) {
    await sendEmail(gc.purchaser_email, `Your ${brand} Gift Card Receipt (${gc.code})`, body);
  }
  return { ...gc, status: 'active' };
}

// =================== DIGITAL GIFT CARDS ===================

router.post('/gift-cards/validate', giftValidateLimiter, async (req, res, next) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'Enter a gift card code' });
    const [[gc]] = await db.query(
      "SELECT id, code, balance, status FROM gift_cards WHERE code = ? AND status = 'active' LIMIT 1",
      [code]
    );
    if (!gc || Number(gc.balance || 0) <= 0) {
      return res.status(404).json({ error: 'Gift card not found or has $0 balance' });
    }
    res.json({ valid: true, code: gc.code, balance: Number(gc.balance) });
  } catch (err) {
    next(err);
  }
});

router.post('/gift-cards/purchase', async (req, res, next) => {
  try {
    const site = await getSiteSettings();
    if (site.gift_cards_enabled === '0') {
      return res.status(400).json({ error: 'Digital gift cards are currently disabled.' });
    }
    const amount = Number(req.body.amount || 0);
    if (!Number.isFinite(amount) || amount < 5 || amount > 500) {
      return res.status(400).json({ error: 'Gift card amount must be between $5 and $500.' });
    }
    const purchaserName = String(req.body.purchaser_name || '').trim().slice(0, 120);
    const purchaserEmail = String(req.body.purchaser_email || '').trim().toLowerCase().slice(0, 160);
    const recipientName = String(req.body.recipient_name || '').trim().slice(0, 120) || purchaserName || 'Friend';
    const recipientEmail = String(req.body.recipient_email || '').trim().toLowerCase().slice(0, 160) || purchaserEmail;
    const message = String(req.body.message || '').trim().slice(0, 400);

    if (!purchaserEmail || !purchaserEmail.includes('@')) {
      return res.status(400).json({ error: 'Valid purchaser email is required.' });
    }

    const stripe = getStripeClient();
    if (!stripe) return res.status(503).json({ error: 'Stripe payments are not configured yet.' });

    const code = genGiftCode();
    const brand = site.brand_name || 'Restaurant';
    const currency = String(site.stripe_currency || 'usd').toLowerCase();
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;

    const [ins] = await db.query(
      `INSERT INTO gift_cards
        (code, initial_amount, balance, purchaser_name, purchaser_email, recipient_name, recipient_email, message, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [code, amount, amount, purchaserName || null, purchaserEmail, recipientName, recipientEmail || null, message || null]
    );

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: purchaserEmail,
      line_items: [
        {
          price_data: {
            currency,
            product_data: { name: `${brand} Digital Gift Card ($${amount.toFixed(2)})` },
            unit_amount: Math.round(amount * 100),
          },
          quantity: 1,
        },
      ],
      metadata: {
        type: 'gift_card',
        gift_card_id: String(ins.insertId),
        gift_card_code: code,
      },
      success_url: `${baseUrl}/gift-cards?success=1&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/gift-cards?canceled=1`,
    });

    await db.query('UPDATE gift_cards SET stripe_session_id = ? WHERE id = ?', [session.id, ins.insertId]);
    res.json({ checkout_url: session.url });
  } catch (err) {
    next(err);
  }
});

router.post('/gift-cards/confirm', async (req, res, next) => {
  try {
    const sessionId = String(req.body.session_id || '').trim();
    if (!sessionId) return res.status(400).json({ error: 'session_id required' });
    const stripe = getStripeClient();
    if (!stripe) return res.status(503).json({ error: 'Stripe is not configured' });

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status !== 'paid') {
      return res.status(400).json({ error: 'Payment not completed yet' });
    }
    const [[gc]] = await db.query('SELECT * FROM gift_cards WHERE stripe_session_id = ? LIMIT 1', [sessionId]);
    if (!gc) return res.status(404).json({ error: 'Gift card not found' });

    if (gc.status === 'pending') {
      await activateGiftCard(gc);
    }

    res.json({
      ok: true,
      gift_card: {
        code: gc.code,
        initial_amount: Number(gc.initial_amount),
        balance: Number(gc.balance),
        recipient_name: gc.recipient_name,
        recipient_email: gc.recipient_email,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Admin Gift Cards management
router.get('/admin/gift-cards', requireAuth, requirePermission(['settings.manage', 'settings.payments', 'coupons.manage']), async (_req, res, next) => {
  try {
    const [cards] = await db.query('SELECT * FROM gift_cards ORDER BY id DESC LIMIT 100');
    res.json({ gift_cards: cards });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/gift-cards', requireAuth, requirePermission(['settings.manage', 'settings.payments', 'coupons.manage']), async (req, res, next) => {
  try {
    const amount = Number(req.body.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000) {
      return res.status(400).json({ error: 'Amount must be between $1 and $1000' });
    }
    const code = genGiftCode();
    const recipientName = String(req.body.recipient_name || 'Guest').trim().slice(0, 120);
    const recipientEmail = String(req.body.recipient_email || '').trim().toLowerCase().slice(0, 160) || null;
    const [ins] = await db.query(
      `INSERT INTO gift_cards (code, initial_amount, balance, purchaser_name, recipient_name, recipient_email, message, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
      [code, amount, amount, req.user?.name || 'Admin', recipientName, recipientEmail, String(req.body.message || 'Issued by restaurant').slice(0, 300)]
    );
    await logAudit(req, {
      action: 'gift_card.issued',
      target_type: 'gift_card',
      target_id: ins.insertId,
      summary: `Issued $${amount.toFixed(2)} gift card ${code} to ${recipientName}`,
    });
    res.status(201).json({ ok: true, id: ins.insertId, code, balance: amount });
  } catch (err) {
    next(err);
  }
});

// =================== STAFF ACTIVITY / AUDIT LOG ===================

router.get('/admin/audit-logs', requireAuth, requirePermission(['settings.manage', 'staff.manage']), async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(10, parseInt(req.query.limit || '100', 10)));
    const [logs] = await db.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]);
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// =================== 1-CLICK RESTAURANT EXPORT / CLONE ===================

router.get('/admin/export-bundle', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      return res.status(403).json({ error: 'Only the System Owner can export the full restaurant bundle.' });
    }
    const site = { ...(await getSiteSettings(true)) };
    delete site.smtp_pass;
    delete site.stripe_connect_account_id;

    const [categories] = await db.query(
      `SELECT c.id, c.slug, c.image_url, c.sort_order, c.is_active,
              c.schedule_enabled, c.schedule_days, c.schedule_start, c.schedule_end,
              COALESCE(ct.name, c.slug) AS name, ct.description
       FROM item_categories c
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
       ORDER BY c.sort_order ASC, c.id ASC`
    );
    const [items] = await db.query(
      `SELECT i.id, i.category_id, i.slug, i.price, i.dietary_type, i.allergen_tags, i.image_url,
              i.is_featured, i.is_active, i.variation_style,
              COALESCE(it.name, i.slug) AS name, it.description
       FROM items i
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       ORDER BY i.id ASC`
    );
    const [variations] = await db.query('SELECT * FROM item_variations ORDER BY id ASC');
    const [extras] = await db.query('SELECT * FROM item_extras ORDER BY id ASC');

    const bundle = {
      exported_at: new Date().toISOString(),
      version: 1,
      site_settings: site,
      categories,
      items: items.map((it) => ({
        ...it,
        variations: variations.filter((v) => Number(v.item_id) === Number(it.id)),
        extras: extras.filter((e) => Number(e.item_id) === Number(it.id)),
      })),
    };

    await logAudit(req, {
      action: 'restaurant.export',
      target_type: 'bundle',
      summary: `Exported restaurant bundle (${categories.length} categories, ${items.length} items)`,
    });

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="foodapp-clone-${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify(bundle, null, 2));
  } catch (err) {
    next(err);
  }
});

router.post('/admin/import-bundle', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      return res.status(403).json({ error: 'Only the System Owner can import a restaurant clone bundle.' });
    }
    const bundle = req.body;
    if (!bundle || typeof bundle !== 'object') {
      return res.status(400).json({ error: 'Invalid JSON bundle' });
    }

    let settingsCount = 0;
    if (bundle.site_settings && typeof bundle.site_settings === 'object') {
      const safeSettings = { ...bundle.site_settings };
      delete safeSettings.smtp_pass;
      delete safeSettings.stripe_connect_account_id;
      await saveSiteSettings(safeSettings);
      settingsCount = Object.keys(safeSettings).length;
    }

    let catCount = 0;
    let itemCount = 0;
    const catIdMap = new Map();

    await conn.beginTransaction();
    if (Array.isArray(bundle.categories)) {
      for (const c of bundle.categories) {
        const slug = String(c.slug || c.name || 'category').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80);
        const [[existing]] = await conn.query('SELECT id FROM item_categories WHERE slug = ? LIMIT 1', [slug]);
        let newCatId;
        if (existing) {
          newCatId = existing.id;
        } else {
          const [ins] = await conn.query(
            `INSERT INTO item_categories (slug, image_url, sort_order, is_active, schedule_enabled, schedule_days, schedule_start, schedule_end)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [slug, c.image_url || null, Number(c.sort_order || 0), c.is_active === 0 ? 0 : 1, c.schedule_enabled ? 1 : 0, c.schedule_days || null, c.schedule_start || null, c.schedule_end || null]
          );
          newCatId = ins.insertId;
          await conn.query(
            "INSERT INTO item_category_translations (category_id, language_code, name, description) VALUES (?, 'en', ?, ?)",
            [newCatId, String(c.name || slug).slice(0, 120), c.description || null]
          );
          catCount++;
        }
        catIdMap.set(Number(c.id), newCatId);
      }
    }

    if (Array.isArray(bundle.items)) {
      for (const it of bundle.items) {
        const mappedCat = catIdMap.get(Number(it.category_id));
        if (!mappedCat) continue;
        const slug = String(it.slug || it.name || 'item').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 100);
        const [[existing]] = await conn.query('SELECT id FROM items WHERE slug = ? LIMIT 1', [slug]);
        if (existing) continue;
        const [ins] = await conn.query(
          `INSERT INTO items (category_id, slug, price, dietary_type, allergen_tags, image_url, is_featured, is_active, variation_style)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [mappedCat, slug, Number(it.price || 0), it.dietary_type || 'veg', it.allergen_tags || null, it.image_url || null, it.is_featured ? 1 : 0, it.is_active === 0 ? 0 : 1, it.variation_style || null]
        );
        const newItemId = ins.insertId;
        await conn.query(
          "INSERT INTO item_translations (item_id, language_code, name, description) VALUES (?, 'en', ?, ?)",
          [newItemId, String(it.name || slug).slice(0, 160), it.description || null]
        );
        for (const v of (Array.isArray(it.variations) ? it.variations : [])) {
          await conn.query(
            'INSERT INTO item_variations (item_id, group_name, name, price_adjustment, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
            [newItemId, v.group_name || 'Option', v.name || 'Standard', Number(v.price_adjustment || 0), v.display_style || null]
          );
        }
        for (const ex of (Array.isArray(it.extras) ? it.extras : [])) {
          await conn.query(
            'INSERT INTO item_extras (item_id, name, price, is_active) VALUES (?, ?, ?, 1)',
            [newItemId, ex.name || 'Extra', Number(ex.price || 0)]
          );
        }
        itemCount++;
      }
    }
    await conn.commit();

    await logAudit(req, {
      action: 'restaurant.import',
      target_type: 'bundle',
      summary: `Imported clone bundle (${settingsCount} settings, ${catCount} new categories, ${itemCount} new items)`,
    });
    res.json({ ok: true, imported: { settings: settingsCount, categories: catCount, items: itemCount } });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.activateGiftCard = activateGiftCard;
module.exports = router;
