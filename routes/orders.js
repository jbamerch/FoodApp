const express = require('express');
const db = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { calculateCouponDiscount, calculateOrderTotals, generateOrderNumber, generateKitchenToken } = require('../utils/pricing');
const { getStripeClient } = require('../services/paymentService');
const paypalService = require('../services/paypalService');
const notificationService = require('../services/notificationService');
const sse = require('../services/sseService');

const router = express.Router();

// Validate a promo coupon against a subtotal
router.post('/coupons/validate', async (req, res, next) => {
  try {
    const code = String(req.body.code || '').trim().toUpperCase();
    const subtotal = Number(req.body.subtotal || 0);
    const branchId = req.body.branch_id ? Number(req.body.branch_id) : null;
    if (!code) return res.status(400).json({ error: 'Coupon code required' });

    const [[coupon]] = await db.query(
      `SELECT * FROM coupons WHERE UPPER(code) = ? AND is_active = 1 AND (branch_id IS NULL OR branch_id = ?) LIMIT 1`,
      [code, branchId || 0]
    );
    if (!coupon) return res.status(404).json({ error: 'Coupon not found or inactive' });

    const discount = calculateCouponDiscount(subtotal, coupon);
    if (discount <= 0) {
      return res.status(400).json({ error: `Minimum order of $${Number(coupon.min_order || 0).toFixed(2)} required or coupon expired` });
    }
    res.json({ valid: true, code: coupon.code, name: coupon.name, discount });
  } catch (err) {
    next(err);
  }
});

