const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { verifyTwilioSignature } = require('../config/security');
const sse = require('../services/sseService');
const { getSiteSettings } = require('../services/settingsService');
const { invalidateBranchCache } = require('../services/branchContext');
const { getBranchAvailability } = require('../services/storeAvailability');
const { sendSms, escapeXml } = require('../services/notificationService');
const { queueOrderPrintJobs } = require('../services/printerService');
const { generateZReport, formatZReportText, sendNightlyZReports } = require('../services/reliabilityWorker');

const router = express.Router();

// =================== PUBLIC PHASE 1 & 3 ENDPOINTS ===================

// Branch live open/closed, pause/busy, tablet online & scheduled pickup slots
router.get('/branches/:id/availability', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[branch]] = await db.query(
      'SELECT * FROM branches WHERE id = ? AND is_active = 1 LIMIT 1',
      [id]
    );
    if (!branch) return res.status(404).json({ error: 'Branch not found' });
    const site = await getSiteSettings();
    const availability = await getBranchAvailability(branch, site, db);
    res.json({ availability });
  } catch (err) {
    next(err);
  }
});

// Smart Cart Upsells ("Goes Well With")
router.get('/upsells', async (req, res, next) => {
  try {
    const lang = req.lang || 'en';
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : 0;
    const cartItemIds = String(req.query.item_ids || '')
      .split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n > 0);

    let cartCatIds = [];
    if (cartItemIds.length) {
      const [cRows] = await db.query('SELECT DISTINCT category_id FROM items WHERE id IN (?)', [cartItemIds]);
      cartCatIds = cRows.map((r) => Number(r.category_id));
    }

    const picked = new Map();

    // 1. Configured upsell rules (matching item, category, or global)
    try {
      const [rules] = await db.query(
        `SELECT u.upsell_item_id, u.source_item_id, u.source_category_id, u.sort_order,
                i.id, i.category_id, i.slug, i.dietary_type, i.image_url, i.sold_out_today,
                COALESCE(bi.price_override, i.price) AS price,
                COALESCE(it.name, iten.name, i.slug) AS name,
                COALESCE(it.description, iten.description, '') AS description
         FROM item_upsells u
         JOIN items i ON i.id = u.upsell_item_id AND i.is_active = 1 AND i.sold_out_today = 0
         JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
         LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = ?
         LEFT JOIN item_translations iten ON iten.item_id = i.id AND iten.language_code = 'en'
         LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
         WHERE u.is_active = 1 AND (bi.is_available IS NULL OR bi.is_available = 1)
         ORDER BY u.sort_order ASC, u.id ASC`,
        [lang, branchId]
      );
      for (const r of rules) {
        if (cartItemIds.includes(Number(r.id)) || picked.has(Number(r.id))) continue;
        const isGlobal = !r.source_item_id && !r.source_category_id;
        const matchItem = r.source_item_id && cartItemIds.includes(Number(r.source_item_id));
        const matchCat = r.source_category_id && cartCatIds.includes(Number(r.source_category_id));
        if (isGlobal || matchItem || matchCat) {
          picked.set(Number(r.id), { ...r, price: Number(r.price), variations: [], extras: [] });
        }
        if (picked.size >= 4) break;
      }
    } catch {
      // ignore if table not migrated yet
    }

    // 2. Smart fallback: suggest featured sides/breads/drinks/desserts not in cart
    if (picked.size < 4) {
      const excludeIds = [...new Set([...cartItemIds, ...picked.keys()])];
      const excludeClause = excludeIds.length ? 'AND i.id NOT IN (?)' : '';
      const params = [lang, branchId];
      if (excludeIds.length) params.push(excludeIds);
      const [fallback] = await db.query(
        `SELECT i.id, i.category_id, i.slug, i.dietary_type, i.image_url, i.sold_out_today,
                COALESCE(bi.price_override, i.price) AS price,
                COALESCE(it.name, iten.name, i.slug) AS name,
                COALESCE(it.description, iten.description, '') AS description,
                COALESCE(ct.name, c.slug) AS category_name
         FROM items i
         JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
         LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
         LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = ?
         LEFT JOIN item_translations iten ON iten.item_id = i.id AND iten.language_code = 'en'
         LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
         WHERE i.is_active = 1 AND i.sold_out_today = 0
           AND (bi.is_available IS NULL OR bi.is_available = 1)
           ${excludeClause}
         ORDER BY
           CASE WHEN LOWER(COALESCE(ct.name, c.slug)) REGEXP 'bread|naan|drink|beverage|side|dessert|appetizer|soup|salad' THEN 0 ELSE 1 END,
           i.is_featured DESC,
           i.price ASC
         LIMIT 6`,
        params
      );
      for (const r of fallback) {
        if (picked.has(Number(r.id))) continue;
        picked.set(Number(r.id), { ...r, price: Number(r.price), variations: [], extras: [] });
        if (picked.size >= 4) break;
      }
    }

    res.json({ upsells: [...picked.values()] });
  } catch (err) {
    next(err);
  }
});

