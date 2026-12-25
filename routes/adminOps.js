const express = require('express');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { sanitizeCmsHtml } = require('../config/security');
const { slugify } = require('../utils/slug');
const { normalizePhone } = require('../utils/phone');
const { calculateOrderTotals, generateOrderNumber, generateKitchenToken } = require('../utils/pricing');
const sse = require('../services/sseService');
const { getSiteSettings, saveSiteSettings } = require('../services/settingsService');
const { sendSms } = require('../services/notificationService');
const { queueOrderPrintJobs } = require('../services/printerService');

const { logAudit } = require('../services/auditService');
const router = express.Router();
router.use(requireAuth);

const VALID_STATUSES = ['pending', 'accepted', 'preparing', 'ready', 'completed', 'canceled', 'rejected'];
const VALID_PAYMENT_STATUSES = ['unpaid', 'paid', 'refunded'];

function scopedBranchId(req) {
  if (req.user.is_god_admin || req.user.role_name === 'admin') {
    return req.query.branch_id ? Number(req.query.branch_id) : null;
  }
  return req.user.branch_id || null;
}

function canAccessBranch(req, targetBranchId) {
  if (req.user.is_god_admin || req.user.role_name === 'admin') return true;
  if (!req.user.branch_id) return true;
  return Number(req.user.branch_id) === Number(targetBranchId);
}

// --- Orders Management ---
router.get('/orders/:id', requirePermission('orders.view'), async (req, res, next) => {
  try {
    const [[order]] = await db.query(
      `SELECT o.*, b.name AS branch_name FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ? LIMIT 1`,
      [Number(req.params.id)]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!canAccessBranch(req, order.branch_id)) return res.status(403).json({ error: 'Access denied for this branch' });
    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    const [transactions] = await db.query('SELECT * FROM transactions WHERE order_id = ? ORDER BY created_at DESC', [order.id]);
    res.json({ order: { ...order, items, transactions } });
  } catch (err) {
    next(err);
  }
});

router.patch('/orders/:id/status', requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.body.status || '');
    if (!VALID_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid order status' });

    const [[order]] = await db.query(
      'SELECT o.*, b.name AS branch_name FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ?',
      [id]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!canAccessBranch(req, order.branch_id)) return res.status(403).json({ error: 'Access denied for this branch' });

    const site = await getSiteSettings();
    const prepMinutesRaw = req.body.prep_minutes !== undefined ? parseInt(req.body.prep_minutes, 10) : null;
    const prepMinutes = Number.isFinite(prepMinutesRaw) && prepMinutesRaw > 0 ? Math.min(240, prepMinutesRaw) : null;
    let estimatedReadyAt = order.estimated_ready_at;

    if (status === 'accepted' && prepMinutes) {
      estimatedReadyAt = new Date(Date.now() + prepMinutes * 60 * 1000);
      await db.query('UPDATE orders SET status = ?, prep_minutes = ?, estimated_ready_at = ? WHERE id = ?', [status, prepMinutes, estimatedReadyAt, id]);
    } else if (status === 'ready') {
      await db.query('UPDATE orders SET status = ?, ready_at = COALESCE(ready_at, NOW()) WHERE id = ?', [status, id]);
    } else if (status === 'completed') {
      await db.query('UPDATE orders SET status = ?, completed_at = COALESCE(completed_at, NOW()) WHERE id = ?', [status, id]);
    } else {
      await db.query('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
    }

    // Award loyalty points on completion when paid & not yet awarded
    if (status === 'completed' && order.payment_status === 'paid' && order.user_id && Number(order.loyalty_points_earned || 0) === 0 && site.loyalty_enabled !== '0') {
      const rate = Math.max(0, Number(site.loyalty_points_per_dollar || 10));
      const earnPts = Math.floor(Math.max(0, Number(order.subtotal || 0) - Number(order.discount_total || 0) - Number(order.loyalty_discount || 0)) * rate);
      if (earnPts > 0) {
        await db.query('UPDATE orders SET loyalty_points_earned = ? WHERE id = ?', [earnPts, id]);
        await db.query('UPDATE users SET loyalty_points = loyalty_points + ? WHERE id = ?', [earnPts, order.user_id]);
        await db.query(
          "INSERT INTO loyalty_transactions (user_id, order_id, type, points, note) VALUES (?, ?, 'earn', ?, ?)",
          [order.user_id, id, earnPts, `Order ${order.order_number}`]
        ).catch(() => {});
      }
    }

    if (status === 'accepted') {
      queueOrderPrintJobs(id, 'accepted');
    }

    // Customer SMS status updates
    if (site.customer_sms_updates !== '0' && order.customer_phone) {
      if (status === 'accepted') {
        const etaText = prepMinutes ? ` Ready in approx ${prepMinutes} min.` : '';
        sendSms(order.customer_phone, `${order.branch_name}: Order ${order.order_number} (#${order.token}) accepted!${etaText}`);
      } else if (status === 'ready') {
        sendSms(order.customer_phone, `${order.branch_name}: Your order ${order.order_number} (#${order.token}) is READY FOR PICKUP!`);
      } else if (status === 'rejected') {
        const reason = req.body.reject_reason ? ` Reason: ${String(req.body.reject_reason).trim()}.` : '';
        sendSms(order.customer_phone, `${order.branch_name}: Sorry, we could not accept order ${order.order_number}.${reason}`);
      }
    }

    const payload = {
      id,
      order_number: order.order_number,
      token: order.token,
      branch_id: order.branch_id,
      status,
      payment_status: order.payment_status,
      prep_minutes: prepMinutes || order.prep_minutes || null,
      estimated_ready_at: estimatedReadyAt ? new Date(estimatedReadyAt).toISOString() : null,
    };
    sse.broadcast('order.updated', payload);
    res.json({ order: payload });
  } catch (err) {
    next(err);
  }
});

router.patch('/orders/:id/payment-status', requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const paymentStatus = String(req.body.payment_status || '');
    if (!VALID_PAYMENT_STATUSES.includes(paymentStatus)) return res.status(400).json({ error: 'Invalid payment status' });

    const [[order]] = await db.query('SELECT * FROM orders WHERE id = ?', [id]);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!canAccessBranch(req, order.branch_id)) return res.status(403).json({ error: 'Access denied for this branch' });

    await db.query('UPDATE orders SET payment_status = ? WHERE id = ?', [paymentStatus, id]);
    if (paymentStatus === 'paid') {
      await db.query(
        `INSERT INTO transactions (order_id, payment_method, amount, currency, status) VALUES (?, ?, ?, 'CAD', 'succeeded')`,
        [id, order.payment_method, order.total]
      );
    }
    const payload = { id, order_number: order.order_number, branch_id: order.branch_id, status: order.status, payment_status: paymentStatus };
    sse.broadcast('order.updated', payload);
    res.json({ order: payload });
  } catch (err) {
    next(err);
  }
});

