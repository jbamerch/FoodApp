const db = require('../config/db');

const DEFAULTS = {
  theme_layout: 'royal', // 'royal' (#4, default) | 'foodking' (#2) | 'modern_bold' (#3) | 'bistro' (#5)
  brand_name: 'Jai Indian Restaurant',
  tagline: 'Authentic flavors, freshly prepared for pickup.',
  logo_url: '',
  hero_image_url: '',
  hero_circle_image_url: '',
  hero_circle_zoom: '100',
  hero_featured_item_ids: '',
  color_primary: '#D4AF37',
  color_primary_dark: '#B08D1F',
  color_primary_light: '#2A2512',
  nav_show_home: '1',
  nav_show_menu: '1',
  nav_show_offers: '1',
  nav_show_kiosk: '1',
  nav_show_lang: '1',
  footer_address: '123 Main Street',
  footer_phone: '(555) 123-4567',
  footer_email: 'hello@restaurant.com',
  footer_hours: 'Mon–Sun: 11:00 AM – 10:00 PM',
  footer_copyright: '',
  footer_show_newsletter: '1',
  social_instagram: '',
  social_facebook: '',
  require_phone_verify_on_signup: '1',
  require_phone_verify_for_cash: '1',
  cash_dollar_cap: '60',
  max_open_cash_orders: '1',
  hero_animations_enabled: '1',
  menu_show_images: '1',
  menu_variation_style: 'radio', // 'radio' | 'dropdown'
  commitment_enabled: '1',
  commitment_eyebrow: 'Our Commitment',
  commitment_title: 'The Jai Standard',
  commitment_box1_icon: 'restaurant_menu',
  commitment_box1_title: 'Authentic Recipes',
  commitment_box1_desc: 'Time-honored preparation methods passed through generations.',
  commitment_box2_icon: 'eco',
  commitment_box2_title: 'Fresh Spices',
  commitment_box2_desc: 'Premium spices imported directly from the Indian subcontinent.',
  commitment_box3_icon: 'outdoor_grill',
  commitment_box3_title: 'Clay Tandoor',
  commitment_box3_desc: 'Traditional oven cooking for that authentic smoky signature flavor.',
  commitment_box4_icon: 'volunteer_activism',
  commitment_box4_title: 'Warm Service',
  commitment_box4_desc: 'Experience "Atithi Devo Bhava" - Guest is God in our tradition.',
  // Phase 1: Reliability, Alerts & Customer SMS
  owner_alert_phone: '',
  owner_alert_email: '',
  escalation_sms_seconds: '60',
  escalation_voice_seconds: '120',
  customer_sms_updates: '1',
  // Phase 3: Tipping & Loyalty
  tip_enabled: '1',
  tip_presets: '10,15,18,20',
  loyalty_enabled: '1',
  loyalty_points_per_dollar: '10',
  loyalty_redeem_points_unit: '100',
  loyalty_redeem_dollar_value: '1',
  // Phase 4: Nightly Z-Report
  z_report_enabled: '0',
  z_report_hour: '23',
};

const LAYOUT_DEFAULTS = {
  foodking: { primary: '#FF006B', dark: '#D9005B', light: '#FFE6F0' },
  modern_bold: { primary: '#A16207', dark: '#854D0E', light: '#FEF3C7' },
  royal: { primary: '#D4AF37', dark: '#B08D1F', light: '#2A2512' },
  bistro: { primary: '#B84A39', dark: '#963A2C', light: '#F8E7E4' },
};

const ALLOWED_KEYS = new Set(Object.keys(DEFAULTS));
let cache = null;
let cacheTime = 0;

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 255, g: 0, b: 107 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function darkenHex(hex, amount = 0.16) {
  const { r, g, b } = hexToRgb(hex);
  const f = (v) => Math.max(0, Math.round(v * (1 - amount))).toString(16).padStart(2, '0');
  return `#${f(r)}${f(g)}${f(b)}`;
}

function lightenHex(hex, amount = 0.88) {
  const { r, g, b } = hexToRgb(hex);
  const f = (v) => Math.min(255, Math.round(v + (255 - v) * amount)).toString(16).padStart(2, '0');
  return `#${f(r)}${f(g)}${f(b)}`;
}

async function getSiteSettings(forceRefresh = false) {
  if (!forceRefresh && cache && Date.now() - cacheTime < 15000) return cache;
  try {
    const [rows] = await db.query("SELECT key_name, value FROM settings WHERE group_name = 'site'");
    const merged = { ...DEFAULTS };
    for (const r of rows) {
      if (ALLOWED_KEYS.has(r.key_name) && r.value !== null && r.value !== undefined) {
        merged[r.key_name] = r.value;
      }
    }
    cache = merged;
    cacheTime = Date.now();
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

async function saveSiteSettings(input = {}) {
  const validLayouts = new Set(['foodking', 'modern_bold', 'royal', 'bistro']);
  const updates = {};

  for (const [k, v] of Object.entries(input)) {
    if (!ALLOWED_KEYS.has(k)) continue;
    let val = String(v ?? '').trim();
    if (k === 'theme_layout' && !validLayouts.has(val)) val = 'royal';
    if (k === 'menu_variation_style' && !['radio', 'dropdown'].includes(val)) val = 'radio';
    if (k === 'color_primary' && !/^#[0-9a-fA-F]{6}$/.test(val)) continue;
    if (k === 'cash_dollar_cap') {
      const n = Number(val);
      val = Number.isFinite(n) && n >= 0 ? String(n) : '0';
    }
    if (k === 'max_open_cash_orders') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 ? String(n) : '0';
    }
    if (k === 'hero_circle_zoom') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) ? String(Math.min(180, Math.max(100, n))) : '100';
    }
    if (k === 'hero_featured_item_ids') {
      const ids = [...new Set(val.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isInteger(n) && n > 0))];
      val = ids.join(',');
    }
    if (k === 'escalation_sms_seconds' || k === 'escalation_voice_seconds') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(3600, n)) : '0';
    }
    if (k === 'tip_presets') {
      const nums = [...new Set(val.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0 && n <= 100))];
      val = nums.length ? nums.join(',') : '10,15,18,20';
    }
    if (k === 'loyalty_points_per_dollar' || k === 'loyalty_redeem_dollar_value') {
      const n = Number(val);
      val = Number.isFinite(n) && n >= 0 ? String(n) : '1';
    }
    if (k === 'loyalty_redeem_points_unit') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 1 ? String(n) : '100';
    }
    if (k === 'z_report_hour') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 && n <= 23 ? String(n) : '23';
    }
    updates[k] = val;
  }

  // Auto-derive dark/light shades from primary if not explicitly provided
  if (updates.color_primary) {
    if (!updates.color_primary_dark) updates.color_primary_dark = darkenHex(updates.color_primary, 0.16);
    if (!updates.color_primary_light) {
      updates.color_primary_light = (updates.theme_layout === 'royal')
        ? darkenHex(updates.color_primary, 0.72)
        : lightenHex(updates.color_primary, 0.88);
    }
  }

  for (const [k, val] of Object.entries(updates)) {
    await db.query(
      `INSERT INTO settings (group_name, key_name, value)
       VALUES ('site', ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value)`,
      [k, val]
    );
  }

  cache = null;
  return getSiteSettings(true);
}

async function siteSettingsMiddleware(_req, res, next) {
  res.locals.site = await getSiteSettings();
  res.locals.layoutDefaults = LAYOUT_DEFAULTS;
  next();
}

module.exports = {
  DEFAULTS,
  LAYOUT_DEFAULTS,
  getSiteSettings,
  saveSiteSettings,
  siteSettingsMiddleware,
};
