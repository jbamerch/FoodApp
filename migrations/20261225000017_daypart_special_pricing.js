/**
 * Additive migration: Daypart / Lunch Special Pricing
 * - Category schedule_mode ('hide_outside' | 'special_pricing'), schedule_discount_type ('percent' | 'fixed'),
 *   schedule_discount_value, schedule_label (e.g. 'Lunch Special', 'Happy Hour')
 * - Item special_price (overrides category discount rule during scheduled hours)
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('item_categories')) {
    const catCols = {
      schedule_mode: (t) => t.string('schedule_mode', 24).notNullable().defaultTo('hide_outside'),
      schedule_discount_type: (t) => t.string('schedule_discount_type', 16).nullable(),
      schedule_discount_value: (t) => t.decimal('schedule_discount_value', 10, 2).notNullable().defaultTo(0),
      schedule_label: (t) => t.string('schedule_label', 60).nullable(),
    };
    const missing = [];
    for (const col of Object.keys(catCols)) {
      if (!(await knex.schema.hasColumn('item_categories', col))) missing.push(col);
    }
    if (missing.length) {
      await knex.schema.alterTable('item_categories', (t) => {
        for (const col of missing) catCols[col](t);
      });
    }
  }

  if (await knex.schema.hasTable('items')) {
    if (!(await knex.schema.hasColumn('items', 'special_price'))) {
      await knex.schema.alterTable('items', (t) => {
        t.decimal('special_price', 10, 2).nullable();
      });
    }
  }
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty
};