// 1-Click Full or Partial Stripe Refund (row-locked with FOR UPDATE to prevent double-click race)
router.post('/orders/:id/refund', requirePermission(['orders.payment', 'orders.manage']), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const { getStripeClient } = require('../services/paymentService');
    const id = Number(req.params.id);
    await conn.beginTransaction();
    const [[order]] = await conn.query('SELECT * FROM orders WHERE id = ? LIMIT 1 FOR UPDATE', [id]);
    if (!order) {
      await conn.rollback();
      return res.status(404).json({ error: 'Order not found' });
    }
    if (!canAccessBranch(req, order.branch_id)) {
      await conn.rollback();
      return res.status(403).json({ error: 'Access denied for this branch' });
    }
    if (order.payment_method !== 'stripe' || order.payment_status === 'unpaid') {
      await conn.rollback();
      return res.status(400).json({ error: 'Only paid Stripe card orders can be refunded via Stripe.' });
    }

    const alreadyRefunded = Number(order.refunded_amount || 0);
    const maxRefundable = Math.max(0, Number((Number(order.total || 0) - alreadyRefunded).toFixed(2)));
    if (maxRefundable <= 0) {
      await conn.rollback();
      return res.status(400).json({ error: 'This order has already been fully refunded.' });
    }

    const reqAmt = req.body.amount !== undefined && req.body.amount !== '' ? Number(req.body.amount) : maxRefundable;
    if (!Number.isFinite(reqAmt) || reqAmt <= 0 || reqAmt > maxRefundable + 0.001) {
      await conn.rollback();
      return res.status(400).json({ error: `Refund amount must be between $0.01 and $${maxRefundable.toFixed(2)}.` });
    }
    const refundDollars = Number(Math.min(maxRefundable, reqAmt).toFixed(2));
    const refundCents = Math.round(refundDollars * 100);
    const reason = String(req.body.reason || '').trim().slice(0, 255);

    const stripe = getStripeClient();
    if (!stripe) {
      await conn.rollback();
      return res.status(503).json({ error: 'STRIPE_SECRET_KEY is not configured.' });
    }

    const [[tx]] = await conn.query(
      "SELECT * FROM transactions WHERE order_id = ? AND payment_method = 'stripe' ORDER BY id DESC LIMIT 1",
      [id]
    );
    if (!tx || !tx.provider_ref) {
      await conn.rollback();
      return res.status(400).json({ error: 'No Stripe checkout session found for this order.' });
    }

    const stripeOpts = order.stripe_connect_account_id ? { stripeAccount: order.stripe_connect_account_id } : undefined;
    const session = stripeOpts
      ? await stripe.checkout.sessions.retrieve(tx.provider_ref, stripeOpts)
      : await stripe.checkout.sessions.retrieve(tx.provider_ref);
    const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    if (!paymentIntentId) {
      await conn.rollback();
      return res.status(400).json({ error: 'Stripe payment_intent not found for this session.' });
    }

    const refundParams = {
      payment_intent: paymentIntentId,
      amount: refundCents,
      metadata: { order_number: order.order_number, reason: reason || 'Admin refund' },
    };
    const refund = stripeOpts
      ? await stripe.refunds.create(refundParams, stripeOpts)
      : await stripe.refunds.create(refundParams);

    const newRefundedTotal = Number((alreadyRefunded + refundDollars).toFixed(2));
    const isFullRefund = newRefundedTotal >= Number(order.total || 0) - 0.01;
    const nextPayStatus = isFullRefund ? 'refunded' : order.payment_status;

    await conn.query(
      'UPDATE orders SET refunded_amount = ?, refund_reason = ?, refunded_at = NOW(), payment_status = ? WHERE id = ?',
      [newRefundedTotal, reason || order.refund_reason || null, nextPayStatus, id]
    );
    await conn.query(
      `INSERT INTO transactions (order_id, payment_method, provider_ref, amount, currency, status, raw_payload)
       VALUES (?, 'stripe_refund', ?, ?, ?, 'succeeded', ?)`,
      [id, refund.id, -refundDollars, tx.currency || 'USD', JSON.stringify(refund)]
    );
    await conn.commit();

    const payload = { id, order_number: order.order_number, branch_id: order.branch_id, status: order.status, payment_status: nextPayStatus };
    sse.broadcast('order.updated', payload);
    await logAudit(req, {
      action: 'order.refund',
      target_type: 'order',
      target_id: order.order_number,
      summary: `Refunded $${refundDollars.toFixed(2)} on ${order.order_number}${reason ? ' (' + reason + ')' : ''}`,
    });
    res.json({ ok: true, refund_id: refund.id, refunded_amount: newRefundedTotal, payment_status: nextPayStatus });
  } catch (err) {
    await conn.rollback().catch(() => {});
    res.status(400).json({ error: err.message || 'Stripe refund failed' });
  } finally {
    conn.release();
  }
});

// Mark unpaid cash order as No-Show & block phone from future cash orders
router.post('/orders/:id/no-show', requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[order]] = await db.query('SELECT * FROM orders WHERE id = ?', [id]);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!canAccessBranch(req, order.branch_id)) return res.status(403).json({ error: 'Access denied for this branch' });

    const newStatus = order.status === 'completed' || order.status === 'canceled' ? order.status : 'canceled';
    if (newStatus !== order.status) {
      await db.query('UPDATE orders SET status = ? WHERE id = ?', [newStatus, id]);
    }

    const phone = normalizePhone(order.customer_phone);
    if (phone) {
      await db.query(
        'INSERT IGNORE INTO blocked_phones (phone, reason, blocked_by) VALUES (?, ?, ?)',
        [phone, `No-show on ${order.order_number}`, req.user.id]
      );
    }
    if (order.user_id) {
      await db.query('UPDATE users SET cash_blocked = 1, no_show_count = no_show_count + 1 WHERE id = ?', [order.user_id]);
    }

    const payload = { id, order_number: order.order_number, token: order.token, branch_id: order.branch_id, status: newStatus, payment_status: order.payment_status };
    sse.broadcast('order.updated', payload);
    res.json({ ok: true, blocked_phone: phone, order: payload });
  } catch (err) {
    next(err);
  }
});

// --- Blocked Phones (No-Show Cash Blocking) ---
router.get('/blocked-phones', requirePermission('orders.manage'), async (_req, res, next) => {
  try {
    const [phones] = await db.query(
      `SELECT bp.*, u.name AS blocked_by_name
       FROM blocked_phones bp
       LEFT JOIN users u ON u.id = bp.blocked_by
       ORDER BY bp.id DESC`
    );
    res.json({ phones });
  } catch (err) {
    next(err);
  }
});