// Twilio Interactive Voice Webhook for Unaccepted Orders (Press 1 to accept for 25 min)
router.post('/twilio/voice-order/:id', async (req, res) => {
  if (!verifyTwilioSignature(req)) {
    return res.status(403).type('text/plain').send('Invalid Twilio signature');
  }
  res.type('text/xml');
  try {
    const id = Number(req.params.id);
    const [[order]] = await db.query(
      'SELECT o.*, b.name AS branch_name FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ? LIMIT 1',
      [id]
    );
    if (!order || order.status !== 'pending') {
      return res.send('<Response><Say voice="alice">This order has already been handled. Thank you.</Say></Response>');
    }
    const baseUrl = process.env.APP_URL ? process.env.APP_URL.replace(/\/$/, '') : '';
    const actionUrl = `${baseUrl}/api/twilio/voice-order/${id}/gather`;
    res.send(
      `<Response>
        <Gather numDigits="1" action="${escapeXml(actionUrl)}" method="POST" timeout="8">
          <Say voice="alice" loop="2">
            Attention! You have an unaccepted pickup order at ${escapeXml(order.branch_name)}.
            Token number ${escapeXml(order.token || '')} for ${Number(order.total || 0).toFixed(2)} dollars from ${escapeXml(order.customer_name || 'Guest')}.
            Press 1 to accept this order with 25 minutes prep time.
          </Say>
        </Gather>
        <Say voice="alice">No key pressed. Please check your kitchen tablet immediately.</Say>
      </Response>`
    );
  } catch {
    res.send('<Response><Say voice="alice">Unable to load order details. Please check your tablet.</Say></Response>');
  }
});

router.post('/twilio/voice-order/:id/gather', async (req, res) => {
  if (!verifyTwilioSignature(req)) {
    return res.status(403).type('text/plain').send('Invalid Twilio signature');
  }
  res.type('text/xml');
  try {
    const id = Number(req.params.id);
    const digits = String(req.body?.Digits || '');
    if (digits !== '1') {
      return res.send('<Response><Say voice="alice">Order not changed. Please check your kitchen tablet.</Say></Response>');
    }
    const [[order]] = await db.query('SELECT * FROM orders WHERE id = ? LIMIT 1', [id]);
    if (!order) return res.send('<Response><Say voice="alice">Order not found.</Say></Response>');

    if (order.status === 'pending') {
      const estReady = new Date(Date.now() + 25 * 60 * 1000);
      await db.query(
        "UPDATE orders SET status = 'accepted', prep_minutes = 25, estimated_ready_at = ? WHERE id = ?",
        [estReady, id]
      );
      sse.broadcast('order.updated', {
        id,
        order_number: order.order_number,
        token: order.token,
        branch_id: order.branch_id,
        status: 'accepted',
        payment_status: order.payment_status,
        prep_minutes: 25,
        estimated_ready_at: estReady.toISOString(),
      });
      queueOrderPrintJobs(id, 'accepted');
      const site = await getSiteSettings();
      if (site.customer_sms_updates !== '0' && order.customer_phone) {
        sendSms(order.customer_phone, `Order ${order.order_number} (#${order.token}) accepted! Estimated pickup ready in ~25 min.`);
      }
    }
    res.send('<Response><Say voice="alice">Order accepted for 25 minutes. Thank you!</Say></Response>');
  } catch {
    res.send('<Response><Say voice="alice">Error accepting order. Please check your tablet.</Say></Response>');
  }
});

