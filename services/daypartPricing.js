/**
 * Shared Daypart / Lunch Special Pricing evaluator used by both:
 * - GET /api/menu (storefront display)
 * - POST /api/orders (server-side checkout price enforcement)
 *
 * Priority during an active scheduled window:
 * 1) Item `special_price` (overrides category rule)
 * 2) Category `schedule_discount_type` ('percent' | 'fixed') + `schedule_discount_value`
 * 3) Regular price (automatically restored outside scheduled hours)
 */
const { DAY_KEYS, getLocalClock } = require('./storeAvailability');

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/**
 * Build a local `{ dayKey, minutesFromMidnight }` clock either from an explicit
 * scheduled pickup slot (`YYYY-MM-DD HH:MM:SS` in branch local time) or `now`.
 */
function getEvaluationClock(scheduledPickupAt, timeZone, now = new Date()) {
  if (scheduledPickupAt) {
    const m = String(scheduledPickupAt).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (m) {
      const [, yr, mo, dy, hr, mn] = m.map(Number);
      const dt = new Date(Date.UTC(yr, mo - 1, dy, 12, 0, 0));
      return {
        dayKey: DAY_KEYS[dt.getUTCDay()],
        minutesFromMidnight: hr * 60 + mn,
      };
    }
  }
  const c = getLocalClock(now, timeZone);
  return { dayKey: c.dayKey, minutesFromMidnight: c.minutesFromMidnight };
}

function isCategoryWindowActive(cat, clock) {
  if (!cat || !Number(cat.schedule_enabled)) return false;
  const days = String(cat.schedule_days || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  if (days.length && !days.includes(clock.dayKey)) return false;
  if (cat.schedule_start && cat.schedule_end) {
    const startM = toMinutes(cat.schedule_start);
    const endM = toMinutes(cat.schedule_end);
    if (endM > startM) {
      return clock.minutesFromMidnight >= startM && clock.minutesFromMidnight < endM;
    }
    return clock.minutesFromMidnight >= startM || clock.minutesFromMidnight < endM;
  }
  return true;
}

function isCategoryVisible(cat, clock) {
  if (!cat || !Number(cat.schedule_enabled)) return true;
  const mode = cat.schedule_mode || 'hide_outside';
  if (mode === 'special_pricing') return true; // stays visible all day; prices switch during window
  return isCategoryWindowActive(cat, clock);
}

function resolveEffectiveItemPrice(item, cat, clock) {
  const regularPrice = Number(item.effective_price ?? item.price ?? 0);
  const windowActive = isCategoryWindowActive(cat, clock);
  const label = String(cat?.schedule_label || '').trim() || 'Special';

  if (windowActive) {
    // Priority 1: Explicit per-item Special / Lunch Price overrides category rule
    const itemSpecial = item.special_price !== null && item.special_price !== undefined && item.special_price !== ''
      ? Number(item.special_price)
      : null;
    if (itemSpecial !== null && Number.isFinite(itemSpecial) && itemSpecial > 0) {
      return {
        price: Number(itemSpecial.toFixed(2)),
        regular_price: Number(regularPrice.toFixed(2)),
        is_special_active: itemSpecial < regularPrice - 0.001,
        special_label: label,
      };
    }

    // Priority 2: Category scheduled discount (% or $ off)
    const dType = String(cat?.schedule_discount_type || '').toLowerCase();
    const dVal = Number(cat?.schedule_discount_value || 0);
    if (dType === 'percent' && dVal > 0 && dVal <= 95) {
      const discounted = Math.max(0, Number((regularPrice * (1 - dVal / 100)).toFixed(2)));
      return {
        price: discounted,
        regular_price: Number(regularPrice.toFixed(2)),
        is_special_active: discounted < regularPrice - 0.001,
        special_label: label,
      };
    }
    if (dType === 'fixed' && dVal > 0) {
      const discounted = Math.max(0, Number((regularPrice - dVal).toFixed(2)));
      return {
        price: discounted,
        regular_price: Number(regularPrice.toFixed(2)),
        is_special_active: discounted < regularPrice - 0.001,
        special_label: label,
      };
    }
  }

  return {
    price: Number(regularPrice.toFixed(2)),
    regular_price: Number(regularPrice.toFixed(2)),
    is_special_active: false,
    special_label: null,
  };
}

module.exports = {
  getEvaluationClock,
  isCategoryWindowActive,
  isCategoryVisible,
  resolveEffectiveItemPrice,
};
