const express = require('express');
const db = require('../config/db');
const { getEnabledProviders } = require('../services/paymentService');
const { getSiteSettings } = require('../services/settingsService');
const { getLocalClock } = require('../services/storeAvailability');

const router = express.Router();

// Public safe site customization settings (never exposes SMTP passwords or private alert contacts)
router.get('/site-settings', async (_req, res, next) => {
  try {
    const raw = await getSiteSettings();
    const { smtp_pass, smtp_user, owner_alert_phone, owner_alert_email, ...safeSite } = raw;
    res.json({ site: safeSite });
  } catch (err) {
    next(err);
  }
});

// Public list of active pickup branches
router.get('/branches', async (_req, res, next) => {
  try {
    const [branches] = await db.query(
      `SELECT id, name, slug, email, phone, address, city, state, postal_code, timezone, operating_hours, is_main, pickup_enabled
       FROM branches
       WHERE is_active = 1 AND pickup_enabled = 1
       ORDER BY is_main DESC, name ASC`
    );
    res.json({ branches });
  } catch (err) {
    next(err);
  }
});

// Public list of active languages
router.get('/languages', async (_req, res, next) => {
  try {
    const [languages] = await db.query(
      `SELECT code, name, direction, is_default FROM languages WHERE is_active = 1 ORDER BY is_default DESC, name ASC`
    );
    res.json({ languages });
  } catch (err) {
    next(err);
  }
});

// Public enabled payment methods (Stripe, PayPal, Cash at Pickup)
router.get('/payment-methods', async (_req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT slug, name FROM payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC`
    );
    const configuredMap = new Map(getEnabledProviders().map((p) => [p.slug, p.configured]));
    res.json({
      payment_methods: rows.map((r) => ({ ...r, configured: Boolean(configuredMap.get(r.slug)) })),
    });
  } catch (err) {
    next(err);
  }
});

// Public pickup menu filtered by branch & language (with variations & extras)
router.get('/menu', async (req, res, next) => {
  try {
    const lang = req.lang || 'en';
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : null;

    const [rawCategories] = await db.query(
      `SELECT c.id, c.slug, c.image_url, c.sort_order, c.unavailable_today,
              c.schedule_enabled, c.schedule_days, c.schedule_start, c.schedule_end,
              COALESCE(ct.name, cten.name, c.slug) AS name,
              COALESCE(ct.description, cten.description, '') AS description
       FROM item_categories c
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = ?
       LEFT JOIN item_category_translations cten ON cten.category_id = c.id AND cten.language_code = 'en'
       WHERE c.is_active = 1
       ORDER BY c.sort_order ASC, name ASC`,
      [lang]
    );

    // Daypart / Scheduled Categories filter (e.g. Lunch Specials Mon-Fri 11:00-15:00)
    let tz = 'America/Toronto';
    if (branchId) {
      const [[br]] = await db.query('SELECT timezone FROM branches WHERE id = ? LIMIT 1', [branchId]);
      if (br && br.timezone) tz = br.timezone;
    } else {
      const [[br]] = await db.query('SELECT timezone FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1');
      if (br && br.timezone) tz = br.timezone;
    }
    const clock = getLocalClock(new Date(), tz);
    const toMins = (hhmm) => {
      const [h, m] = String(hhmm || '00:00').split(':').map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const categories = rawCategories.filter((c) => {
      if (!Number(c.schedule_enabled)) return true;
      const days = String(c.schedule_days || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
      if (days.length && !days.includes(clock.dayKey)) return false;
      if (c.schedule_start && c.schedule_end) {
        const startM = toMins(c.schedule_start);
        const endM = toMins(c.schedule_end);
        if (endM > startM) return clock.minutesFromMidnight >= startM && clock.minutesFromMidnight < endM;
        return clock.minutesFromMidnight >= startM || clock.minutesFromMidnight < endM;
      }
      return true;
    });
    const visibleCatIds = new Set(categories.map((c) => Number(c.id)));

    const [rawItems] = await db.query(
      `SELECT i.id, i.category_id, i.slug, i.dietary_type, i.allergen_tags, i.image_url, i.is_featured,
              (i.sold_out_today = 1 OR c.unavailable_today = 1) AS sold_out_today,
              COALESCE(bi.price_override, i.price) AS price,
              COALESCE(it.name, iten.name, i.slug) AS name,
              COALESCE(it.description, iten.description, '') AS description,
              COALESCE(it.caution, iten.caution, '') AS caution
       FROM items i
       JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = ?
       LEFT JOIN item_translations iten ON iten.item_id = i.id AND iten.language_code = 'en'
       LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
       WHERE i.is_active = 1 AND (bi.is_available IS NULL OR bi.is_available = 1)
       ORDER BY i.sort_order ASC, name ASC`,
      [lang, branchId || 0]
    );
    const items = rawItems.filter((it) => visibleCatIds.has(Number(it.category_id)));

    const [variations] = await db.query(
      `SELECT v.id, v.item_id, v.attribute_id, v.name, v.price, v.display_style, a.name AS attribute_name
       FROM item_variations v
       JOIN item_attributes a ON a.id = v.attribute_id
       WHERE v.is_active = 1
       ORDER BY v.id ASC`
    );

    const [extras] = await db.query(
      `SELECT id, item_id, name, price FROM item_extras WHERE is_active = 1 ORDER BY id ASC`
    );

    const varByItem = {};
    for (const v of variations) {
      (varByItem[v.item_id] = varByItem[v.item_id] || []).push({ ...v, price: Number(v.price) });
    }
    const extByItem = {};
    for (const e of extras) {
      (extByItem[e.item_id] = extByItem[e.item_id] || []).push({ ...e, price: Number(e.price) });
    }

    res.json({
      fulfillment: 'pickup',
      language: lang,
      branch_id: branchId,
      categories,
      items: items.map((item) => ({
        ...item,
        price: Number(item.price),
        sold_out_today: Boolean(Number(item.sold_out_today)),
        variations: varByItem[item.id] || [],
        extras: extByItem[item.id] || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
