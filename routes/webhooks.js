const express = require('express');
const db = require('../config/db');
const { getStripeClient } = require('../services/paymentService');
const sse = require('../services/sseService');
const growthRoutes = require('./growth');

const router = express.Router();

// Mounted with express.raw({ type: 'application/json' }) BEFORE express.json() in index.js
// Supports both Platform webhooks (STRIPE_WEBHOOK_SECRET) and Connected Account Direct Charge webhooks (STRIPE_CONNECT_WEBHOOK_SECRET)
router.post('/stripe', async (req, res) => {
  const stripe = getStripeClient();
  const sig = req.headers['stripe-signature'];
  const secrets = [
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
    process.env.STRIPE_WEBHOOK_SECRET,
  ].filter(Boolean);

  if (!stripe || !secrets.length) {
    return res.status(503).json({ error: 'Stripe webhook not configured' });
  }

  let event = null;
  let lastErr = null;
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, secret);
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!event) {
    return res.status(400).send(`Webhook Error: ${lastErr ? lastErr.message : 'Invalid signature'}`);
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      if (session.metadata?.type === 'gift_card' && session.id) {
        const [[gc]] = await db.query('SELECT * FROM gift_cards WHERE stripe_session_id = ? LIMIT 1', [session.id]);
        if (gc && gc.status === 'pending') {
          await growthRoutes.activateGiftCard(gc);
        }
      }
      const orderId = Number(session.metadata?.order_id);
      if (orderId) {
        await db.query("UPDATE orders SET payment_status = 'paid' WHERE id = ?", [orderId]);
        await db.query(
          "UPDATE transactions SET status = 'succeeded', raw_payload = ? WHERE provider_ref = ?",
          [JSON.stringify(session), session.id]
        );
        const [[order]] = await db.query('SELECT id, order_number, branch_id, status, payment_status FROM orders WHERE id = ?', [orderId]);
        if (order) sse.broadcast('order.updated', order);
      }
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[Stripe Webhook DB Error]', err.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

module.exports = router;