router.delete('/blocked-phones/:id', requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[row]] = await db.query('SELECT * FROM blocked_phones WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ error: 'Blocked phone not found' });

    await db.query('DELETE FROM blocked_phones WHERE id = ?', [id]);
    await db.query('UPDATE users SET cash_blocked = 0 WHERE phone = ?', [row.phone]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- Recent Notification Logs (Test OTP Viewer) ---
router.get('/notification-logs', requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [logs] = await db.query('SELECT * FROM notification_logs ORDER BY id DESC LIMIT 25');
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// --- KDS & OSS ---
router.get('/kds/orders', requirePermission('kds.use'), async (req, res, next) => {
  try {
    const branchId = scopedBranchId(req);
    const params = [];
    let sql = `SELECT o.*, b.name AS branch_name FROM orders o JOIN branches b ON b.id = o.branch_id
               WHERE o.status IN ('pending', 'accepted', 'preparing')`;
    if (branchId) { sql += ' AND o.branch_id = ?'; params.push(branchId); }
    sql += ' ORDER BY o.created_at ASC LIMIT 80';

    const [orders] = await db.query(sql, params);
    const orderIds = orders.map((o) => o.id);
    let items = [];
    if (orderIds.length) {
      [items] = await db.query('SELECT * FROM order_items WHERE order_id IN (?)', [orderIds]);
    }
    const byOrder = {};
    for (const it of items) (byOrder[it.order_id] = byOrder[it.order_id] || []).push(it);
    res.json({ orders: orders.map((o) => ({ ...o, items: byOrder[o.id] || [] })) });
  } catch (err) {
    next(err);
  }
});

router.get('/oss/orders', requirePermission('oss.view'), async (req, res, next) => {
  try {
    const { getSiteSettings } = require('../services/settingsService');
    const site = await getSiteSettings();
    const leftStatuses = [];
    if (site.oss_show_pending === '1') leftStatuses.push('pending');
    if (site.oss_show_accepted !== '0') leftStatuses.push('accepted');
    if (site.oss_show_preparing !== '0') leftStatuses.push('preparing');
    const queryStatuses = [...leftStatuses, 'ready'];

    const branchId = scopedBranchId(req);
    const params = [queryStatuses];
    let sql = `SELECT id, order_number, token, status, customer_name, order_type, prep_minutes, estimated_ready_at, ready_at, customer_arrived_at, arrival_note, created_at, updated_at
               FROM orders WHERE status IN (?)`;
    if (branchId) { sql += ' AND branch_id = ?'; params.push(branchId); }
    sql += ' ORDER BY created_at ASC LIMIT 60';
    const [orders] = await db.query(sql, params);

    const orderIds = orders.map((o) => o.id);
    const byOrder = {};
    if (orderIds.length) {
      const [items] = await db.query(
        'SELECT id, order_id, item_name, quantity, variations_json, extras_json, instructions FROM order_items WHERE order_id IN (?) ORDER BY id ASC',
        [orderIds]
      );
      for (const it of items) {
        (byOrder[it.order_id] = byOrder[it.order_id] || []).push(it);
      }
    }

    const enriched = orders.map((o) => {
      const list = byOrder[o.id] || [];
      const totalItems = list.reduce((sum, it) => sum + Math.max(1, Number(it.quantity || 1)), 0);
      return { ...o, items: list, total_items: totalItems };
    });

    let branch = null;
    if (branchId) {
      [[branch]] = await db.query(
        'SELECT id, name, ordering_paused, pause_until, pause_reason FROM branches WHERE id = ? LIMIT 1',
        [branchId]
      );
    } else {
      [[branch]] = await db.query(
        'SELECT id, name, ordering_paused, pause_until, pause_reason FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC LIMIT 1'
      );
    }

    let isPaused = Boolean(branch && Number(branch.ordering_paused));
    if (isPaused && branch.pause_until && new Date(branch.pause_until).getTime() <= Date.now()) {
      isPaused = false;
    }

    res.json({
      branch: branch ? {
        id: branch.id,
        name: branch.name,
        ordering_paused: isPaused,
        pause_until: isPaused ? branch.pause_until : null,
        pause_reason: isPaused ? (branch.pause_reason || '') : '',
      } : null,
      ready_pickup_alert_minutes: Number(site.ready_pickup_alert_minutes ?? 30),
      preparing: enriched.filter((o) => leftStatuses.includes(o.status)),
      ready: enriched.filter((o) => o.status === 'ready'),
    });
  } catch (err) {
    next(err);
  }
});

// --- POS Order Creation ---
router.post('/pos/orders', requirePermission('pos.use'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const branchId = Number(req.body.branch_id || req.user.branch_id);
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    if (!branchId || !rawItems.length) return res.status(400).json({ error: 'Branch and items required' });

    const itemIds = [...new Set(rawItems.map((i) => Number(i.item_id)).filter(Boolean))];
    const [dbItems] = await db.query(
      `SELECT i.id, COALESCE(bi.price_override, i.price) AS effective_price, COALESCE(it.name, i.slug) AS name,
              t.rate AS tax_rate, t.type AS tax_type
       FROM items i
       LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.is_active = 1
       WHERE i.id IN (?)`,
      [branchId, itemIds]
    );
    const itemMap = new Map(dbItems.map((i) => [i.id, i]));
    const pricedLines = [];
    for (const ri of rawItems) {
      const d = itemMap.get(Number(ri.item_id));
      if (!d) continue;
      pricedLines.push({
        item_id: d.id,
        item_name: d.name,
        quantity: Math.max(1, parseInt(ri.qty || 1, 10)),
        unit_price: Number(d.effective_price),
        tax_rate: d.tax_rate || 0,
        tax_type: d.tax_type || 'percentage',
        variations_json: null,
        extras_json: null,
        instructions: ri.notes || null,
      });
    }
    if (!pricedLines.length) return res.status(400).json({ error: 'No valid items' });

    const totals = calculateOrderTotals(pricedLines, null, 0);
    const orderNumber = generateOrderNumber();
    const token = generateKitchenToken();
    const paymentMethod = String(req.body.payment_method || 'cash');
    const paymentStatus = req.body.mark_paid === false ? 'unpaid' : 'paid';
    const orderType = req.body.order_type === 'dine_in' ? 'dine_in' : 'pos';

    await conn.beginTransaction();
    const [resOrder] = await conn.query(
      `INSERT INTO orders
        (order_number, token, branch_id, user_id, order_type, source, status, payment_status, payment_method,
         customer_name, customer_phone, subtotal, discount_total, tax_total, total, notes)
       VALUES (?, ?, ?, ?, ?, 'pos', 'accepted', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber, token, branchId, req.user.id, orderType, paymentStatus, paymentMethod,
        req.body.customer_name || 'Walk-in', req.body.customer_phone || null,
        totals.subtotal, totals.discount_total, totals.tax_total, totals.total, req.body.notes || null,
      ]
    );
    const orderId = resOrder.insertId;
    for (const line of totals.items) {
      await conn.query(
        `INSERT INTO order_items (order_id, item_id, item_name, quantity, unit_price, tax_amount, line_total, instructions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, line.item_id, line.item_name, line.quantity, line.unit_price, line.tax_amount, line.line_total, line.instructions]
      );
    }
    if (paymentStatus === 'paid') {
      await conn.query(
        `INSERT INTO transactions (order_id, payment_method, amount, currency, status) VALUES (?, ?, ?, 'CAD', 'succeeded')`,
        [orderId, paymentMethod, totals.total]
      );
    }
    await conn.commit();

    sse.broadcast('order.created', { id: orderId, order_number: orderNumber, token, branch_id: branchId, order_type: orderType, status: 'accepted', total: totals.total });
    res.status(201).json({ order: { id: orderId, order_number: orderNumber, token, ...totals } });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// --- Dining Tables + QR Codes ---
router.get('/tables', requirePermission('tables.manage'), async (req, res, next) => {
  try {
    const branchId = scopedBranchId(req);
    const sql = branchId
      ? 'SELECT t.*, b.name AS branch_name FROM dining_tables t JOIN branches b ON b.id = t.branch_id WHERE t.branch_id = ? ORDER BY t.id ASC'
      : 'SELECT t.*, b.name AS branch_name FROM dining_tables t JOIN branches b ON b.id = t.branch_id ORDER BY t.id ASC';
    const [tables] = await db.query(sql, branchId ? [branchId] : []);
    res.json({ tables });
  } catch (err) {
    next(err);
  }
});

router.post('/tables', requirePermission('tables.manage'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const branchId = Number(req.body.branch_id);
    if (!name || !branchId) return res.status(400).json({ error: 'Name and branch required' });
    const slug = slugify(`${name}-${branchId}-${Date.now().toString(36).slice(-4)}`);
    const [r] = await db.query(
      'INSERT INTO dining_tables (branch_id, name, slug, seat_capacity, is_active) VALUES (?, ?, ?, ?, 1)',
      [branchId, name, slug, Number(req.body.seat_capacity || 4)]
    );
    res.status(201).json({ id: r.insertId, slug });
  } catch (err) {
    next(err);
  }
});

router.delete('/tables/:id', requirePermission('tables.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM dining_tables WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/tables/:id/qr', requirePermission('tables.manage'), async (req, res, next) => {
  try {
    const [[table]] = await db.query('SELECT * FROM dining_tables WHERE id = ?', [Number(req.params.id)]);
    if (!table) return res.status(404).json({ error: 'Table not found' });
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const url = `${baseUrl}/table/${table.slug}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 2, width: 240 });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

// --- Coupons CRUD ---
router.get('/coupons', requirePermission('coupons.manage'), async (_req, res, next) => {
  try {
    const [coupons] = await db.query('SELECT * FROM coupons ORDER BY id DESC');
    res.json({ coupons });
  } catch (err) {
    next(err);
  }
});

router.post('/coupons', requirePermission('coupons.manage'), async (req, res, next) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const name = String(req.body.name || code).trim();
    if (!code) return res.status(400).json({ error: 'Coupon code required' });
    const [r] = await db.query(
      `INSERT INTO coupons (branch_id, code, name, discount_type, discount_value, min_order, max_discount, starts_at, ends_at, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.body.branch_id ? Number(req.body.branch_id) : null,
        code,
        name,
        req.body.discount_type === 'fixed' ? 'fixed' : 'percentage',
        Number(req.body.discount_value || 0),
        Number(req.body.min_order || 0),
        req.body.max_discount ? Number(req.body.max_discount) : null,
        req.body.starts_at || null,
        req.body.ends_at || null,
        req.body.is_active === false ? 0 : 1,
      ]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Coupon code already exists' });
    next(err);
  }
});

router.delete('/coupons/:id', requirePermission('coupons.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM coupons WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- Users & Roles (Custom Roles & Granular Permissions CRUD) ---
router.get('/roles', requirePermission(['staff.manage', 'roles.manage']), async (_req, res, next) => {
  try {
    const { PERMISSION_CATALOG, getDisabledModulePermissions } = require('../config/permissions');
    const { getSuperAdminEmail } = require('../middleware/auth');
    const { getSiteSettings } = require('../services/settingsService');
    const site = await getSiteSettings();
    const disabledPerms = getDisabledModulePermissions(site);
    const superEmail = getSuperAdminEmail();
    const [roles] = await db.query(
      `SELECT r.id, r.name, r.label,
              COUNT(DISTINCT CASE WHEN ? = '' OR LOWER(u.email) != ? THEN u.id END) AS user_count
       FROM roles r
       LEFT JOIN users u ON u.role_id = r.id
       GROUP BY r.id
       ORDER BY r.id ASC`,
      [superEmail, superEmail]
    );
    const [rpRows] = await db.query(
      `SELECT rp.role_id, p.name AS perm_name
       FROM role_permissions rp
       JOIN permissions p ON p.id = rp.permission_id`
    );
    const permMap = new Map();
    for (const row of rpRows) {
      if (!permMap.has(row.role_id)) permMap.set(row.role_id, []);
      permMap.get(row.role_id).push(row.perm_name);
    }
    const filteredCatalog = PERMISSION_CATALOG
      .map((grp) => ({ ...grp, items: grp.items.filter((it) => !disabledPerms.has(it.name)) }))
      .filter((grp) => grp.items.length > 0);
    const enriched = roles.map((r) => ({
      ...r,
      user_count: Number(r.user_count || 0),
      permissions: (permMap.get(r.id) || []).filter((p) => !disabledPerms.has(p)),
    }));
    res.json({ roles: enriched, catalog: filteredCatalog });
  } catch (err) {
    next(err);
  }
});

router.post('/roles', requirePermission(['roles.manage', 'staff.manage']), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const { PERMISSIONS, getDisabledModulePermissions } = require('../config/permissions');
    const { getSiteSettings } = require('../services/settingsService');
    const disabledPerms = getDisabledModulePermissions(await getSiteSettings());
    const label = String(req.body.label || '').trim();
    if (!label) return res.status(400).json({ error: 'Role name is required' });
    const slug = String(req.body.name || label)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    if (!slug) return res.status(400).json({ error: 'Invalid role name' });

    const allowedSet = new Set(PERMISSIONS.filter((p) => !disabledPerms.has(p)));
    const wantedPerms = [...new Set((Array.isArray(req.body.permissions) ? req.body.permissions : []).filter((p) => allowedSet.has(p)))];

    await conn.beginTransaction();
    const [r] = await conn.query('INSERT INTO roles (name, label) VALUES (?, ?)', [slug, label]);
    const roleId = r.insertId;
    for (const pName of wantedPerms) {
      await conn.query('INSERT IGNORE INTO permissions (name) VALUES (?)', [pName]);
      const [[pRow]] = await conn.query('SELECT id FROM permissions WHERE name = ? LIMIT 1', [pName]);
      if (pRow) {
        await conn.query('INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [roleId, pRow.id]);
      }
    }
    await conn.commit();
    res.status(201).json({ id: roleId, name: slug, label, permissions: wantedPerms });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'A role with this name already exists' });
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/roles/:id', requirePermission(['roles.manage', 'staff.manage']), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const { PERMISSIONS, getDisabledModulePermissions } = require('../config/permissions');
    const { getSiteSettings } = require('../services/settingsService');
    const disabledPerms = getDisabledModulePermissions(await getSiteSettings());
    const id = Number(req.params.id);
    const [[role]] = await conn.query('SELECT * FROM roles WHERE id = ? LIMIT 1', [id]);
    if (!role) return res.status(404).json({ error: 'Role not found' });
    if (role.name === 'admin') {
      return res.status(400).json({ error: 'Super Admin role always keeps full access and cannot be restricted.' });
    }
    if (role.name === 'customer') {
      return res.status(400).json({ error: 'Customer role is for storefront accounts only and cannot be granted admin permissions.' });
    }

    const label = String(req.body.label || role.label).trim();
    const allowedSet = new Set(PERMISSIONS.filter((p) => !disabledPerms.has(p)));
    const wantedPerms = [...new Set((Array.isArray(req.body.permissions) ? req.body.permissions : []).filter((p) => allowedSet.has(p)))];

    await conn.beginTransaction();
    if (label) await conn.query('UPDATE roles SET label = ? WHERE id = ?', [label, id]);
    await conn.query('DELETE FROM role_permissions WHERE role_id = ?', [id]);
    for (const pName of wantedPerms) {
      await conn.query('INSERT IGNORE INTO permissions (name) VALUES (?)', [pName]);
      const [[pRow]] = await conn.query('SELECT id FROM permissions WHERE name = ? LIMIT 1', [pName]);
      if (pRow) {
        await conn.query('INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [id, pRow.id]);
      }
    }
    await conn.commit();
    res.json({ ok: true, id, label, permissions: wantedPerms });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.delete('/roles/:id', requirePermission(['roles.manage', 'staff.manage']), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[role]] = await db.query('SELECT * FROM roles WHERE id = ? LIMIT 1', [id]);
    if (!role) return res.status(404).json({ error: 'Role not found' });
    if (['admin', 'customer'].includes(role.name)) {
      return res.status(400).json({ error: 'System roles (Admin / Customer) cannot be deleted.' });
    }
    const [[cnt]] = await db.query('SELECT COUNT(*) AS c FROM users WHERE role_id = ?', [id]);
    if (Number(cnt?.c || 0) > 0) {
      return res.status(400).json({ error: `Cannot delete role while ${cnt.c} user(s) are assigned to it. Reassign those users first.` });
    }
    await db.query('DELETE FROM role_permissions WHERE role_id = ?', [id]);
    await db.query('DELETE FROM roles WHERE id = ?', [id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/users', requirePermission('staff.manage'), async (_req, res, next) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    const superEmail = getSuperAdminEmail();
    const [users] = await db.query(
      `SELECT u.id, u.role_id, u.name, u.email, u.phone, u.phone_verified_at, u.balance, u.cash_blocked, u.no_show_count,
              u.branch_id, u.is_active, u.created_at,
              r.name AS role_name, r.label AS role_label, b.name AS branch_name,
              COALESCE(os.total_orders, 0) AS total_orders,
              COALESCE(os.total_spent, 0) AS total_spent,
              os.last_order_at
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN branches b ON b.id = u.branch_id
       LEFT JOIN (
         SELECT user_id,
                COUNT(*) AS total_orders,
                COALESCE(SUM(total), 0) AS total_spent,
                MAX(created_at) AS last_order_at
         FROM orders
         WHERE user_id IS NOT NULL AND status NOT IN ('canceled', 'rejected')
         GROUP BY user_id
       ) os ON os.user_id = u.id
       WHERE (? = '' OR LOWER(u.email) != ?)
       ORDER BY u.id DESC LIMIT 200`,
      [superEmail, superEmail]
    );
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

// Customer Order History & Spend Summary for Admin Customer Profile Modal
router.get('/users/:id/orders', requirePermission(['staff.manage', 'customers.view']), async (req, res, next) => {
  try {
    const userId = Number(req.params.id);
    const [[summary]] = await db.query(
      `SELECT COUNT(*) AS total_orders,
              COALESCE(SUM(total), 0) AS total_spent,
              MAX(created_at) AS last_order_at
       FROM orders
       WHERE user_id = ? AND status NOT IN ('canceled', 'rejected')`,
      [userId]
    );
    const [orders] = await db.query(
      `SELECT o.id, o.order_number, o.token, o.status, o.payment_method, o.payment_status,
              o.total, o.created_at, b.name AS branch_name
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC LIMIT 50`,
      [userId]
    );

    if (orders.length) {
      const ids = orders.map((o) => o.id);
      const [allItems] = await db.query(
        'SELECT order_id, item_name, quantity, line_total FROM order_items WHERE order_id IN (?) ORDER BY id ASC',
        [ids]
      );
      const byOrder = new Map();
      for (const it of allItems) {
        if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []);
        byOrder.get(it.order_id).push({
          item_name: it.item_name,
          quantity: Number(it.quantity || 1),
          line_total: Number(it.line_total || 0),
        });
      }
      for (const o of orders) o.items = byOrder.get(o.id) || [];
    }

    const totalOrders = Number(summary?.total_orders || 0);
    const totalSpent = Number(summary?.total_spent || 0);
    res.json({
      summary: {
        total_orders: totalOrders,
        total_spent: totalSpent,
        avg_order: totalOrders > 0 ? Number((totalSpent / totalOrders).toFixed(2)) : 0,
        last_order_at: summary?.last_order_at || null,
      },
      orders,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', requirePermission('staff.manage'), async (req, res, next) => {
  try {
    const { isGodAdminEmail } = require('../middleware/auth');
    const id = Number(req.params.id);
    const [[existing]] = await db.query(
      `SELECT u.id, u.email, u.role_id, u.branch_id, r.name AS role_name
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? LIMIT 1`,
      [id]
    );
    if (!existing) return res.status(404).json({ error: 'User not found' });
    if (isGodAdminEmail(existing.email)) {
      return res.status(403).json({ error: 'System owner account cannot be modified' });
    }
    const callerIsAdmin = Boolean(req.user.is_god_admin || req.user.role_name === 'admin');
    if (!callerIsAdmin) {
      if (existing.role_name === 'admin') {
        return res.status(403).json({ error: 'Only an Administrator can modify an Admin account' });
      }
      if (req.user.branch_id && existing.branch_id && Number(existing.branch_id) !== Number(req.user.branch_id)) {
        return res.status(403).json({ error: 'Cannot modify staff from another branch' });
      }
    }

    const sets = [];
    const params = [];
    if (req.body.name !== undefined && String(req.body.name).trim()) {
      sets.push('name = ?');
      params.push(String(req.body.name).trim());
    }
    if (req.body.email !== undefined && String(req.body.email).trim()) {
      const nextEmail = String(req.body.email).trim().toLowerCase();
      if (isGodAdminEmail(nextEmail)) {
        return res.status(403).json({ error: 'This email is reserved for the System Owner' });
      }
      sets.push('email = ?');
      params.push(nextEmail);
    }
    if (req.body.phone !== undefined) {
      sets.push('phone = ?');
      params.push(String(req.body.phone || '').trim() || null);
    }
    if (req.body.role_id !== undefined && Number(req.body.role_id) > 0) {
      const targetRoleId = Number(req.body.role_id);
      if (!callerIsAdmin) {
        const [[targetRole]] = await db.query('SELECT name FROM roles WHERE id = ? LIMIT 1', [targetRoleId]);
        if (!targetRole || targetRole.name === 'admin') {
          return res.status(403).json({ error: 'Only an Administrator can assign the Admin role' });
        }
      }
      sets.push('role_id = ?');
      params.push(targetRoleId);
    }
    if (req.body.branch_id !== undefined) {
      const nextBranch = req.body.branch_id ? Number(req.body.branch_id) : null;
      if (!callerIsAdmin && req.user.branch_id && nextBranch !== Number(req.user.branch_id)) {
        return res.status(403).json({ error: 'Cannot reassign staff to a different branch' });
      }
      sets.push('branch_id = ?');
      params.push(nextBranch);
    }
    if (req.body.is_active !== undefined) {
      sets.push('is_active = ?');
      params.push(req.body.is_active ? 1 : 0);
    }
    if (req.body.password !== undefined && String(req.body.password).length > 0) {
      if (String(req.body.password).length < 8) {
        return res.status(400).json({ error: 'New password must be at least 8 characters' });
      }
      const hash = await bcrypt.hash(String(req.body.password), 12);
      sets.push('password_hash = ?');
      params.push(hash);
    }
    if (!sets.length) return res.status(400).json({ error: 'No changes provided' });

    params.push(id);
    await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That email is already used by another account' });
    next(err);
  }
});

router.patch('/users/:id/cash-block', requirePermission('staff.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[user]] = await db.query('SELECT id, phone, cash_blocked FROM users WHERE id = ?', [id]);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const nextBlocked = req.body.cash_blocked !== undefined ? (req.body.cash_blocked ? 1 : 0) : (user.cash_blocked ? 0 : 1);
    await db.query('UPDATE users SET cash_blocked = ? WHERE id = ?', [nextBlocked, id]);

    const phone = normalizePhone(user.phone);
    if (phone) {
      if (nextBlocked) {
        await db.query(
          'INSERT IGNORE INTO blocked_phones (phone, reason, blocked_by) VALUES (?, ?, ?)',
          [phone, 'Blocked by admin', req.user.id]
        );
      } else {
        await db.query('DELETE FROM blocked_phones WHERE phone = ?', [phone]);
      }
    }
    res.json({ ok: true, cash_blocked: Boolean(nextBlocked) });
  } catch (err) {
    next(err);
  }
});

router.post('/users', requirePermission('staff.manage'), async (req, res, next) => {
  try {
    const { isGodAdminEmail } = require('../middleware/auth');
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const roleId = Number(req.body.role_id);
    if (!name || !email || !roleId || password.length < 8) {
      return res.status(400).json({ error: 'Name, email, role, and password (8+ chars) required' });
    }
    if (isGodAdminEmail(email)) {
      return res.status(403).json({ error: 'This email is reserved for the System Owner' });
    }
    const callerIsAdmin = Boolean(req.user.is_god_admin || req.user.role_name === 'admin');
    const [[targetRole]] = await db.query('SELECT name FROM roles WHERE id = ? LIMIT 1', [roleId]);
    if (!targetRole) return res.status(400).json({ error: 'Invalid role selected' });
    if (!callerIsAdmin && targetRole.name === 'admin') {
      return res.status(403).json({ error: 'Only an Administrator can create an Admin account' });
    }
    const assignedBranchId = callerIsAdmin
      ? (req.body.branch_id ? Number(req.body.branch_id) : null)
      : (req.user.branch_id || (req.body.branch_id ? Number(req.body.branch_id) : null));
    const hash = await bcrypt.hash(password, 12);
    const [r] = await db.query(
      'INSERT INTO users (role_id, branch_id, name, email, phone, password_hash, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [roleId, assignedBranchId, name, email, req.body.phone || null, hash]
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email already exists' });
    next(err);
  }
});

// --- Taxes, Payment Methods, CMS Pages ---
router.get('/taxes', requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [taxes] = await db.query('SELECT * FROM taxes ORDER BY id ASC');
    res.json({ taxes });
  } catch (err) {
    next(err);
  }
});

router.post('/taxes', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Tax name required' });
    const [r] = await db.query(
      'INSERT INTO taxes (name, code, rate, type, is_active) VALUES (?, ?, ?, ?, 1)',
      [name, req.body.code || null, Number(req.body.rate || 0), req.body.type === 'fixed' ? 'fixed' : 'percentage']
    );
    res.status(201).json({ id: r.insertId });
  } catch (err) {
    next(err);
  }
});

router.get('/payment-methods', requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [payment_methods] = await db.query('SELECT * FROM payment_methods ORDER BY sort_order ASC');
    res.json({ payment_methods });
  } catch (err) {
    next(err);
  }
});

// --- Site Design, Layout Picker, Logo/Palette, Header Nav, Footer & SMTP ---
router.get('/site-settings', requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const site = { ...(await getSiteSettings(true)) };
    if (site.smtp_pass) site.smtp_pass = '••••••••';
    res.json({ site });
  } catch (err) {
    next(err);
  }
});

router.put('/site-settings', requirePermission(['settings.manage', 'settings.branding', 'settings.payments', 'settings.alerts']), async (req, res, next) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    const body = { ...(req.body || {}) };
    // Lock Stripe settlement, platform commission split, SMTP/Z-Report system settings, and enabled feature modules to God Admin when SUPER_ADMIN_EMAIL is configured
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      delete body.stripe_settlement_mode;
      delete body.stripe_payout_schedule;
      delete body.stripe_connect_enabled;
      delete body.stripe_connect_account_id;
      delete body.platform_fee_percent;
      delete body.platform_fee_fixed;
      delete body.platform_fee_basis;
      delete body.platform_keep_tips;
      delete body.module_pos_enabled;
      delete body.module_kds_enabled;
      delete body.module_oss_enabled;
      delete body.module_tables_enabled;
      delete body.module_extras_enabled;
      delete body.module_printers_enabled;
      delete body.smtp_enabled;
      delete body.smtp_provider;
      delete body.smtp_host;
      delete body.smtp_port;
      delete body.smtp_secure;
      delete body.smtp_user;
      delete body.smtp_pass;
      delete body.smtp_from_name;
      delete body.smtp_from_email;
      delete body.z_report_enabled;
      delete body.z_report_hour;
    }
    const site = { ...(await saveSiteSettings(body)) };
    if (site.smtp_pass) site.smtp_pass = '••••••••';
    await logAudit(req, {
      action: 'settings.updated',
      target_type: 'site_settings',
      summary: `Updated site settings (${Object.keys(body).length} fields)`,
    });
    res.json({ ok: true, site });
  } catch (err) {
    next(err);
  }
});

