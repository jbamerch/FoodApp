const crypto = require('crypto');

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function generateOrderNumber() {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `ORD-${datePart}-${rand}`;
}

function generateKitchenToken() {
  return String(Math.floor(100 + Math.random() * 900));
}

/**
 * Pure coupon discount calculator.
 */
function calculateCouponDiscount(subtotal, coupon) {
  if (!coupon || !coupon.is_active) return 0;
  const now = new Date();
  if (coupon.starts_at && new Date(coupon.starts_at) > now) return 0;
  if (coupon.ends_at && new Date(coupon.ends_at) < now) return 0;
  if (Number(subtotal) < Number(coupon.min_order || 0)) return 0;

  let discount = 0;
  if (coupon.discount_type === 'percentage') {
    discount = round2((Number(subtotal) * Number(coupon.discount_value)) / 100);
  } else {
    discount = round2(Number(coupon.discount_value));
  }
  if (coupon.max_discount !== null && coupon.max_discount !== undefined && Number(coupon.max_discount) > 0) {
    discount = Math.min(discount, Number(coupon.max_discount));
  }
  return Math.min(discount, Number(subtotal));
}

/**
 * Calculate line item pricing from authoritative DB records.
 * Supports optional tipAmount (added AFTER tax, never discounted)
 * and loyaltyDiscount (capped to remaining subtotal after coupon).
 */
function calculateOrderTotals(lineItems, coupon = null, defaultTaxRate = 0, options = {}) {
  let subtotal = 0;
  let taxTotal = 0;

  const computedItems = lineItems.map((line) => {
    const qty = Math.max(1, parseInt(line.quantity, 10) || 1);
    const unitPrice = round2(line.unit_price);
    const lineSub = round2(unitPrice * qty);
    const taxRate = Number(line.tax_rate ?? defaultTaxRate ?? 0);
    const taxAmount = line.tax_type === 'fixed'
      ? round2(taxRate * qty)
      : round2((lineSub * taxRate) / 100);

    subtotal += lineSub;
    taxTotal += taxAmount;
    return {
      ...line,
      quantity: qty,
      unit_price: unitPrice,
      tax_amount: taxAmount,
      line_total: round2(lineSub + taxAmount),
    };
  });

  subtotal = round2(subtotal);
  const discountTotal = calculateCouponDiscount(subtotal, coupon);
  const rawLoyalty = Math.max(0, Number(options.loyaltyDiscount || 0));
  const loyaltyDiscount = round2(Math.min(rawLoyalty, Math.max(0, subtotal - discountTotal)));
  taxTotal = round2(taxTotal);
  const rawTip = Number(options.tipAmount || 0);
  const tipAmount = Number.isFinite(rawTip) && rawTip > 0 ? round2(Math.min(rawTip, 500)) : 0;
  const total = round2(Math.max(0, subtotal - discountTotal - loyaltyDiscount + taxTotal) + tipAmount);

  return {
    items: computedItems,
    subtotal,
    discount_total: discountTotal,
    loyalty_discount: loyaltyDiscount,
    tax_total: taxTotal,
    tip_amount: tipAmount,
    total,
  };
}

module.exports = { round2, generateOrderNumber, generateKitchenToken, calculateCouponDiscount, calculateOrderTotals };
