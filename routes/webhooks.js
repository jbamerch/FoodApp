const express = require('express');
const { getStripeClient } = require('../services/paymentService');

const router = express.Router();

// Mounted with express.raw({ type: 'application/json' }) BEFORE express.json() in index.js
router.post('/stripe', (req, res) => {
  const stripe = getStripeClient();
  const sig = req.headers['stripe-signature'];
  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!stripe || !secret) {
    return res.status(503).json({ error: 'Stripe webhook not configured' });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig, secret);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  // Phase 3 will update order payment_status & insert into transactions
  console.log('[Stripe Webhook]', event.type);
  res.json({ received: true });
});

module.exports = router;