router.put('/payment-methods/:id', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    await db.query('UPDATE payment_methods SET is_enabled = ? WHERE id = ?', [req.body.is_enabled ? 1 : 0, Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get('/pages', requirePermission('pages.manage'), async (_req, res, next) => {
  try {
    const [pages] = await db.query('SELECT * FROM pages ORDER BY id DESC');
    res.json({ pages });
  } catch (err) {
    next(err);
  }
});

router.post('/pages', requirePermission('pages.manage'), async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Page title required' });
    const slug = slugify(req.body.slug || title);
    const isActive = req.body.is_active === false || req.body.is_active === '0' ? 0 : 1;
    const safeHtml = sanitizeCmsHtml(req.body.content_html || '');
    await db.query(
      `INSERT INTO pages (slug, language_code, title, content_html, is_active) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE title = VALUES(title), content_html = VALUES(content_html), is_active = VALUES(is_active)`,
      [slug, req.body.language_code || 'en', title, safeHtml, isActive]
    );
    res.status(201).json({ ok: true, slug });
  } catch (err) {
    next(err);
  }
});

router.put('/pages/:id', requirePermission('pages.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Page title required' });
    const slug = slugify(req.body.slug || title);
    const isActive = req.body.is_active === false || req.body.is_active === '0' ? 0 : 1;
    const safeHtml = sanitizeCmsHtml(req.body.content_html || '');

    const [result] = await db.query(
      'UPDATE pages SET title = ?, slug = ?, content_html = ?, is_active = ? WHERE id = ?',
      [title, slug, safeHtml, isActive, id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Page not found' });
    res.json({ ok: true, id, slug });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Another page already uses that slug' });
    next(err);
  }
});

