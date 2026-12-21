/**
 * Additive migration: add display_style ('radio' | 'dropdown') to item_variations
 * so admins can pick per variation group (e.g. Spice Level as dropdown, Size as radio).
 */
exports.up = async function up(knex) {
  const hasTable = await knex.schema.hasTable('item_variations');
  if (!hasTable) return;

  const hasDisplayStyle = await knex.schema.hasColumn('item_variations', 'display_style');
  if (!hasDisplayStyle) {
    await knex.schema.alterTable('item_variations', (t) => {
      t.string('display_style', 20).notNullable().defaultTo('radio');
    });
  }
};

// Strictly non-destructive per JKMart Unraid convention
exports.down = async function down() {};