// =================== CUSTOMER LOYALTY & 1-TAP REORDER ===================

router.get('/loyalty', requireAuth, async (req, res, next) => {
  try {
    const site = await getSiteSettings();
    const [[user]] = await db.query('SELECT loyalty_points FROM users WHERE id = ?', [req.user.id]);
    const [transactions] = await db.query(
      'SELECT * FROM loyalty_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30',
      [req.user.id]
    );
    res.json({
      enabled: site.loyalty_enabled !== '0',
      loyalty_points: Number(user?.loyalty_points || 0),
      points_per_dollar: Number(site.loyalty_points_per_dollar || 10),
      redeem_unit: Math.max(1, parseInt(site.loyalty_redeem_points_unit || '100', 10)),
      redeem_dollar_value: Number(site.loyalty_redeem_dollar_value || 1),
      transactions,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/orders/:orderNumber/reorder', requireAuth, async (req, res, next) => {
  try {
    const [[order]] = await db.query(
      'SELECT * FROM orders WHERE order_number = ? AND user_id = ? LIMIT 1',
      [req.params.orderNumber, req.user.id]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const [pastItems] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    const cartItems = [];
    const unavailable = [];

    for (const pi of pastItems) {
      if (!pi.item_id) {
        unavailable.push(pi.item_name);
        continue;
      }
      const [[live]] = await db.query(
        `SELECT i.id, i.price, i.is_active, i.sold_out_today,
                COALESCE(bi.price_override, i.price) AS effective_price,
                COALESCE(it.name, i.slug) AS name
         FROM items i
         JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
         LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
         LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
         WHERE i.id = ? AND i.is_active = 1 AND i.sold_out_today = 0 AND (bi.is_available IS NULL OR bi.is_available = 1)
         LIMIT 1`,
        [order.branch_id, pi.item_id]
      );
      if (!live) {
        unavailable.push(pi.item_name);
        continue;
      }

      const basePrice = Number(live.effective_price);
      let unit = basePrice;
      let vars = [];
      let exts = [];
      try { vars = pi.variations_json ? JSON.parse(pi.variations_json) : []; } catch { vars = []; }
      try { exts = pi.extras_json ? JSON.parse(pi.extras_json) : []; } catch { exts = []; }
      const varList = Array.isArray(vars) ? vars : [];
      const extList = Array.isArray(exts) ? exts : [];
      const varIds = varList.map((v) => Number(v.id)).filter(Boolean);
      const extIds = extList.map((e) => Number(e.id)).filter(Boolean);
      const varDetails = varList.map((v) => ({ id: Number(v.id) || null, name: String(v.name || ''), price: Number(v.price || 0) }));
      const extDetails = extList.map((e) => ({ id: Number(e.id) || null, name: String(e.name || ''), price: Number(e.price || 0) }));

      for (const v of varDetails) unit += v.price;
      for (const e of extDetails) unit += e.price;

      const qty = Math.max(1, Number(pi.quantity || 1));
      cartItems.push({
        branch_id: String(order.branch_id),
        item_id: live.id,
        name: live.name,
        base_price: basePrice,
        qty,
        variation_id: varIds[0] || null,
        variation_ids: varIds,
        variation_details: varDetails,
        variation: varDetails.length ? varDetails.map((v) => v.name).join(', ') : null,
        extra_ids: extIds,
        extra_details: extDetails,
        extras: extDetails.map((e) => e.name),
        notes: pi.instructions || '',
        lineTotal: Math.round(unit * qty * 100) / 100,
      });
    }

    res.json({ branch_id: order.branch_id, items: cartItems, unavailable });
  } catch (err) {
    next(err);
  }
});

// =================== ADMIN TABLET, HEARTBEAT, PAUSE, QUICK-86 ===================

router.get('/admin/tablet/state', requireAuth, requirePermission(['tablet.use', 'kds.use']), async (req, res, next) => {
  try {
    const requestedBranch = req.query.branch_id ? Number(req.query.branch_id) : (req.user.branch_id || null);
    let branch;
    if (requestedBranch) {
      [[branch]] = await db.query('SELECT * FROM branches WHERE id = ? LIMIT 1', [requestedBranch]);
    } else {
      [[branch]] = await db.query('SELECT * FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1');
    }
    if (!branch) return res.status(404).json({ error: 'No branch found' });

    const site = await getSiteSettings();
    const availability = await getBranchAvailability(branch, site, db);

    const [orders] = await db.query(
      `SELECT o.*, b.name AS branch_name
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.branch_id = ? AND o.status IN ('pending', 'accepted', 'preparing', 'ready')
       ORDER BY FIELD(o.status, 'pending', 'accepted', 'preparing', 'ready'), o.created_at ASC
       LIMIT 100`,
      [branch.id]
    );
    const ids = orders.map((o) => o.id);
    let items = [];
    if (ids.length) {
      [items] = await db.query('SELECT * FROM order_items WHERE order_id IN (?)', [ids]);
    }
    const byOrder = {};
    for (const it of items) (byOrder[it.order_id] = byOrder[it.order_id] || []).push(it);

    const [[soldOutRow]] = await db.query('SELECT COUNT(*) AS count FROM items WHERE is_active = 1 AND sold_out_today = 1');
    const [[unavailCatRow]] = await db.query('SELECT COUNT(*) AS count FROM item_categories WHERE is_active = 1 AND unavailable_today = 1');
    const soldOutCount = Number(soldOutRow?.count || 0);
    const unavailCatCount = Number(unavailCatRow?.count || 0);

    res.json({
      branch: {
        id: branch.id,
        name: branch.name,
        phone: branch.phone,
        ...availability,
      },
      orders: orders.map((o) => ({ ...o, items: byOrder[o.id] || [] })),
      sold_out_count: soldOutCount,
      unavailable_categories_count: unavailCatCount,
      total_unavailable_count: soldOutCount + unavailCatCount,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/tablet/heartbeat', requireAuth, requirePermission(['tablet.use', 'kds.use']), async (req, res, next) => {
  try {
    const branchId = req.body.branch_id ? Number(req.body.branch_id) : (req.user.branch_id || null);
    let branch;
    if (branchId) {
      [[branch]] = await db.query('SELECT id, ordering_paused, pause_reason FROM branches WHERE id = ? LIMIT 1', [branchId]);
    } else {
      [[branch]] = await db.query('SELECT id, ordering_paused, pause_reason FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1');
    }
    if (!branch) return res.status(404).json({ error: 'Branch not found' });

    const autoResume = Number(branch.ordering_paused) === 1 && branch.pause_reason === 'Kitchen tablet offline';
    if (autoResume) {
      await db.query(
        'UPDATE branches SET last_tablet_heartbeat_at = NOW(), tablet_offline_alerted_at = NULL, ordering_paused = 0, pause_reason = NULL, pause_until = NULL WHERE id = ?',
        [branch.id]
      );
      invalidateBranchCache();
      sse.broadcast('branch.updated', { id: branch.id, ordering_paused: false, pause_reason: null });
    } else {
      await db.query(
        'UPDATE branches SET last_tablet_heartbeat_at = NOW(), tablet_offline_alerted_at = NULL WHERE id = ?',
        [branch.id]
      );
    }

    res.json({ ok: true, branch_id: branch.id, auto_resumed: autoResume, server_time: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/branches/:id/operations', requireAuth, requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[existing]] = await db.query('SELECT * FROM branches WHERE id = ? LIMIT 1', [id]);
    if (!existing) return res.status(404).json({ error: 'Branch not found' });

    const sets = [];
    const vals = [];

    if (req.body.ordering_paused !== undefined) {
      const paused = req.body.ordering_paused ? 1 : 0;
      sets.push('ordering_paused = ?');
      vals.push(paused);
      if (!paused) {
        sets.push('pause_until = NULL', 'pause_reason = NULL');
      } else {
        const mins = parseInt(req.body.pause_minutes || '0', 10);
        if (Number.isFinite(mins) && mins > 0) {
          sets.push('pause_until = DATE_ADD(NOW(), INTERVAL ? MINUTE)');
          vals.push(Math.min(1440, mins));
        } else {
          sets.push('pause_until = NULL');
        }
        const reason = String(req.body.pause_reason || 'Kitchen temporarily paused').trim().slice(0, 250);
        sets.push('pause_reason = ?');
        vals.push(reason);
      }
    }
    if (req.body.busy_extra_minutes !== undefined) {
      sets.push('busy_extra_minutes = ?');
      vals.push(Math.max(0, Math.min(120, parseInt(req.body.busy_extra_minutes, 10) || 0)));
    }
    if (req.body.default_prep_minutes !== undefined) {
      sets.push('default_prep_minutes = ?');
      vals.push(Math.max(5, Math.min(180, parseInt(req.body.default_prep_minutes, 10) || 20)));
    }

    if (sets.length) {
      vals.push(id);
      await db.query(`UPDATE branches SET ${sets.join(', ')} WHERE id = ?`, vals);
      invalidateBranchCache();
    }

    const [[updated]] = await db.query('SELECT * FROM branches WHERE id = ? LIMIT 1', [id]);
    const site = await getSiteSettings();
    const availability = await getBranchAvailability(updated, site, db);
    sse.broadcast('branch.updated', { id, ...availability });
    res.json({ ok: true, availability });
  } catch (err) {
    next(err);
  }
});

// Quick 86 / Unavailable Items & Categories Manager
router.get('/admin/items/quick-86', requireAuth, requirePermission(['orders.view', 'tablet.use', 'tablet.quick86', 'menu.manage']), async (_req, res, next) => {
  try {
    const [categories] = await db.query(
      `SELECT c.id, c.slug, c.unavailable_today, c.unavailable_since,
              COALESCE(ct.name, c.slug) AS name,
              COUNT(i.id) AS item_count
       FROM item_categories c
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
       LEFT JOIN items i ON i.category_id = c.id AND i.is_active = 1
       WHERE c.is_active = 1
       GROUP BY c.id
       ORDER BY c.unavailable_today DESC, c.sort_order ASC, name ASC`
    );
    const [items] = await db.query(
      `SELECT i.id, i.category_id, i.price, i.sold_out_today, i.sold_out_since, i.is_active,
              COALESCE(it.name, i.slug) AS name,
              COALESCE(ct.name, c.slug) AS category_name,
              c.unavailable_today AS category_unavailable
       FROM items i
       JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
       WHERE i.is_active = 1
       ORDER BY i.sold_out_today DESC, c.sort_order ASC, name ASC`
    );
    res.json({
      categories: categories.map((c) => ({ ...c, unavailable_today: Boolean(Number(c.unavailable_today)), item_count: Number(c.item_count || 0) })),
      items: items.map((x) => ({
        ...x,
        sold_out_today: Boolean(Number(x.sold_out_today)),
        category_unavailable: Boolean(Number(x.category_unavailable)),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/items/:id/sold-out', requireAuth, requirePermission(['orders.manage', 'tablet.quick86', 'menu.manage']), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[item]] = await db.query('SELECT id, sold_out_today FROM items WHERE id = ? LIMIT 1', [id]);
    if (!item) return res.status(404).json({ error: 'Item not found' });

    const nextSoldOut = req.body.sold_out_today !== undefined
      ? (req.body.sold_out_today ? 1 : 0)
      : (Number(item.sold_out_today) ? 0 : 1);
    await db.query(
      'UPDATE items SET sold_out_today = ?, sold_out_since = ? WHERE id = ?',
      [nextSoldOut, nextSoldOut ? new Date() : null, id]
    );
    sse.broadcast('menu.updated', { item_id: id, sold_out_today: Boolean(nextSoldOut) });
    res.json({ ok: true, id, sold_out_today: Boolean(nextSoldOut) });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/categories/:id/unavailable', requireAuth, requirePermission(['orders.manage', 'tablet.quick86', 'menu.manage']), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[cat]] = await db.query('SELECT id, unavailable_today FROM item_categories WHERE id = ? LIMIT 1', [id]);
    if (!cat) return res.status(404).json({ error: 'Category not found' });

    const nextUnavail = req.body.unavailable_today !== undefined
      ? (req.body.unavailable_today ? 1 : 0)
      : (Number(cat.unavailable_today) ? 0 : 1);
    await db.query(
      'UPDATE item_categories SET unavailable_today = ?, unavailable_since = ? WHERE id = ?',
      [nextUnavail, nextUnavail ? new Date() : null, id]
    );
    sse.broadcast('menu.updated', { category_id: id, unavailable_today: Boolean(nextUnavail) });
    res.json({ ok: true, id, unavailable_today: Boolean(nextUnavail) });
  } catch (err) {
    next(err);
  }
});

// =================== ADMIN UPSELLS ("GOES WELL WITH") ===================

router.get('/admin/upsells', requireAuth, requirePermission('offers.manage'), async (_req, res, next) => {
  try {
    const [upsells] = await db.query(
      `SELECT u.*,
              COALESCE(sit.name, si.slug) AS source_item_name,
              COALESCE(sct.name, sc.slug) AS source_category_name,
              COALESCE(uit.name, ui.slug) AS upsell_item_name,
              ui.price AS upsell_item_price
       FROM item_upsells u
       JOIN items ui ON ui.id = u.upsell_item_id
       LEFT JOIN item_translations uit ON uit.item_id = ui.id AND uit.language_code = 'en'
       LEFT JOIN items si ON si.id = u.source_item_id
       LEFT JOIN item_translations sit ON sit.item_id = si.id AND sit.language_code = 'en'
       LEFT JOIN item_categories sc ON sc.id = u.source_category_id
       LEFT JOIN item_category_translations sct ON sct.category_id = sc.id AND sct.language_code = 'en'
       ORDER BY u.sort_order ASC, u.id DESC`
    );
    res.json({ upsells });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/upsells', requireAuth, requirePermission('offers.manage'), async (req, res, next) => {
  try {
    const upsellItemId = Number(req.body.upsell_item_id);
    if (!upsellItemId) return res.status(400).json({ error: 'Upsell item is required' });
    const sourceItemId = req.body.source_item_id ? Number(req.body.source_item_id) : null;
    const sourceCategoryId = req.body.source_category_id ? Number(req.body.source_category_id) : null;
    const [r] = await db.query(
      'INSERT INTO item_upsells (source_item_id, source_category_id, upsell_item_id, sort_order, is_active) VALUES (?, ?, ?, ?, 1)',
      [sourceItemId, sourceCategoryId, upsellItemId, Number(req.body.sort_order || 0)]
    );
    res.status(201).json({ ok: true, id: r.insertId });
  } catch (err) {
    next(err);
  }
});

router.delete('/admin/upsells/:id', requireAuth, requirePermission('offers.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM item_upsells WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// =================== PHASE 4: Z-REPORT ===================

router.get('/admin/reports/z-report', requireAuth, requirePermission('reports.view'), async (req, res, next) => {
  try {
    const dateStr = req.query.date || new Date().toISOString().slice(0, 10);
    const branchId = req.query.branch_id ? Number(req.query.branch_id) : null;
    const report = await generateZReport(dateStr, branchId);
    res.json({ report, text: formatZReportText(report) });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/reports/z-report/send', requireAuth, requirePermission('reports.view'), async (req, res, next) => {
  try {
    const dateStr = req.body?.date || new Date().toISOString().slice(0, 10);
    const result = await sendNightlyZReports(dateStr);
    res.json({ ok: true, recipients: result.recipients, date: result.report.date });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
