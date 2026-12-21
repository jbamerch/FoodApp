/**
 * Pluggable payment adapter registry for mixed payments: Stripe, PayPal, Cash at Pickup.
 * Secrets are strictly read from environment variables (never stored plaintext in DB).
 */
const stripeLib = require('stripe');

function getStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  return stripeLib(process.env.STRIPE_SECRET_KEY);
}

function getEnabledProviders() {
  return [
    { slug: 'stripe', name: 'Card (Stripe)', configured: Boolean(process.env.STRIPE_SECRET_KEY) },
    { slug: 'paypal', name: 'PayPal', configured: Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) },
    { slug: 'cash', name: 'Pay at Pickup', configured: true },
  ];
}

module.exports = { getStripeClient, getEnabledProviders };
