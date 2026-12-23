/**
 * Additive migration:
 * 1) Split-shift hours buffer, order-ahead & pre-order-while-closed toggles, and holiday special hours on `branches`
 * 2) Utensils opt-in and Stripe refund tracking (`refunded_amount`, `refund_reason`, `refunded_at`) on `orders`
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('branches')) {
    const branchCols = {
      first_order_buffer_mins: (t) => t.integer('first_order_buffer_mins').notNullable().defaultTo(15),
      allow_order_ahead: (t) => t.boolean('allow_order_ahead').notNullable().defaultTo(true),
      allow_preorder_when_closed: (t) => t.boolean('allow_preorder_when_closed').notNullable().defaultTo(true),
      special_hours_json: (t) => t.text('special_hours_json').nullable(),
    };
    const missing = [];
    for (const col of Object.keys(branchCols)) {
      if (!(await knex.schema.hasColumn('branches', col))) missing.push(col);
    }
    if (missing.length) {
      await knex.schema.alterTable('branches', (t) => {
        for (const col of missing) branchCols[col](t);
      });
    }
  }

  if (await knex.schema.hasTable('orders')) {
    const orderCols = {
      include_utensils: (t) => t.boolean('include_utensils').notNullable().defaultTo(true),
      refunded_amount: (t) => t.decimal('refunded_amount', 10, 2).notNullable().defaultTo(0),
      refund_reason: (t) => t.string('refund_reason', 255).nullable(),
      refunded_at: (t) => t.dateTime('refunded_at').nullable(),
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
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty
};
