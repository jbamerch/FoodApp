/**
 * Additive migration for Batch 2 Growth, Menu Power-Ups & SaaS Scaling:
 * 1) Post-pickup review nudge & gift card columns on `orders`
 * 2) Allergen & dietary tags on `items`
 * 3) Daypart / scheduled availability on `item_categories`
 * 4) `gift_cards` and `audit_logs` tables
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('orders')) {
    const orderCols = {
      completed_at: (t) => t.dateTime('completed_at').nullable(),
      review_nudge_sent_at: (t) => t.dateTime('review_nudge_sent_at').nullable(),
      gift_card_code: (t) => t.string('gift_card_code', 32).nullable(),
      gift_card_discount: (t) => t.decimal('gift_card_discount', 10, 2).notNullable().defaultTo(0),
    };
    const missing = [];
    for (const col of Object.keys(orderCols)) {
      if (!(await knex.schema.hasColumn('orders', col))) missing.push(col);
    }
    if (missing.length) {
      await knex.schema.alterTable('orders', (t) => {
        for (const col of missing) orderCols[col](t);
      });
    }
  }

  if (await knex.schema.hasTable('items')) {
    if (!(await knex.schema.hasColumn('items', 'allergen_tags'))) {
      await knex.schema.alterTable('items', (t) => {
        t.string('allergen_tags', 255).nullable();
      });
    }
  }

  if (await knex.schema.hasTable('item_categories')) {
    const catCols = {
      schedule_enabled: (t) => t.boolean('schedule_enabled').notNullable().defaultTo(false),
      schedule_days: (t) => t.string('schedule_days', 60).nullable(),
      schedule_start: (t) => t.string('schedule_start', 8).nullable(),
      schedule_end: (t) => t.string('schedule_end', 8).nullable(),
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

  if (!(await knex.schema.hasTable('gift_cards'))) {
    await knex.schema.createTable('gift_cards', (t) => {
      t.increments('id').primary();
      t.string('code', 32).notNullable().unique();
      t.decimal('initial_amount', 10, 2).notNullable().defaultTo(0);
      t.decimal('balance', 10, 2).notNullable().defaultTo(0);
      t.string('purchaser_name', 120).nullable();
      t.string('purchaser_email', 160).nullable();
      t.string('recipient_name', 120).nullable();
      t.string('recipient_email', 160).nullable();
      t.text('message').nullable();
      t.string('stripe_session_id', 160).nullable();
      t.string('status', 20).notNullable().defaultTo('pending'); // pending | active | depleted | disabled
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('audit_logs'))) {
    await knex.schema.createTable('audit_logs', (t) => {
      t.increments('id').primary();
      t.integer('actor_user_id').unsigned().nullable();
      t.string('actor_name', 120).nullable();
      t.string('actor_email', 160).nullable();
      t.string('action', 80).notNullable();
      t.string('target_type', 60).nullable();
      t.string('target_id', 80).nullable();
      t.string('summary', 255).notNullable();
      t.json('details_json').nullable();
      t.string('ip_address', 64).nullable();
      t.timestamp('created_at').defaultTo(knex.fn.now());
    });
  }
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty
};