router.delete('/pages/:id', requirePermission('pages.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM pages WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- Sales & Items Reports (+ CSV Export) ---
router.get('/reports/sales', requirePermission('reports.view'), async (req, res, next) => {
  try {
    const branchId = scopedBranchId(req);
    const params = [];
    let where = "WHERE o.status != 'canceled' AND o.status != 'rejected'";
    if (branchId) { where += ' AND o.branch_id = ?'; params.push(branchId); }
    if (req.query.from) { where += ' AND DATE(o.created_at) >= ?'; params.push(req.query.from); }
    if (req.query.to) { where += ' AND DATE(o.created_at) <= ?'; params.push(req.query.to); }

    const [[summary]] = await db.query(
      `SELECT COUNT(*) AS orders_count, COALESCE(SUM(subtotal),0) AS subtotal,
              COALESCE(SUM(discount_total),0) AS discounts, COALESCE(SUM(loyalty_discount),0) AS loyalty_discounts,
              COALESCE(SUM(tax_total),0) AS taxes, COALESCE(SUM(tip_amount),0) AS tips,
              COALESCE(SUM(platform_fee_amount),0) AS platform_fees,
              COALESCE(SUM(restaurant_payout_amount),0) AS restaurant_payouts,
              COALESCE(SUM(total),0) AS revenue
       FROM orders o ${where}`,
      params
    );
    const [byPayment] = await db.query(
      `SELECT o.payment_method, COUNT(*) AS orders_count, COALESCE(SUM(o.total),0) AS revenue, COALESCE(SUM(o.tip_amount),0) AS tips
       FROM orders o ${where}
       GROUP BY o.payment_method ORDER BY revenue DESC`,
      params
    );
    const [topItems] = await db.query(
      `SELECT oi.item_name, SUM(oi.quantity) AS qty_sold, SUM(oi.line_total) AS revenue
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       ${where}
       GROUP BY oi.item_name ORDER BY qty_sold DESC LIMIT 20`,
      params
    );
    const [daily] = await db.query(
      `SELECT DATE(o.created_at) AS day, COUNT(*) AS orders_count, COALESCE(SUM(o.tip_amount),0) AS tips, SUM(o.total) AS revenue
       FROM orders o ${where}
       GROUP BY DATE(o.created_at) ORDER BY day DESC LIMIT 30`,
      params
    );

    if (req.query.format === 'csv') {
      const lines = ['Date,Orders,Tips,Revenue', ...daily.map((d) => `${d.day},${d.orders_count},${Number(d.tips || 0).toFixed(2)},${Number(d.revenue).toFixed(2)}`)];
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="sales-report.csv"');
      return res.send(lines.join('\n'));
    }

    res.json({ summary, by_payment: byPayment, top_items: topItems, daily });
  } catch (err) {
    next(err);
  }
});

// --- Stripe Connect Direct Charge Onboarding & Status ---
router.get('/stripe-connect/status', requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const { getSiteSettings } = require('../services/settingsService');
    const { getConnectAccountStatus } = require('../services/paymentService');
    const site = await getSiteSettings(true);
    const status = await getConnectAccountStatus(site.stripe_connect_account_id);
    res.json({ ...status, stripe_connect_enabled: site.stripe_connect_enabled === '1' });
  } catch (err) {
    next(err);
  }
});

