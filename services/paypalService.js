/**
 * PayPal REST v2 integration using Node 22 built-in fetch (no extra dependency needed).
 */
function getBaseUrl() {
  return process.env.PAYPAL_MODE === 'live'
    ? 'https://api-m.paypal.com'
    : 'https://api-m.sandbox.paypal.com';
}

function isConfigured() {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
}

async function getAccessToken() {
  const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(`${getBaseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`PayPal auth failed (${res.status})`);
  const data = await res.json();
  return data.access_token;
}

async function createPayPalOrder({ amount, currency = 'CAD', orderNumber, returnUrl, cancelUrl }) {
  if (!isConfigured()) return null;
  const token = await getAccessToken();
  const res = await fetch(`${getBaseUrl()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: orderNumber,
          description: `Pickup Order ${orderNumber}`,
          amount: { currency_code: currency, value: Number(amount).toFixed(2) },
        },
      ],
      application_context: {
        return_url: returnUrl,
        cancel_url: cancelUrl,
      },
    }),
  });
  if (!res.ok) throw new Error(`PayPal create order failed (${res.status})`);
  const data = await res.json();
  const approveLink = (data.links || []).find((l) => l.rel === 'approve')?.href || null;
  return { paypalOrderId: data.id, approveUrl: approveLink };
}

async function capturePayPalOrder(paypalOrderId) {
  if (!isConfigured()) throw new Error('PayPal not configured');
  const token = await getAccessToken();
  const res = await fetch(`${getBaseUrl()}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`PayPal capture failed (${res.status})`);
  return res.json();
}

module.exports = { isConfigured, createPayPalOrder, capturePayPalOrder };
