const db = require('../config/db');

const SF_COLOR_DEFAULTS = {
  sf_bg_page: '#FAF7F2',
  sf_bg_card: '#FFFFFF',
  sf_border_card: '#EAE4DA',
  sf_border_card_hover: '#EA580C',
  sf_bg_header: '#FFFFFF',
  sf_text_header: '#18181B',
  sf_border_header: '#EAE4DA',
  sf_bg_hero: '#1C1917',
  sf_text_hero: '#FFFFFF',
  sf_text_hero_muted: '#D6D3D1',
  sf_hero_badge_bg: '#3B2314',
  sf_hero_badge_text: '#FDBA74',
  sf_color_primary: '#EA580C',
  sf_btn_primary_bg: '#EA580C',
  sf_btn_primary_text: '#FFFFFF',
  sf_btn_primary_hover: '#C2410C',
  sf_btn_bag_bg: '#18181B',
  sf_btn_bag_text: '#FFFFFF',
  sf_text_heading: '#18181B',
  sf_text_body: '#57534E',
  sf_text_muted: '#78716C',
  sf_text_price: '#18181B',
  sf_cat_active_bg: '#FFF7ED',
  sf_cat_active_text: '#C2410C',
  sf_badge_veg_bg: '#DCFCE7',
  sf_badge_veg_text: '#15803D',
  sf_badge_pop_bg: '#FFEDD5',
  sf_badge_pop_text: '#C2410C',
  sf_bg_footer: '#FFFFFF',
  sf_text_footer: '#57534E',
};

const SF_COLOR_KEYS = new Set(Object.keys(SF_COLOR_DEFAULTS));

const SF_PALETTES = {
  saffron: {
    name: 'Saffron & Slate',
    desc: 'Warm cream canvas, charcoal hero & saffron orange accents',
    colors: { ...SF_COLOR_DEFAULTS },
  },
  napoli: {
    name: 'Napoli Crimson',
    desc: 'Crisp off-white, jet-black contrast & wood-fired crimson',
    colors: {
      ...SF_COLOR_DEFAULTS,
      sf_bg_page: '#FFFDF9',
      sf_border_card: '#E5E2DC',
      sf_border_card_hover: '#C8232C',
      sf_bg_hero: '#141414',
      sf_hero_badge_bg: '#3B1517',
      sf_hero_badge_text: '#FCA5A5',
      sf_color_primary: '#C8232C',
      sf_btn_primary_bg: '#C8232C',
      sf_btn_primary_hover: '#A31B23',
      sf_cat_active_bg: '#FEF2F2',
      sf_cat_active_text: '#B91C1C',
      sf_badge_pop_bg: '#FEE2E2',
      sf_badge_pop_text: '#B91C1C',
    },
  },
  bistro: {
    name: 'Forest Bistro',
    desc: 'Linen cream, deep emerald green & warm brass accents',
    colors: {
      ...SF_COLOR_DEFAULTS,
      sf_bg_page: '#F6F1E7',
      sf_bg_card: '#FFFFFF',
      sf_border_card: '#E2D9C8',
      sf_border_card_hover: '#1B3B2B',
      sf_bg_header: '#F6F1E7',
      sf_text_header: '#1B3B2B',
      sf_border_header: '#E2D9C8',
      sf_bg_hero: '#1B3B2B',
      sf_hero_badge_bg: '#2A523E',
      sf_hero_badge_text: '#F3D899',
      sf_color_primary: '#1B3B2B',
      sf_btn_primary_bg: '#1B3B2B',
      sf_btn_primary_hover: '#132A1F',
      sf_btn_bag_bg: '#1B3B2B',
      sf_text_heading: '#1B2A22',
      sf_text_body: '#47584F',
      sf_text_price: '#9A7228',
      sf_cat_active_bg: '#E8F0EC',
      sf_cat_active_text: '#1B3B2B',
      sf_bg_footer: '#F6F1E7',
      sf_text_footer: '#47584F',
    },
  },
  midnight: {
    name: 'Midnight Gold',
    desc: 'Warm espresso dark luxury with champagne gold accents',
    colors: {
      ...SF_COLOR_DEFAULTS,
      sf_bg_page: '#14110F',
      sf_bg_card: '#1D1815',
      sf_border_card: '#332B25',
      sf_border_card_hover: '#E2B96F',
      sf_bg_header: '#14110F',
      sf_text_header: '#F7F3EC',
      sf_border_header: '#2D2520',
      sf_bg_hero: '#1D1815',
      sf_text_hero: '#F7F3EC',
      sf_text_hero_muted: '#BDB3A5',
      sf_hero_badge_bg: '#2E251A',
      sf_hero_badge_text: '#E2B96F',
      sf_color_primary: '#E2B96F',
      sf_btn_primary_bg: '#E2B96F',
      sf_btn_primary_text: '#14110F',
      sf_btn_primary_hover: '#CFA355',
      sf_btn_bag_bg: '#E2B96F',
      sf_btn_bag_text: '#14110F',
      sf_text_heading: '#F7F3EC',
      sf_text_body: '#BDB3A5',
      sf_text_muted: '#8C8275',
      sf_text_price: '#E2B96F',
      sf_cat_active_bg: '#2B231B',
      sf_cat_active_text: '#E2B96F',
      sf_badge_veg_bg: '#143322',
      sf_badge_veg_text: '#6EE7B7',
      sf_badge_pop_bg: '#332512',
      sf_badge_pop_text: '#FCD34D',
      sf_bg_footer: '#14110F',
      sf_text_footer: '#BDB3A5',
    },
  },
  minimal: {
    name: 'Pure Minimal',
    desc: 'Crisp pure white canvas with sharp ink-black buttons',
    colors: {
      ...SF_COLOR_DEFAULTS,
      sf_bg_page: '#FFFFFF',
      sf_bg_card: '#F9FAFB',
      sf_border_card: '#E5E7EB',
      sf_border_card_hover: '#111827',
      sf_bg_header: '#FFFFFF',
      sf_text_header: '#111827',
      sf_border_header: '#F3F4F6',
      sf_bg_hero: '#111827',
      sf_hero_badge_bg: '#1F2937',
      sf_hero_badge_text: '#E5E7EB',
      sf_color_primary: '#111827',
      sf_btn_primary_bg: '#111827',
      sf_btn_primary_hover: '#374151',
      sf_btn_bag_bg: '#111827',
      sf_text_heading: '#111827',
      sf_text_body: '#4B5563',
      sf_text_muted: '#6B7280',
      sf_text_price: '#111827',
      sf_cat_active_bg: '#111827',
      sf_cat_active_text: '#FFFFFF',
      sf_bg_footer: '#FFFFFF',
      sf_text_footer: '#4B5563',
    },
  },
};

