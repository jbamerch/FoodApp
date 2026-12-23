/**
 * Additive migration for Standout Customer Experience features:
 * 1) Curbside / "I'm Here" Check-In (`customer_arrived_at`, `arrival_note` on `orders`)
 * 2) Saved Favorite Dishes (`customer_favorites`)
 * 3) Collaborative Group Ordering (`group_carts`, `group_cart_items`)
 */
exports.up = async function up(knex) {
  const hasArrivedAt = await knex.schema.hasColumn('orders', 'customer_arrived_at');
  const hasArrivalNote = await knex.schema.hasColumn('orders', 'arrival_note');
  if (!hasArrivedAt || !hasArrivalNote) {
    await knex.schema.alterTable('orders', (t) => {
      if (!hasArrivedAt) t.dateTime('customer_arrived_at').nullable();
      if (!hasArrivalNote) t.string('arrival_note', 200).nullable();
    });
  }

  if (!(await knex.schema.hasTable('customer_favorites'))) {
    await knex.schema.createTable('customer_favorites', (t) => {
      t.increments('id').primary();
      t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.timestamp('created_at').defaultTo(knex.fn.now());
      t.unique(['user_id', 'item_id']);
    });
  }

  if (!(await knex.schema.hasTable('group_carts'))) {
    await knex.schema.createTable('group_carts', (t) => {
      t.increments('id').primary();
      t.string('code', 20).notNullable().unique();
      t.integer('branch_id').unsigned().nullable();
      t.string('host_name', 100).notNullable().defaultTo('Host');
      t.string('status', 20).notNullable().defaultTo('open'); // open | closed
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('group_cart_items'))) {
    await knex.schema.createTable('group_cart_items', (t) => {
      t.increments('id').primary();
      t.integer('group_cart_id').unsigned().notNullable().references('id').inTable('group_carts').onDelete('CASCADE');
      t.string('participant_name', 80).notNullable().defaultTo('Guest');
      t.integer('item_id').unsigned().notNullable();
      t.string('item_name', 160).notNullable();
      t.decimal('base_price', 10, 2).notNullable().defaultTo(0);
      t.integer('quantity').notNullable().defaultTo(1);
      t.json('variation_ids_json').nullable();
      t.json('variation_details_json').nullable();
      t.json('extra_ids_json').nullable();
      t.json('extra_details_json').nullable();
      t.text('notes').nullable();
      t.decimal('line_total', 10, 2).notNullable().defaultTo(0);
      t.timestamp('created_at').defaultTo(knex.fn.now());
    });
  }
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty
};
