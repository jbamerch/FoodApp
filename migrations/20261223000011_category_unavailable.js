/**
 * Additive migration: allows marking whole categories or individual items unavailable
 * with timestamps so daily reminder emails run until marked back available.
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('item_categories')) {
    const hasUnavail = await knex.schema.hasColumn('item_categories', 'unavailable_today');
    const hasSince = await knex.schema.hasColumn('item_categories', 'unavailable_since');
    if (!hasUnavail || !hasSince) {
      await knex.schema.alterTable('item_categories', (t) => {
        if (!hasUnavail) t.boolean('unavailable_today').notNullable().defaultTo(false);
        if (!hasSince) t.dateTime('unavailable_since').nullable();
      });
    }
  }

  if (await knex.schema.hasTable('items')) {
    const hasItemSince = await knex.schema.hasColumn('items', 'sold_out_since');
    if (!hasItemSince) {
      await knex.schema.alterTable('items', (t) => {
        t.dateTime('sold_out_since').nullable();
      });
    }
  }
};

exports.down = async function down() {
  // Strictly additive migration
};
