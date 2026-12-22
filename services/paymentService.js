/**
 * Pluggable payment adapter registry for mixed payments: Stripe (Direct Charges / Connect), PayPal, Cash at Pickup.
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

/**
 * Pure calculator for Stripe Connect Direct Charge splits.
 * Customer is charged ONCE on the restaurant's Connected Account (restaurant pays Stripe's 2.9% + $0.30).
 * Platform automatically receives `applicationFeeCents` (`application_fee_amount`).
 */
function calculateDirectChargeSplit({
  subtotal = 0,
  discountTotal = 0,
  loyaltyDiscount = 0,
  taxTotal = 0,
  tipAmount = 0,
  total = 0,
  feePercent = 0,
  feeFixed = 0,
  feeBasis = 'subtotal', // 'subtotal' | 'subtotal_tax'
  keepTips = false,
} = {}) {
  const totalCents = Math.max(0, Math.round(Number(total || 0) * 100));
  if (totalCents <= 0) {
    return {
      totalCents: 0,
      applicationFeeCents: 0,
      platformFeeAmount: 0,
      restaurantGrossAmount: 0,
      tipIncludedInFee: false,
    };
  }

  const netFood = Math.max(0, Number(subtotal || 0) - Number(discountTotal || 0) - Number(loyaltyDiscount || 0));
  const basisDollars = feeBasis === 'subtotal_tax' ? (netFood + Math.max(0, Number(taxTotal || 0))) : netFood;
  const pct = Math.max(0, Math.min(50, Number(feePercent || 0)));
  const fixed = Math.max(0, Number(feeFixed || 0));
  const tip = Math.max(0, Number(tipAmount || 0));

  const rawFeeDollars = (basisDollars * (pct / 100)) + fixed + (keepTips ? tip : 0);
  // Stripe requires application_fee_amount < total charge amount
  const maxAllowedCents = Math.max(0, totalCents - 1);
  const applicationFeeCents = Math.min(maxAllowedCents, Math.max(0, Math.round(rawFeeDollars * 100)));
  const platformFeeAmount = Number((applicationFeeCents / 100).toFixed(2));
  const restaurantGrossAmount = Number(((totalCents - applicationFeeCents) / 100).toFixed(2));

  return {
    totalCents,
    applicationFeeCents,
    platformFeeAmount,
    restaurantGrossAmount,
    tipIncludedInFee: Boolean(keepTips && tip > 0),
  };
}

async function createConnectOnboardingLink({ accountId, refreshUrl, returnUrl, brandName, email, country = 'US' }) {
  const stripe = getStripeClient();
  if (!stripe) throw new Error('STRIPE_SECRET_KEY is not configured in environment variables');

  let acctId = String(accountId || '').trim();
  if (!acctId.startsWith('acct_')) {
    const account = await stripe.accounts.create({
      type: 'standard',
      country: String(country || 'US').toUpperCase(),
      email: email || undefined,
      business_profile: brandName ? { name: brandName } : undefined,
    });
    acctId = account.id;
  }

  const link = await stripe.accountLinks.create({
    account: acctId,
    refresh_url: refreshUrl,
    return_url: returnUrl,
    type: 'account_onboarding',
  });

  return { accountId: acctId, onboardingUrl: link.url };
}

async function getConnectAccountStatus(accountId) {
  const stripe = getStripeClient();
  const acctId = String(accountId || '').trim();
  if (!stripe || !acctId.startsWith('acct_')) {
    return { connected: false, configured: Boolean(stripe) };
  }
  try {
    const acct = await stripe.accounts.retrieve(acctId);
    return {
      connected: true,
      configured: true,
      accountId: acct.id,
      charges_enabled: Boolean(acct.charges_enabled),
      payouts_enabled: Boolean(acct.payouts_enabled),
      details_submitted: Boolean(acct.details_submitted),
      business_name: acct.business_profile?.name || acct.settings?.dashboard?.display_name || '',
    };
  } catch (err) {
    return { connected: false, configured: true, error: err.message };
  }
}

module.exports = {
  getStripeClient,
  getEnabledProviders,
  calculateDirectChargeSplit,
  createConnectOnboardingLink,
  getConnectAccountStatus,
};