const DEFAULTS = {
  theme_layout: 'saffron',
  brand_name: 'Our Kitchen',
  tagline: 'Freshly prepared dishes crafted to order for fast pickup.',
  logo_url: '',
  hero_image_url: '',
  hero_circle_image_url: '',
  hero_circle_zoom: '100',
  hero_featured_item_ids: '',
  color_primary: '#EA580C',
  color_primary_dark: '#C2410C',
  color_primary_light: '#FFF7ED',
  ...SF_COLOR_DEFAULTS,
  sf_font_pairing: 'fraunces_jakarta', // fraunces_jakarta | dmserif_inter | space_dm | cormorant_inter
  sf_radius_style: 'modern', // sharp | modern | soft
  sf_hero_eyebrow: 'Fresh Pickup Daily',
  sf_hero_title: 'Order Fresh. Pick Up Hot.',
  sf_show_brand_dot: '1',
  sf_show_prep_pill: '1',
  sf_show_category_icons: '0',
  sf_home_show_categories: '1',
  sf_home_show_featured: '1',
  sf_home_show_location: '1',
  nav_show_home: '1',
  nav_show_menu: '1',
  nav_show_offers: '0',
  nav_show_kiosk: '0',
  nav_show_lang: '1',
  footer_address: '123 Main Street',
  footer_phone: '(555) 123-4567',
  footer_email: 'hello@restaurant.com',
  footer_hours: 'Mon–Sun: 11:00 AM – 10:00 PM',
  footer_copyright: '',
  footer_show_newsletter: '0',
  social_instagram: '',
  social_facebook: '',
  require_phone_verify_on_signup: '1',
  require_phone_verify_for_cash: '1',
  cash_dollar_cap: '60',
  max_open_cash_orders: '1',
  hero_animations_enabled: '0',
  menu_show_images: '1',
  menu_variation_style: 'radio', // 'radio' | 'dropdown'
  allergy_warning_enabled: '1',
  allergy_warning_text: 'Allergy Notice: Our kitchen prepares dishes containing tree nuts, peanuts, dairy, wheat/gluten, soy, sesame, and shellfish. While we take care with dietary requests, cross-contact may occur. Please list any severe food allergies in Order Notes or call us before ordering.',
  commitment_enabled: '1',
  commitment_eyebrow: 'Our Craft',
  commitment_title: 'Why Guests Love Us',
  commitment_box1_icon: 'restaurant_menu',
  commitment_box1_title: 'Authentic Recipes',
  commitment_box1_desc: 'Time-honored preparation methods made fresh from scratch.',
  commitment_box2_icon: 'eco',
  commitment_box2_title: 'Fresh Ingredients',
  commitment_box2_desc: 'Quality produce and hand-roasted spices in every dish.',
  commitment_box3_icon: 'timer',
  commitment_box3_title: 'Fast Pickup',
  commitment_box3_desc: 'Order online, customize your meal, and pick up hot with zero wait.',
  commitment_box4_icon: 'volunteer_activism',
  commitment_box4_title: 'Warm Hospitality',
  commitment_box4_desc: 'Friendly service and careful attention to every special request.',
  // Phase 1: Reliability, Alerts & Customer SMS
  owner_alert_phone: '',
  owner_alert_email: '',
  escalation_sms_seconds: '60',
  escalation_voice_seconds: '120',
  customer_sms_updates: '1',
  admin_global_alarm_enabled: '1',
  alarm_allow_silence: '1',
  wifi_drop_alarm_enabled: '1',
  wifi_drop_allow_silence: '1',
  wifi_drop_silence_seconds: '60',
  wifi_drop_grace_seconds: '0',
  ready_pickup_alert_minutes: '30',
  tablet_show_busy_mode: '1',
  tablet_show_pause_controls: '1',
  tablet_show_test_beep: '1',
  tablet_show_quick86: '1',
  tablet_card_size: 'compact', // 'compact' | 'detailed'
  unavailable_daily_reminder_hour: '9',
  // Order Status Screen (OSS) — Visible Pending / Preparing Orders
  oss_show_pending: '0',
  oss_show_accepted: '1',
  oss_show_preparing: '1',
  // Customer Order Status Tracker Visibility
  status_show_pending: '1',
  status_show_accepted: '1',
  status_show_preparing: '1',
  status_show_ready: '1',
  status_show_completed: '1',
  checkin_enabled: '1',
  checkin_show_note_input: '1',
  // Phase 3: Tipping, Loyalty, Bag Reward Progress Bar, Gift Cards & Google Review Nudge
  tip_enabled: '1',
  tip_presets: '10,15,18,20',
  loyalty_enabled: '1',
  loyalty_points_per_dollar: '10',
  loyalty_redeem_points_unit: '100',
  loyalty_redeem_dollar_value: '1',
  bag_reward_enabled: '0',
  bag_reward_threshold: '35',
  bag_reward_label: 'a Free Garlic Naan',
  gift_cards_enabled: '1',
  review_nudge_enabled: '0',
  review_nudge_delay_mins: '60',
  google_review_url: '',
  // Smart Auto-Busy Mode (automatically increases prep ETA during rush)
  auto_busy_enabled: '0',
  auto_busy_threshold_1: '5',
  auto_busy_extra_1: '10',
  auto_busy_threshold_2: '10',
  auto_busy_extra_2: '20',
  // Phase 4: Nightly Z-Report
  z_report_enabled: '0',
  z_report_hour: '23',
  // Universal SMTP Email (Hostinger, Gmail, Brevo, Custom)
  smtp_enabled: '0',
  smtp_provider: 'hostinger',
  smtp_host: 'smtp.hostinger.com',
  smtp_port: '465',
  smtp_secure: '1',
  smtp_user: '',
  smtp_pass: '',
  smtp_from_name: '',
  smtp_from_email: '',
  // Super Admin Feature Modules (1 = enabled, 0 = hidden & disabled for restaurant)
  module_pos_enabled: '1',
  module_kds_enabled: '1',
  module_oss_enabled: '1',
  module_tables_enabled: '1',
  module_extras_enabled: '1',
  module_printers_enabled: '1',
  // Stripe Credit Card Config (Direct Charge Instant Split vs Platform Collect Periodic Payout)
  stripe_settlement_mode: 'direct_charge', // 'direct_charge' | 'platform_collect'
  stripe_payout_schedule: 'monthly', // 'weekly' | 'biweekly' | 'monthly' | 'quarterly'
  stripe_connect_enabled: '0',
  stripe_connect_account_id: '',
  stripe_currency: 'usd',
  platform_fee_percent: '5',
  platform_fee_fixed: '0',
  platform_fee_basis: 'subtotal', // 'subtotal' | 'subtotal_tax'
  platform_keep_tips: '0',
};

