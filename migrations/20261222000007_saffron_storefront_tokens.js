/**
 * Additive migration: seeds Saffron & Slate storefront color tokens,
 * typography/radius preferences, and section visibility toggles.
 */
exports.up = async function up(knex) {
  const hasSettings = await knex.schema.hasTable('settings');
  if (!hasSettings) return;

  const defaults = [
    ['sf_bg_page', '#FAF7F2'],
    ['sf_bg_card', '#FFFFFF'],
    ['sf_border_card', '#EAE4DA'],
    ['sf_border_card_hover', '#EA580C'],
    ['sf_bg_header', '#FFFFFF'],
    ['sf_text_header', '#18181B'],
    ['sf_border_header', '#EAE4DA'],
    ['sf_bg_hero', '#1C1917'],
    ['sf_text_hero', '#FFFFFF'],
    ['sf_text_hero_muted', '#D6D3D1'],
    ['sf_hero_badge_bg', '#3B2314'],
    ['sf_hero_badge_text', '#FDBA74'],
    ['sf_color_primary', '#EA580C'],
    ['sf_btn_primary_bg', '#EA580C'],
    ['sf_btn_primary_text', '#FFFFFF'],
    ['sf_btn_primary_hover', '#C2410C'],
    ['sf_btn_bag_bg', '#18181B'],
    ['sf_btn_bag_text', '#FFFFFF'],
    ['sf_text_heading', '#18181B'],
    ['sf_text_body', '#57534E'],
    ['sf_text_muted', '#78716C'],
    ['sf_text_price', '#18181B'],
    ['sf_cat_active_bg', '#FFF7ED'],
    ['sf_cat_active_text', '#C2410C'],
    ['sf_badge_veg_bg', '#DCFCE7'],
    ['sf_badge_veg_text', '#15803D'],
    ['sf_badge_pop_bg', '#FFEDD5'],
    ['sf_badge_pop_text', '#C2410C'],
    ['sf_bg_footer', '#18181B'],
    ['sf_text_footer', '#D6D3D1'],
    ['sf_font_pairing', 'fraunces_jakarta'],
    ['sf_radius_style', 'modern'],
    ['sf_hero_eyebrow', 'Fresh Pickup Daily'],
    ['sf_hero_title', 'Order Fresh. Pick Up Hot.'],
    ['sf_show_brand_dot', '1'],
    ['sf_show_prep_pill', '1'],
    ['sf_show_category_icons', '0'],
    ['sf_home_show_categories', '1'],
    ['sf_home_show_featured', '1'],
    ['sf_home_show_location', '1'],
  ];

  for (const [key, val] of defaults) {
    await knex.raw(
      `INSERT IGNORE INTO settings (group_name, key_name, value) VALUES ('site', ?, ?)`,
      [key, val]
    );
  }
};

exports.down = async function down() {
  // Strictly additive migration — no destructive rollback
};