// Create a pickup order (NEVER trusts client prices — recalculates everything from DB)
router.post('/orders', async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const branchId = Number(req.body.branch_id);
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    const paymentMethod = ['stripe', 'paypal', 'cash', 'wallet'].includes(req.body.payment_method) ? req.body.payment_method : 'cash';
    const customerName = String(req.body.customer_name || req.user?.name || '').trim();
    const customerPhone = String(req.body.customer_phone || req.user?.phone || '').trim();
    const customerEmail = String(req.body.customer_email || req.user?.email || '').trim();
    const notes = String(req.body.notes || '').trim() || null;
    const scheduledPickupAt = req.body.scheduled_pickup_at || null;
    const couponCode = String(req.body.coupon_code || '').trim().toUpperCase();

    if (!branchId || !rawItems.length) {
      return res.status(400).json({ error: 'Branch and at least one item are required' });
    }
    if (!customerName || !customerPhone) {
      return res.status(400).json({ error: 'Customer name and phone number are required for pickup' });
    }

    const [[branch]] = await db.query('SELECT * FROM branches WHERE id = ? AND is_active = 1 AND pickup_enabled = 1', [branchId]);
    if (!branch) return res.status(404).json({ error: 'Selected pickup branch is unavailable' });

    // Load items, branch overrides, taxes, variations, extras
    const itemIds = [...new Set(rawItems.map((i) => Number(i.item_id)).filter(Boolean))];
    if (!itemIds.length) return res.status(400).json({ error: 'Invalid cart items' });

    const [dbItems] = await db.query(
      `SELECT i.id, i.price, i.tax_id,
              COALESCE(bi.price_override, i.price) AS effective_price,
              COALESCE(it.name, i.slug) AS name,
              t.rate AS tax_rate, t.type AS tax_type
       FROM items i
       LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.is_active = 1
       WHERE i.id IN (?) AND i.is_active = 1 AND (bi.is_available IS NULL OR bi.is_available = 1)`,
      [branchId, itemIds]
    );
    const itemMap = new Map(dbItems.map((i) => [i.id, i]));

    const [dbVars] = await db.query('SELECT * FROM item_variations WHERE item_id IN (?) AND is_active = 1', [itemIds]);
    const varMap = new Map(dbVars.map((v) => [v.id, v]));

    const [dbExtras] = await db.query('SELECT * FROM item_extras WHERE item_id IN (?) AND is_active = 1', [itemIds]);
    const extraMap = new Map(dbExtras.map((e) => [e.id, e]));

    const pricedLines = [];
    for (const ri of rawItems) {
      const dbItem = itemMap.get(Number(ri.item_id));
      if (!dbItem) return res.status(400).json({ error: 'One or more menu items are unavailable' });

      let unitPrice = Number(dbItem.effective_price);
      const chosenVars = [];
      if (ri.variation_id && varMap.has(Number(ri.variation_id))) {
        const v = varMap.get(Number(ri.variation_id));
        if (v.item_id === dbItem.id) {
          unitPrice += Number(v.price);
          chosenVars.push({ id: v.id, name: v.name, price: Number(v.price) });
        }
      }

      const chosenExtras = [];
      if (Array.isArray(ri.extra_ids)) {
        for (const eid of ri.extra_ids) {
          const ex = extraMap.get(Number(eid));
          if (ex && ex.item_id === dbItem.id) {
            unitPrice += Number(ex.price);
            chosenExtras.push({ id: ex.id, name: ex.name, price: Number(ex.price) });
          }
        }
      }

      pricedLines.push({
        item_id: dbItem.id,
        item_name: dbItem.name,
        quantity: Math.max(1, parseInt(ri.qty || ri.quantity, 10) || 1),
        unit_price: unitPrice,
        tax_rate: dbItem.tax_rate || 0,
        tax_type: dbItem.tax_type || 'percentage',
        variations_json: chosenVars.length ? JSON.stringify(chosenVars) : null,
        extras_json: chosenExtras.length ? JSON.stringify(chosenExtras) : null,
        instructions: ri.notes ? String(ri.notes).trim() : null,
      });
    }

    let coupon = null;
    if (couponCode) {
      const [[cRow]] = await db.query(
        `SELECT * FROM coupons WHERE UPPER(code) = ? AND is_active = 1 AND (branch_id IS NULL OR branch_id = ?) LIMIT 1`,
        [couponCode, branchId]
      );
      if (cRow) coupon = cRow;
    }

    const totals = calculateOrderTotals(pricedLines, coupon, 0);
    const orderNumber = generateOrderNumber();
    const token = generateKitchenToken();

    await conn.beginTransaction();
    const [orderResult] = await conn.query(
      `INSERT INTO orders
        (order_number, token, branch_id, user_id, order_type, source, status, payment_status, payment_method,
         customer_name, customer_phone, customer_email, scheduled_pickup_at, subtotal, discount_total, tax_total, total, notes)
       VALUES (?, ?, ?, ?, 'pickup', 'web', 'pending', 'unpaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber,
        token,
        branchId,
        req.user?.id || null,
        paymentMethod,
        customerName,
        customerPhone,
        customerEmail || null,
        scheduledPickupAt || null,
        totals.subtotal,
        totals.discount_total,
        totals.tax_total,
        totals.total,
        notes,
      ]
    );
    const orderId = orderResult.insertId;

    for (const line of totals.items) {
      await conn.query(
        `INSERT INTO order_items
          (order_id, item_id, item_name, quantity, unit_price, tax_amount, line_total, variations_json, extras_json, instructions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, line.item_id, line.item_name, line.quantity, line.unit_price, line.tax_amount, line.line_total, line.variations_json, line.extras_json, line.instructions]
      );
    }

    await conn.commit();

    // Notify live KDS / Admin screens via SSE
    sse.broadcast('order.created', {
      id: orderId,
      order_number: orderNumber,
      token,
      branch_id: branchId,
      order_type: 'pickup',
      status: 'pending',
      payment_method: paymentMethod,
      total: totals.total,
      customer_name: customerName,
    });

    // Optional Stripe / PayPal / Wallet checkout handling
    let checkoutUrl = null;
    if (paymentMethod === 'wallet') {
      if (!req.user) return res.status(401).json({ error: 'Sign in to pay with store credit' });
      const [[u]] = await db.query('SELECT balance FROM users WHERE id = ?', [req.user.id]);
      if (Number(u?.balance || 0) < totals.total) {
        return res.status(400).json({ error: 'Insufficient store credit balance' });
      }
      await db.query('UPDATE users SET balance = balance - ? WHERE id = ?', [totals.total, req.user.id]);
      await db.query("UPDATE orders SET payment_status = 'paid' WHERE id = ?", [orderId]);
      await db.query(
        "INSERT INTO wallet_transactions (user_id, order_id, type, amount, note) VALUES (?, ?, 'debit', ?, ?)",
        [req.user.id, orderId, totals.total, `Order ${orderNumber}`]
      );
      await db.query(
        "INSERT INTO transactions (order_id, payment_method, amount, currency, status) VALUES (?, 'wallet', ?, 'CAD', 'succeeded')",
        [orderId, totals.total]
      );
    } else if (paymentMethod === 'paypal' && paypalService.isConfigured() && totals.total > 0) {
      const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
      const pp = await paypalService.createPayPalOrder({
        amount: totals.total,
        currency: 'CAD',
        orderNumber,
        returnUrl: `${baseUrl}/api/payments/paypal/capture?order=${orderNumber}`,
        cancelUrl: `${baseUrl}/order/${orderNumber}?canceled=1`,
      });
      if (pp?.approveUrl) {
        checkoutUrl = pp.approveUrl;
        await db.query(
          "INSERT INTO transactions (order_id, payment_method, provider_ref, amount, currency, status) VALUES (?, 'paypal', ?, ?, 'CAD', 'pending')",
          [orderId, pp.paypalOrderId, totals.total]
        );
      }
    } else if (paymentMethod === 'stripe') {
      const stripe = getStripeClient();
      if (stripe && totals.total > 0) {
        const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          customer_email: customerEmail || undefined,
          line_items: [
            {
              price_data: {
                currency: 'cad',
                product_data: { name: `Pickup Order ${orderNumber} (${branch.name})` },
                unit_amount: Math.round(totals.total * 100),
              },
              quantity: 1,
            },
          ],
          metadata: { order_id: String(orderId), order_number: orderNumber },
          success_url: `${baseUrl}/order/${orderNumber}?paid=1`,
          cancel_url: `${baseUrl}/order/${orderNumber}?canceled=1`,
        });
        checkoutUrl = session.url;
        await db.query(
          `INSERT INTO transactions (order_id, payment_method, provider_ref, amount, currency, status)
           VALUES (?, 'stripe', ?, ?, 'CAD', 'pending')`,
          [orderId, session.id, totals.total]
        );
      }
    }

    if (customerEmail) {
      notificationService.sendEmail(customerEmail, `Order Confirmed: ${orderNumber}`, `Your pickup token is #${token}. Total: $${totals.total.toFixed(2)}.`);
    }
    if (customerPhone) {
      notificationService.sendSms(customerPhone, `Order ${orderNumber} received! Pickup token #${token}. Total: $${totals.total.toFixed(2)}.`);
    }

    res.status(201).json({
      order: {
        id: orderId,
        order_number: orderNumber,
        token,
        status: 'pending',
        payment_status: 'unpaid',
        payment_method: paymentMethod,
        ...totals,
      },
      checkout_url: checkoutUrl,
      tracking_url: `/order/${orderNumber}`,
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// Logged-in customer order history
router.get('/my-orders', requireAuth, async (req, res, next) => {
  try {
    const [orders] = await db.query(
      `SELECT o.id, o.order_number, o.token, o.order_type, o.status, o.payment_status, o.payment_method,
              o.total, o.created_at, b.name AS branch_name
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC LIMIT 50`,
      [req.user.id]
    );
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// Public order status lookup by order number
router.get('/orders/:orderNumber', async (req, res, next) => {
  try {
    const orderNumber = String(req.params.orderNumber || '').trim();
    const [[order]] = await db.query(
      `SELECT o.id, o.order_number, o.token, o.branch_id, o.order_type, o.status, o.payment_status,
              o.payment_method, o.customer_name, o.scheduled_pickup_at,
              o.subtotal, o.discount_total, o.tax_total, o.total, o.notes, o.created_at,
              b.name AS branch_name, b.address AS branch_address, b.city AS branch_city, b.phone AS branch_phone
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.order_number = ? LIMIT 1`,
      [orderNumber]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.json({ order: { ...order, items } });
  } catch (err) {
    next(err);
  }
});

// Live SSE stream for a single order status page
router.get('/orders/:orderNumber/events', async (req, res, next) => {
  try {
    const [[order]] = await db.query('SELECT id, branch_id FROM orders WHERE order_number = ? LIMIT 1', [req.params.orderNumber]);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    sse.subscribe(req, res, order.branch_id);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