router.post('/stripe-connect/onboard', requirePermission(['settings.manage', 'settings.payments']), async (req, res, next) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      return res.status(403).json({ error: 'Only the System Owner (God Admin) can modify Stripe Connect splits.' });
    }
    const { getSiteSettings, saveSiteSettings } = require('../services/settingsService');
    const { createConnectOnboardingLink } = require('../services/paymentService');
    const site = await getSiteSettings(true);
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const country = String(req.body.country || (site.stripe_currency === 'cad' ? 'CA' : 'US')).toUpperCase();

    const { accountId, onboardingUrl } = await createConnectOnboardingLink({
      accountId: req.body.account_id || site.stripe_connect_account_id,
      refreshUrl: `${baseUrl}/admin/settings#payments`,
      returnUrl: `${baseUrl}/admin/settings#payments`,
      brandName: site.brand_name,
      email: site.footer_email,
      country,
    });

    await saveSiteSettings({ stripe_connect_account_id: accountId });
    res.json({ account_id: accountId, onboarding_url: onboardingUrl });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// --- Platform-Collect Periodic Payout Ledger (Monthly / Quarterly Restaurant Settlements) ---
router.get('/payouts/summary', requirePermission(['settings.manage', 'settings.payments']), async (req, res, next) => {
  try {
    const from = String(req.query.from || '').trim();
    const to = String(req.query.to || '').trim();

    let where = `WHERE o.payment_method = 'stripe'
                 AND o.payment_status = 'paid'
                 AND o.status NOT IN ('canceled', 'rejected')
                 AND o.stripe_settlement_mode = 'platform_collect'
                 AND o.payout_settlement_id IS NULL`;
    const params = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where += ' AND DATE(o.created_at) >= ?'; params.push(from); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where += ' AND DATE(o.created_at) <= ?'; params.push(to); }

    const [[agg]] = await db.query(
      `SELECT COUNT(*) AS orders_count,
              COALESCE(SUM(o.total), 0) AS gross_sales,
              COALESCE(SUM(o.platform_fee_amount), 0) AS platform_commission,
              COALESCE(SUM(o.stripe_fee_estimate), 0) AS stripe_fee_estimate,
              COALESCE(SUM(o.restaurant_payout_amount), 0) AS restaurant_payout_due
       FROM orders o ${where}`,
      params
    );

    const [recentOrders] = await db.query(
      `SELECT o.id, o.order_number, o.total, o.platform_fee_amount, o.stripe_fee_estimate,
              o.restaurant_payout_amount, o.created_at, b.name AS branch_name
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       ${where}
       ORDER BY o.created_at DESC LIMIT 50`,
      params
    );

    const [settlements] = await db.query(
      'SELECT * FROM restaurant_payout_settlements ORDER BY id DESC LIMIT 25'
    );

    const platformCommission = Number(agg?.platform_commission || 0);
    const stripeFeeEst = Number(agg?.stripe_fee_estimate || 0);
    res.json({
      unsettled: {
        orders_count: Number(agg?.orders_count || 0),
        gross_sales: Number(agg?.gross_sales || 0),
        platform_commission: platformCommission,
        stripe_fee_estimate: stripeFeeEst,
        platform_net_profit: Number((platformCommission - stripeFeeEst).toFixed(2)),
        restaurant_payout_due: Number(agg?.restaurant_payout_due || 0),
      },
      recent_orders: recentOrders,
      settlements,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/payouts/settle', requirePermission(['settings.manage', 'settings.payments']), async (req, res, next) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      return res.status(403).json({ error: 'Only the System Owner can record restaurant payouts.' });
    }
    const from = String(req.body.from || '').trim();
    const to = String(req.body.to || '').trim();
    const referenceNote = String(req.body.reference_note || '').trim().slice(0, 255);
    const periodLabel = String(req.body.period_label || '').trim().slice(0, 120)
      || (from || to ? `Payout (${from || 'start'} to ${to || 'now'})` : `Payout on ${new Date().toISOString().slice(0, 10)}`);

    let where = `WHERE payment_method = 'stripe'
                 AND payment_status = 'paid'
                 AND status NOT IN ('canceled', 'rejected')
                 AND stripe_settlement_mode = 'platform_collect'
                 AND payout_settlement_id IS NULL`;
    const params = [];
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) { where += ' AND DATE(created_at) >= ?'; params.push(from); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) { where += ' AND DATE(created_at) <= ?'; params.push(to); }

    const [[agg]] = await db.query(
      `SELECT COUNT(*) AS orders_count,
              COALESCE(SUM(total), 0) AS gross_sales,
              COALESCE(SUM(platform_fee_amount), 0) AS platform_commission,
              COALESCE(SUM(stripe_fee_estimate), 0) AS stripe_fee_estimate,
              COALESCE(SUM(restaurant_payout_amount), 0) AS restaurant_payout_amount
       FROM orders ${where}`,
      params
    );

    if (!agg || Number(agg.orders_count) === 0) {
      return res.status(400).json({ error: 'No unpaid orders found in this date range to settle.' });
    }

    const commission = Number(agg.platform_commission || 0);
    const stripeFee = Number(agg.stripe_fee_estimate || 0);
    const netProfit = Number((commission - stripeFee).toFixed(2));
    const payoutAmt = Number(agg.restaurant_payout_amount || 0);

    const [ins] = await db.query(
      `INSERT INTO restaurant_payout_settlements
        (period_label, date_from, date_to, orders_count, gross_sales, platform_commission,
         stripe_fee_estimate, platform_net_profit, restaurant_payout_amount, reference_note, settled_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        periodLabel,
        /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : null,
        /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : null,
        Number(agg.orders_count),
        Number(agg.gross_sales),
        commission,
        stripeFee,
        netProfit,
        payoutAmt,
        referenceNote || null,
        req.user?.email || req.user?.name || 'System Owner',
      ]
    );

    await db.query(
      `UPDATE orders SET payout_settlement_id = ? ${where}`,
      [ins.insertId, ...params]
    );

    const [[settlement]] = await db.query('SELECT * FROM restaurant_payout_settlements WHERE id = ?', [ins.insertId]);
    res.json({ ok: true, settlement });
  } catch (err) {
    next(err);
  }
});

// --- Universal SMTP Test Email (Super Admin only when SUPER_ADMIN_EMAIL is set) ---
router.post('/email/test', requirePermission('settings.manage'), async (req, res) => {
  try {
    const { getSuperAdminEmail } = require('../middleware/auth');
    if (getSuperAdminEmail() && !req.user?.is_god_admin) {
      return res.status(403).json({ error: 'Only the System Owner can test SMTP email settings.' });
    }
    const { sendTestEmail } = require('../services/notificationService');
    const to = String(req.body.to || '').trim();
    if (!to || !to.includes('@')) return res.status(400).json({ error: 'Valid recipient email address is required.' });
    const result = await sendTestEmail(to);
    if (!result.ok) return res.status(400).json({ error: result.error || 'Failed to send test email.' });
    res.json({ ok: true, message: `Test email sent to ${to}!` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
