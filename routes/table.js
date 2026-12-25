const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { calculateOrderTotals, generateOrderNumber, generateKitchenToken } = require('../utils/pricing');
const { getEvaluationClock, resolveEffectiveItemPrice } = require('../services/daypartPricing');
const sse = require('../services/sseService');

const router = express.Router();

const tableOrderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many table orders submitted. Please wait a few minutes.' },
});

// Place a QR dining table order
router.post('/:slug/order', tableOrderLimiter, async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const [[table]] = await db.query(
      'SELECT * FROM dining_tables WHERE slug = ? AND is_active = 1 LIMIT 1',
      [req.params.slug]
    );
    if (!table) return res.status(404).json({ error: 'Dining table not found' });

    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    if (!rawItems.length) return res.status(400).json({ error: 'Cart is empty' });

    const itemIds = [...new Set(rawItems.map((i) => Number(i.item_id)).filter(Boolean))];
    if (!itemIds.length) return res.status(400).json({ error: 'Invalid cart items' });

    const [[branch]] = await db.query('SELECT timezone FROM branches WHERE id = ? LIMIT 1', [table.branch_id]);
    const pricingClock = getEvaluationClock(null, branch?.timezone || 'America/Toronto');

    const [dbItems] = await db.query(
      `SELECT i.id, i.special_price, COALESCE(bi.price_override, i.price) AS effective_price,
              COALESCE(it.name, i.slug) AS name,
              t.rate AS tax_rate, t.type AS tax_type,
              c.schedule_enabled, c.schedule_mode, c.schedule_days, c.schedule_start, c.schedule_end,
              c.schedule_discount_type, c.schedule_discount_value, c.schedule_label
       FROM items i
       JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1 AND c.unavailable_today = 0
       LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.is_active = 1
       WHERE i.id IN (?) AND i.is_active = 1 AND i.sold_out_today = 0 AND (bi.is_available IS NULL OR bi.is_available = 1)`,
      [table.branch_id, itemIds]
    );
    const map = new Map(dbItems.map((i) => [i.id, i]));
    const lines = rawItems
      .map((ri) => {
        const d = map.get(Number(ri.item_id));
        if (!d) return null;
        const resolved = resolveEffectiveItemPrice(d, d, pricingClock);
        return {
          item_id: d.id,
          item_name: d.name,
          quantity: Math.max(1, parseInt(ri.qty || 1, 10)),
          unit_price: resolved.price,
          tax_rate: d.tax_rate || 0,
          tax_type: d.tax_type || 'percentage',
          instructions: ri.notes || null,
        };
      })
      .filter(Boolean);

    if (!lines.length) return res.status(400).json({ error: 'No valid items' });

    const totals = calculateOrderTotals(lines, null, 0);
    const orderNumber = generateOrderNumber();
    const token = generateKitchenToken();

    await conn.beginTransaction();
    const [r] = await conn.query(
      `INSERT INTO orders
        (order_number, token, branch_id, dining_table_id, order_type, source, status, payment_status, payment_method,
         customer_name, subtotal, discount_total, tax_total, total, notes)
       VALUES (?, ?, ?, ?, 'dine_in', 'table_qr', 'pending', 'unpaid', 'cash', ?, ?, ?, ?, ?, ?)`,
      [orderNumber, token, table.branch_id, table.id, `Table ${table.name}`, totals.subtotal, totals.discount_total, totals.tax_total, totals.total, req.body.notes || null]
    );
    const orderId = r.insertId;
    for (const line of totals.items) {
      await conn.query(
        `INSERT INTO order_items (order_id, item_id, item_name, quantity, unit_price, tax_amount, line_total, instructions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, line.item_id, line.item_name, line.quantity, line.unit_price, line.tax_amount, line.line_total, line.instructions]
      );
    }
    await conn.commit();

    sse.broadcast('order.created', { id: orderId, order_number: orderNumber, token, branch_id: table.branch_id, order_type: 'dine_in', status: 'pending', total: totals.total });
    res.status(201).json({ order: { id: orderId, order_number: orderNumber, token, ...totals }, tracking_url: `/order/${orderNumber}` });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