const LAYOUT_DEFAULTS = {
  saffron: { primary: '#EA580C', dark: '#C2410C', light: '#FFF7ED' },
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
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 234, g: 88, b: 12 };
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
  const validLayouts = new Set(['saffron', 'foodking', 'modern_bold', 'royal', 'bistro']);
  const validFonts = new Set(['fraunces_jakarta', 'dmserif_inter', 'space_dm', 'cormorant_inter']);
  const validRadii = new Set(['sharp', 'modern', 'soft']);
  const updates = {};

  for (const [k, v] of Object.entries(input)) {
    if (!ALLOWED_KEYS.has(k)) continue;
    let val = String(v ?? '').trim();
    if (k === 'theme_layout' && !validLayouts.has(val)) val = 'saffron';
    if (k === 'sf_font_pairing' && !validFonts.has(val)) val = 'fraunces_jakarta';
    if (k === 'sf_radius_style' && !validRadii.has(val)) val = 'modern';
    if (k === 'menu_variation_style' && !['radio', 'dropdown'].includes(val)) val = 'radio';
    if ((k === 'color_primary' || SF_COLOR_KEYS.has(k)) && !/^#[0-9a-fA-F]{6}$/.test(val)) continue;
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
    if (k === 'wifi_drop_silence_seconds') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 5 ? String(Math.min(3600, n)) : '60';
    }
    if (k === 'wifi_drop_grace_seconds') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(600, n)) : '0';
    }
    if (k === 'bag_reward_threshold') {
      const n = Number(val);
      val = Number.isFinite(n) && n >= 1 ? String(Math.min(500, n)) : '35';
    }
    if (k === 'review_nudge_delay_mins') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 5 ? String(Math.min(1440, n)) : '60';
    }
    if (['auto_busy_threshold_1', 'auto_busy_threshold_2', 'auto_busy_extra_1', 'auto_busy_extra_2'].includes(k)) {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(120, n)) : '10';
    }
    if (k === 'tablet_card_size' && !['compact', 'detailed'].includes(val)) val = 'compact';
    if (k === 'ready_pickup_alert_minutes') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(720, n)) : '30';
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
    if (k === 'z_report_hour' || k === 'unavailable_daily_reminder_hour') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 0 && n <= 23 ? String(n) : (k === 'z_report_hour' ? '23' : '9');
    }
    if (k === 'stripe_settlement_mode' && !['direct_charge', 'platform_collect'].includes(val)) val = 'direct_charge';
    if (k === 'stripe_payout_schedule' && !['weekly', 'biweekly', 'monthly', 'quarterly'].includes(val)) val = 'monthly';
    if (k === 'stripe_currency' && !['usd', 'cad'].includes(val.toLowerCase())) val = 'usd';
    if (k === 'stripe_currency') val = val.toLowerCase();
    if (k === 'platform_fee_basis' && !['subtotal', 'subtotal_tax'].includes(val)) val = 'subtotal';
    if (k === 'platform_fee_percent') {
      const n = Number(val);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(50, n)) : '0';
    }
    if (k === 'platform_fee_fixed') {
      const n = Number(val);
      val = Number.isFinite(n) && n >= 0 ? String(Math.min(50, n)) : '0';
    }
    if (k === 'stripe_connect_account_id' && val && !val.startsWith('acct_')) {
      val = '';
    }
    if (k === 'smtp_provider' && !['hostinger', 'gmail', 'brevo', 'custom'].includes(val)) val = 'custom';
    if (k === 'smtp_port') {
      const n = parseInt(val, 10);
      val = Number.isFinite(n) && n >= 1 && n <= 65535 ? String(n) : '465';
    }
    if (k === 'smtp_pass' && (!val || val === '••••••••')) {
      // Never wipe an already-saved SMTP password when saving other settings
      continue;
    }
    updates[k] = val;
  }

  // Keep legacy color_primary synced with sf_color_primary
  const primaryHex = updates.sf_color_primary || updates.color_primary;
  if (primaryHex) {
    updates.color_primary = primaryHex;
    updates.sf_color_primary = primaryHex;
    if (!updates.color_primary_dark) updates.color_primary_dark = darkenHex(primaryHex, 0.16);
    if (!updates.color_primary_light) updates.color_primary_light = lightenHex(primaryHex, 0.88);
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
  res.locals.sfPalettes = SF_PALETTES;
  next();
}

module.exports = {
  DEFAULTS,
  SF_COLOR_DEFAULTS,
  SF_PALETTES,
  LAYOUT_DEFAULTS,
  getSiteSettings,
  saveSiteSettings,
  siteSettingsMiddleware,
};
