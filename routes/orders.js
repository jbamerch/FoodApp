const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { JWT_SECRET } = require('../config/security');
const { calculateCouponDiscount, calculateOrderTotals, generateOrderNumber, generateKitchenToken } = require('../utils/pricing');
const { normalizePhone } = require('../utils/phone');
const { getStripeClient, calculateDirectChargeSplit } = require('../services/paymentService');
const { getSiteSettings } = require('../services/settingsService');
const { getBranchAvailability } = require('../services/storeAvailability');
const { getEvaluationClock, resolveEffectiveItemPrice } = require('../services/daypartPricing');
const { queueOrderPrintJobs } = require('../services/printerService');
const paypalService = require('../services/paypalService');
const notificationService = require('../services/notificationService');
const sse = require('../services/sseService');

const router = express.Router();

const orderLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many order lookup requests. Please wait a few minutes.' },
});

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
    const customerPhone = normalizePhone(req.body.customer_phone || req.user?.phone);
    const customerEmail = String(req.body.customer_email || req.user?.email || '').trim();
    const notes = String(req.body.notes || '').trim() || null;
    const scheduledPickupAt = req.body.scheduled_pickup_at || null;
    const couponCode = String(req.body.coupon_code || '').trim().toUpperCase();

    if (!branchId || !rawItems.length) {
      return res.status(400).json({ error: 'Branch and at least one item are required' });
    }
    if (!customerName) {
      return res.status(400).json({ error: 'Customer name is required for pickup' });
    }
    if (!customerPhone) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit phone number' });
    }

    const site = await getSiteSettings();

    // Verify payment method availability & configuration BEFORE starting transaction
    if (paymentMethod === 'wallet') {
      if (!req.user) return res.status(401).json({ error: 'Sign in to pay with store credit' });
    } else {
      const [[pmRow]] = await db.query(
        'SELECT is_enabled FROM payment_methods WHERE slug = ? LIMIT 1',
        [paymentMethod]
      );
      if (!pmRow || !pmRow.is_enabled) {
        return res.status(400).json({ error: 'Selected payment method is currently disabled.' });
      }
      if (paymentMethod === 'stripe' && !getStripeClient()) {
        return res.status(400).json({ error: 'Card (Stripe) is not configured yet. Please select another payment method.' });
      }
      if (paymentMethod === 'paypal' && !paypalService.isConfigured()) {
        return res.status(400).json({ error: 'PayPal is not configured yet. Please select another payment method.' });
      }
    }

    const [[branch]] = await db.query('SELECT * FROM branches WHERE id = ? AND is_active = 1 AND pickup_enabled = 1', [branchId]);
    if (!branch) return res.status(404).json({ error: 'Selected pickup branch is unavailable' });

    // Phase 1: Check pause / open-closed hours / slot capacity
    const availability = await getBranchAvailability(branch, site, db);
    if (availability.is_paused) {
      return res.status(400).json({
        error: `${branch.name} is temporarily paused for online orders${availability.pause_reason ? ' (' + availability.pause_reason + ')' : ''}.${availability.fallback_phone ? ' Call ' + availability.fallback_phone : ''}`,
      });
    }
    if (!scheduledPickupAt && !availability.is_open_now) {
      if (availability.allow_preorder_when_closed && availability.allow_order_ahead) {
        return res.status(400).json({
          error: `${branch.name} is currently closed.${availability.next_open_label ? ' Next opening: ' + availability.next_open_label + '.' : ''} Please select a scheduled pickup time to pre-order.`,
        });
      }
      return res.status(400).json({
        error: `${branch.name} is currently closed.${availability.next_open_label ? ' Next opening: ' + availability.next_open_label + '.' : ''}`,
      });
    }
    if (scheduledPickupAt && !availability.allow_order_ahead) {
      return res.status(400).json({ error: 'Order-ahead scheduling is currently disabled for this location.' });
    }
    if (scheduledPickupAt && !availability.is_open_now && !availability.allow_preorder_when_closed) {
      return res.status(400).json({ error: `${branch.name} is closed and not accepting pre-orders right now.` });
    }
    if (scheduledPickupAt && availability.max_orders_per_slot > 0) {
      const [[slotRow]] = await db.query(
        `SELECT COUNT(*) AS cnt FROM orders
         WHERE branch_id = ? AND DATE_FORMAT(scheduled_pickup_at, '%Y-%m-%d %H:%i:00') = DATE_FORMAT(?, '%Y-%m-%d %H:%i:00')
           AND status NOT IN ('canceled', 'rejected')`,
        [branchId, scheduledPickupAt]
      );
      if (Number(slotRow?.cnt || 0) >= availability.max_orders_per_slot) {
        return res.status(409).json({ error: 'That pickup time slot is full. Please choose another time.' });
      }
    }

    // Load items, branch overrides, taxes, variations, extras
    const itemIds = [...new Set(rawItems.map((i) => Number(i.item_id)).filter(Boolean))];
    if (!itemIds.length) return res.status(400).json({ error: 'Invalid cart items' });

    const [dbItems] = await db.query(
      `SELECT i.id, i.price, i.special_price, i.tax_id, i.sold_out_today,
              COALESCE(bi.price_override, i.price) AS effective_price,
              COALESCE(it.name, i.slug) AS name,
              t.rate AS tax_rate, t.type AS tax_type,
              c.schedule_enabled, c.schedule_mode, c.schedule_days, c.schedule_start, c.schedule_end,
              c.schedule_discount_type, c.schedule_discount_value, c.schedule_label
       FROM items i
       JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
       LEFT JOIN branch_items bi ON bi.item_id = i.id AND bi.branch_id = ?
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN taxes t ON t.id = i.tax_id AND t.is_active = 1
       WHERE i.id IN (?) AND i.is_active = 1 AND i.sold_out_today = 0 AND (bi.is_available IS NULL OR bi.is_available = 1)`,
      [branchId, itemIds]
    );
    const itemMap = new Map(dbItems.map((i) => [i.id, i]));
    const pricingClock = getEvaluationClock(scheduledPickupAt, branch.timezone || 'America/Toronto');

    const [dbVars] = await db.query('SELECT * FROM item_variations WHERE item_id IN (?) AND is_active = 1', [itemIds]);
    const varMap = new Map(dbVars.map((v) => [v.id, v]));

    const [dbExtras] = await db.query('SELECT * FROM item_extras WHERE item_id IN (?) AND is_active = 1', [itemIds]);
    const extraMap = new Map(dbExtras.map((e) => [e.id, e]));

    const pricedLines = [];
    for (const ri of rawItems) {
      const dbItem = itemMap.get(Number(ri.item_id));
      if (!dbItem) return res.status(400).json({ error: 'One or more menu items are unavailable' });

      const resolvedPricing = resolveEffectiveItemPrice(dbItem, dbItem, pricingClock);
      let unitPrice = resolvedPricing.price;
      const chosenVars = [];
      const rawVarIds = [
        ...(Array.isArray(ri.variation_ids) ? ri.variation_ids : []),
        ...(ri.variation_id ? [ri.variation_id] : []),
      ];
      const uniqueVarIds = [...new Set(rawVarIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
      const seenAttrIds = new Set();
      for (const vid of uniqueVarIds) {
        const v = varMap.get(vid);
        if (v && v.item_id === dbItem.id && !seenAttrIds.has(v.attribute_id)) {
          seenAttrIds.add(v.attribute_id);
          unitPrice += Number(v.price);
          chosenVars.push({ id: v.id, attribute_id: v.attribute_id, name: v.name, price: Number(v.price) });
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

    const rawTipAmount = site.tip_enabled !== '0' ? Math.max(0, Number(req.body.tip_amount || 0)) : 0;
    const requestedRedeemPoints = (req.user && site.loyalty_enabled !== '0')
      ? Math.max(0, parseInt(req.body.redeem_points || '0', 10) || 0)
      : 0;
    const redeemUnit = Math.max(1, parseInt(site.loyalty_redeem_points_unit || '100', 10));
    const redeemDollarVal = Math.max(0, Number(site.loyalty_redeem_dollar_value || 1));

    let prelimLoyaltyDiscount = 0;
    let redeemUnitsCount = 0;
    if (requestedRedeemPoints >= redeemUnit && redeemDollarVal > 0) {
      redeemUnitsCount = Math.floor(requestedRedeemPoints / redeemUnit);
      prelimLoyaltyDiscount = redeemUnitsCount * redeemDollarVal;
    }

    const totals = calculateOrderTotals(pricedLines, coupon, 0, {
      tipAmount: rawTipAmount,
      loyaltyDiscount: prelimLoyaltyDiscount,
    });
    const actualRedeemPoints = redeemUnitsCount > 0 ? Math.min(redeemUnitsCount * redeemUnit, Math.ceil(totals.loyalty_discount / redeemDollarVal) * redeemUnit) : 0;

    // --- Cash (Pay at Pickup) Anti-Spam Guardrails (ALL checked BEFORE transaction) ---
    if (paymentMethod === 'cash') {
      const cashCap = Number(site.cash_dollar_cap || 0);
      if (cashCap > 0 && totals.total > cashCap) {
        return res.status(400).json({
          error: `Pay at Pickup is limited to orders up to $${cashCap.toFixed(2)}. Please pay by Card (Stripe) or PayPal.`,
          code: 'CASH_CAP_EXCEEDED',
          cash_cap: cashCap,
        });
      }

      const [[blocked]] = await db.query('SELECT id FROM blocked_phones WHERE phone = ? LIMIT 1', [customerPhone]);
      if (blocked || req.user?.cash_blocked) {
        return res.status(403).json({
          error: 'Pay at Pickup is disabled for this phone number. Please pay online with Card (Stripe) or PayPal.',
        });
      }

      if (site.require_phone_verify_for_cash !== '0') {
        const userPhoneVerified = Boolean(
          req.user && req.user.phone_verified_at && normalizePhone(req.user.phone) === customerPhone
        );
        let tokenVerified = false;
        const verifyToken = String(req.body.phone_verify_token || '');
        if (!userPhoneVerified && verifyToken) {
          try {
            const payload = jwt.verify(verifyToken, JWT_SECRET);
            tokenVerified = payload.type === 'phone_verified' && payload.phone === customerPhone;
          } catch {
            tokenVerified = false;
          }
        }
        if (!userPhoneVerified && !tokenVerified) {
          return res.status(403).json({
            error: 'Please verify your phone number via SMS code to use Pay at Pickup, or pay online with Card/PayPal.',
            code: 'PHONE_VERIFY_REQUIRED',
          });
        }
      }

      const maxOpen = Number(site.max_open_cash_orders || 0);
      if (maxOpen > 0) {
        const [[openRow]] = await db.query(
          `SELECT COUNT(*) AS count FROM orders
           WHERE customer_phone = ? AND payment_method = 'cash' AND payment_status = 'unpaid'
             AND status IN ('pending', 'accepted', 'preparing', 'ready')`,
          [customerPhone]
        );
        if (openRow.count >= maxOpen) {
          return res.status(429).json({
            error: `You already have ${openRow.count} active unpaid pickup order(s). Please pick it up first or pay online with Card/PayPal.`,
          });
        }
      }
    }

    const orderNumber = generateOrderNumber();
    const token = generateKitchenToken();
    let initialPaymentStatus = 'unpaid';

    await conn.beginTransaction();

    // Atomic loyalty points check & deduction inside transaction
    let pointsRedeemed = 0;
    if (actualRedeemPoints > 0 && req.user) {
      const [[lu]] = await conn.query('SELECT loyalty_points FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (Number(lu?.loyalty_points || 0) < actualRedeemPoints) {
        await conn.rollback();
        return res.status(400).json({ error: 'Insufficient loyalty points balance' });
      }
      pointsRedeemed = actualRedeemPoints;
      await conn.query('UPDATE users SET loyalty_points = loyalty_points - ? WHERE id = ?', [pointsRedeemed, req.user.id]);
    }

    // Atomic Digital Gift Card redemption inside transaction
    const giftCardCodeRaw = String(req.body.gift_card_code || '').trim().toUpperCase();
    let appliedGiftCode = null;
    let giftCardDiscount = 0;
    if (giftCardCodeRaw) {
      const [[gc]] = await conn.query(
        "SELECT id, code, balance FROM gift_cards WHERE code = ? AND status = 'active' FOR UPDATE",
        [giftCardCodeRaw]
      );
      if (!gc || Number(gc.balance || 0) <= 0) {
        await conn.rollback();
        return res.status(400).json({ error: 'Gift card is invalid or has $0 remaining balance.' });
      }
      giftCardDiscount = Number(Math.min(Number(gc.balance), Number(totals.total)).toFixed(2));
      const newBalance = Number(Math.max(0, Number(gc.balance) - giftCardDiscount).toFixed(2));
      const nextStatus = newBalance <= 0.005 ? 'depleted' : 'active';
      await conn.query('UPDATE gift_cards SET balance = ?, status = ? WHERE id = ?', [newBalance, nextStatus, gc.id]);
      totals.total = Number(Math.max(0, Number(totals.total) - giftCardDiscount).toFixed(2));
      appliedGiftCode = gc.code;
      if (totals.total <= 0) initialPaymentStatus = 'paid';
    }

    // Atomic wallet balance check & status inside transaction
    if (paymentMethod === 'wallet') {
      const [[u]] = await conn.query('SELECT balance FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
      if (Number(u?.balance || 0) < totals.total) {
        await conn.rollback();
        return res.status(400).json({ error: 'Insufficient store credit balance' });
      }
      initialPaymentStatus = 'paid';
    }

    let pointsEarned = 0;
    if (initialPaymentStatus === 'paid' && req.user && site.loyalty_enabled !== '0') {
      const rate = Math.max(0, Number(site.loyalty_points_per_dollar || 10));
      pointsEarned = Math.floor(Math.max(0, totals.subtotal - totals.discount_total - totals.loyalty_discount) * rate);
    }

    const includeUtensils = req.body.include_utensils === false || req.body.include_utensils === '0' || req.body.include_utensils === 0 ? 0 : 1;
    const [orderResult] = await conn.query(
      `INSERT INTO orders
        (order_number, token, branch_id, user_id, order_type, source, status, payment_status, payment_method,
         customer_name, customer_phone, customer_email, scheduled_pickup_at, include_utensils,
         gift_card_code, gift_card_discount,
         subtotal, discount_total, loyalty_discount, loyalty_points_redeemed, loyalty_points_earned,
         tax_total, tip_amount, total, notes)
       VALUES (?, ?, ?, ?, 'pickup', 'web', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber,
        token,
        branchId,
        req.user?.id || null,
        initialPaymentStatus,
        paymentMethod,
        customerName,
        customerPhone,
        customerEmail || null,
        scheduledPickupAt || null,
        includeUtensils,
        appliedGiftCode,
        giftCardDiscount,
        totals.subtotal,
        totals.discount_total,
        totals.loyalty_discount,
        pointsRedeemed,
        pointsEarned,
        totals.tax_total,
        totals.tip_amount,
        totals.total,
        notes,
      ]
    );
    const orderId = orderResult.insertId;

    if (pointsRedeemed > 0 && req.user) {
      await conn.query(
        "INSERT INTO loyalty_transactions (user_id, order_id, type, points, note) VALUES (?, ?, 'redeem', ?, ?)",
        [req.user.id, orderId, -pointsRedeemed, `Redeemed on ${orderNumber}`]
      );
    }
    if (pointsEarned > 0 && req.user) {
      await conn.query('UPDATE users SET loyalty_points = loyalty_points + ? WHERE id = ?', [pointsEarned, req.user.id]);
      await conn.query(
        "INSERT INTO loyalty_transactions (user_id, order_id, type, points, note) VALUES (?, ?, 'earn', ?, ?)",
        [req.user.id, orderId, pointsEarned, `Order ${orderNumber}`]
      );
    }

    for (const line of totals.items) {
      await conn.query(
        `INSERT INTO order_items
          (order_id, item_id, item_name, quantity, unit_price, tax_amount, line_total, variations_json, extras_json, instructions)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [orderId, line.item_id, line.item_name, line.quantity, line.unit_price, line.tax_amount, line.line_total, line.variations_json, line.extras_json, line.instructions]
      );
    }

    if (paymentMethod === 'wallet') {
      await conn.query('UPDATE users SET balance = balance - ? WHERE id = ?', [totals.total, req.user.id]);
      await conn.query(
        "INSERT INTO wallet_transactions (user_id, order_id, type, amount, note) VALUES (?, ?, 'debit', ?, ?)",
        [req.user.id, orderId, totals.total, `Order ${orderNumber}`]
      );
      await conn.query(
        "INSERT INTO transactions (order_id, payment_method, amount, currency, status) VALUES (?, 'wallet', ?, 'CAD', 'succeeded')",
        [orderId, totals.total]
      );
    }

    await conn.commit();

    // Auto-print kitchen ticket on printers set to 'created'
    queueOrderPrintJobs(orderId, 'created');

    // Notify live KDS / Admin screens via SSE
    sse.broadcast('order.created', {
      id: orderId,
      order_number: orderNumber,
      token,
      branch_id: branchId,
      order_type: 'pickup',
      status: 'pending',
      payment_method: paymentMethod,
      payment_status: initialPaymentStatus,
      total: totals.total,
      customer_name: customerName,
    });

    // Stripe / PayPal hosted checkout redirects
    let checkoutUrl = null;
    if (paymentMethod === 'paypal' && totals.total > 0) {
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
    } else if (paymentMethod === 'stripe' && totals.total > 0) {
      const stripe = getStripeClient();
      const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
      const currency = String(site.stripe_currency || 'usd').toLowerCase();
      const settlementMode = site.stripe_settlement_mode === 'platform_collect' ? 'platform_collect' : 'direct_charge';
      const connectAccountId = String(branch.stripe_connect_account_id || site.stripe_connect_account_id || '').trim();
      const useConnectDirectCharge = settlementMode === 'direct_charge' && site.stripe_connect_enabled === '1' && connectAccountId.startsWith('acct_');

      const split = calculateDirectChargeSplit({
        subtotal: totals.subtotal,
        discountTotal: totals.discount_total,
        loyaltyDiscount: totals.loyalty_discount,
        taxTotal: totals.tax_total,
        tipAmount: totals.tip_amount,
        total: totals.total,
        feePercent: Number(site.platform_fee_percent || 0),
        feeFixed: Number(site.platform_fee_fixed || 0),
        feeBasis: site.platform_fee_basis || 'subtotal',
        keepTips: site.platform_keep_tips === '1',
      });
      const stripeFeeEst = Number((Number(totals.total || 0) * 0.029 + 0.30).toFixed(2));

      let session;
      if (useConnectDirectCharge) {
        const sessionPayload = {
          mode: 'payment',
          customer_email: customerEmail || undefined,
          line_items: [
            {
              price_data: {
                currency,
                product_data: { name: `Pickup Order ${orderNumber} (${branch.name})` },
                unit_amount: split.totalCents,
              },
              quantity: 1,
            },
          ],
          payment_intent_data: {
            ...(split.applicationFeeCents > 0 ? { application_fee_amount: split.applicationFeeCents } : {}),
            metadata: {
              order_id: String(orderId),
              order_number: orderNumber,
              settlement_mode: 'direct_charge',
              platform_fee: String(split.platformFeeAmount),
              restaurant_gross: String(split.restaurantGrossAmount),
            },
          },
          metadata: {
            order_id: String(orderId),
            order_number: orderNumber,
            settlement_mode: 'direct_charge',
            stripe_connect_account_id: connectAccountId,
          },
          success_url: `${baseUrl}/order/${orderNumber}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${baseUrl}/order/${orderNumber}?canceled=1`,
        };

        // Direct Charge on the restaurant's Connected Account:
        // Customer sees 1 single charge from the restaurant; restaurant pays Stripe's 2.9% + $0.30;
        // Platform automatically receives application_fee_amount.
        session = await stripe.checkout.sessions.create(sessionPayload, {
          stripeAccount: connectAccountId,
        });

        await db.query(
          `UPDATE orders
           SET platform_fee_amount = ?, restaurant_payout_amount = ?, stripe_connect_account_id = ?,
               stripe_settlement_mode = 'direct_charge', stripe_fee_estimate = ?
           WHERE id = ?`,
          [split.platformFeeAmount, split.restaurantGrossAmount, connectAccountId, stripeFeeEst, orderId]
        );
      } else if (settlementMode === 'platform_collect') {
        // Platform collects 100% of card payment on Platform's own Stripe account.
        // Platform absorbs Stripe's 2.9% + $0.30 processing fee out of its commission,
        // and owes `split.restaurantGrossAmount` (total - platformFeeAmount) to the restaurant on the configured schedule.
        session = await stripe.checkout.sessions.create({
          mode: 'payment',
          customer_email: customerEmail || undefined,
          line_items: [
            {
              price_data: {
                currency,
                product_data: { name: `Pickup Order ${orderNumber} (${branch.name})` },
                unit_amount: split.totalCents,
              },
              quantity: 1,
            },
          ],
          metadata: {
            order_id: String(orderId),
            order_number: orderNumber,
            settlement_mode: 'platform_collect',
            platform_fee: String(split.platformFeeAmount),
            restaurant_payout_due: String(split.restaurantGrossAmount),
          },
          success_url: `${baseUrl}/order/${orderNumber}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${baseUrl}/order/${orderNumber}?canceled=1`,
        });

        await db.query(
          `UPDATE orders
           SET platform_fee_amount = ?, restaurant_payout_amount = ?,
               stripe_settlement_mode = 'platform_collect', stripe_fee_estimate = ?
           WHERE id = ?`,
          [split.platformFeeAmount, split.restaurantGrossAmount, stripeFeeEst, orderId]
        );
      } else {
        session = await stripe.checkout.sessions.create({
          mode: 'payment',
          customer_email: customerEmail || undefined,
          line_items: [
            {
              price_data: {
                currency,
                product_data: { name: `Pickup Order ${orderNumber} (${branch.name})` },
                unit_amount: Math.round(totals.total * 100),
              },
              quantity: 1,
            },
          ],
          metadata: { order_id: String(orderId), order_number: orderNumber },
          success_url: `${baseUrl}/order/${orderNumber}?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${baseUrl}/order/${orderNumber}?canceled=1`,
        });
      }

      checkoutUrl = session.url;
      await db.query(
        `INSERT INTO transactions (order_id, payment_method, provider_ref, amount, currency, status)
         VALUES (?, 'stripe', ?, ?, ?, 'pending')`,
        [orderId, session.id, totals.total, currency.toUpperCase()]
      );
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
        payment_status: initialPaymentStatus,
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

// Stripe LAN return-URL confirmation fallback (idempotent)
router.post('/orders/:orderNumber/confirm-stripe', async (req, res, next) => {
  try {
    const stripe = getStripeClient();
    const sessionId = String(req.body.session_id || '').trim();
    const orderNumber = String(req.params.orderNumber || '').trim();
    if (!stripe) return res.status(503).json({ error: 'Stripe is not configured' });
    if (!sessionId) return res.status(400).json({ error: 'session_id is required' });

    const [[order]] = await db.query('SELECT * FROM orders WHERE order_number = ? LIMIT 1', [orderNumber]);
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const retrieveOpts = order.stripe_connect_account_id
      ? { stripeAccount: order.stripe_connect_account_id }
      : undefined;
    const session = retrieveOpts
      ? await stripe.checkout.sessions.retrieve(sessionId, retrieveOpts)
      : await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== 'paid' || session.metadata?.order_number !== orderNumber) {
      return res.status(400).json({ error: 'Payment not completed or session mismatch' });
    }

    if (order.payment_status === 'unpaid') {
      await db.query("UPDATE orders SET payment_status = 'paid' WHERE id = ? AND payment_status = 'unpaid'", [order.id]);
      await db.query(
        "UPDATE transactions SET status = 'succeeded', raw_payload = ? WHERE provider_ref = ?",
        [JSON.stringify(session), session.id]
      );
      sse.broadcast('order.updated', {
        id: order.id,
        order_number: order.order_number,
        branch_id: order.branch_id,
        status: order.status,
        payment_status: 'paid',
      });
    }

    res.json({ ok: true, payment_status: 'paid' });
  } catch (err) {
    next(err);
  }
});

// Logged-in customer order history
router.get('/my-orders', requireAuth, async (req, res, next) => {
  try {
    const [orders] = await db.query(
      `SELECT o.id, o.order_number, o.token, o.branch_id, o.order_type, o.status, o.payment_status, o.payment_method,
              o.prep_minutes, o.estimated_ready_at, o.total, o.created_at, b.name AS branch_name
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC LIMIT 50`,
      [req.user.id]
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
          total_price: Number(it.line_total || 0),
        });
      }
      for (const o of orders) {
        o.items = byOrder.get(o.id) || [];
      }
    }

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// Guest "Find / Track My Order" lookup by full Order Number or 10-digit Phone Number
router.post('/orders/lookup', orderLookupLimiter, async (req, res, next) => {
  try {
    const query = String(req.body.query || '').trim();
    if (!query || query.length < 8) {
      return res.status(400).json({ error: 'Enter your 10-digit phone number or full order number (e.g. ORD-...).' });
    }
    const phone = normalizePhone(query);
    let orders = [];
    if (phone) {
      [orders] = await db.query(
        `SELECT o.order_number, o.token, o.status, o.total, o.created_at, o.estimated_ready_at, b.name AS branch_name
         FROM orders o JOIN branches b ON b.id = o.branch_id
         WHERE o.customer_phone = ?
         ORDER BY o.created_at DESC LIMIT 10`,
        [phone]
      );
    } else {
      [orders] = await db.query(
        `SELECT o.order_number, o.token, o.status, o.total, o.created_at, o.estimated_ready_at, b.name AS branch_name
         FROM orders o JOIN branches b ON b.id = o.branch_id
         WHERE o.order_number = ?
         ORDER BY o.created_at DESC LIMIT 5`,
        [query.toUpperCase()]
      );
    }
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// Customer "I'm Here / Curbside Check-In" notification
router.post('/orders/:orderNumber/arrived', async (req, res, next) => {
  try {
    const orderNumber = String(req.params.orderNumber || '').trim();
    const note = String(req.body.note || '').trim().slice(0, 200);
    const [[order]] = await db.query(
      'SELECT id, order_number, token, branch_id, status, customer_name, customer_arrived_at FROM orders WHERE order_number = ? LIMIT 1',
      [orderNumber]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (['completed', 'canceled', 'rejected'].includes(order.status)) {
      return res.status(400).json({ error: 'This order is already closed.' });
    }

    const arrivedAt = new Date();
    await db.query(
      'UPDATE orders SET customer_arrived_at = COALESCE(customer_arrived_at, ?), arrival_note = ? WHERE id = ?',
      [arrivedAt, note || null, order.id]
    );

    const payload = {
      id: order.id,
      order_number: order.order_number,
      token: order.token,
      branch_id: order.branch_id,
      status: order.status,
      customer_name: order.customer_name,
      customer_arrived_at: arrivedAt.toISOString(),
      arrival_note: note || null,
    };
    sse.broadcast('order.arrived', payload);
    sse.broadcast('order.updated', payload);
    res.json({ ok: true, customer_arrived_at: arrivedAt.toISOString(), arrival_note: note || null });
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
              o.prep_minutes, o.estimated_ready_at, o.ready_at,
              o.customer_arrived_at, o.arrival_note,
              o.subtotal, o.discount_total, o.loyalty_discount, o.loyalty_points_earned,
              o.tax_total, o.tip_amount, o.total, o.notes, o.created_at,
              b.name AS branch_name, b.address AS branch_address, b.city AS branch_city, b.phone AS branch_phone,
              b.ordering_paused, b.pause_reason, b.last_tablet_heartbeat_at, b.tablet_offline_threshold_mins
       FROM orders o
       JOIN branches b ON b.id = o.branch_id
       WHERE o.order_number = ? LIMIT 1`,
      [orderNumber]
    );
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const site = await getSiteSettings();
    const thresholdMins = Math.max(2, Number(order.tablet_offline_threshold_mins || 3));
    const nowMs = Date.now();
    const heartbeatStale = Boolean(
      order.last_tablet_heartbeat_at &&
      (nowMs - new Date(order.last_tablet_heartbeat_at).getTime()) > thresholdMins * 60 * 1000
    );
    const pendingTooLong = Boolean(
      order.created_at &&
      (nowMs - new Date(order.created_at).getTime()) > Math.max(3, thresholdMins) * 60 * 1000
    );
    const pausedOffline = Boolean(Number(order.ordering_paused) && /offline/i.test(String(order.pause_reason || '')));
    const kitchenCommError = order.status === 'pending' && (heartbeatStale || pausedOffline || pendingTooLong);
    const contactPhone = order.branch_phone || site.footer_phone || '';

    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.json({
      order: {
        ...order,
        branch_phone: contactPhone,
        kitchen_comm_error: kitchenCommError,
        items,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Live SSE stream scoped strictly to this single order
router.get('/orders/:orderNumber/events', async (req, res, next) => {
  try {
    const [[order]] = await db.query('SELECT id, order_number, branch_id FROM orders WHERE order_number = ? LIMIT 1', [req.params.orderNumber]);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    sse.subscribe(req, res, order.branch_id, order.order_number);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
