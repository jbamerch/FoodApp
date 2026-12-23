/**
 * Additive migration: Support dual Stripe settlement modes:
 * 1) direct_charge (Stripe Connect instant split, restaurant pays Stripe fee)
 * 2) platform_collect (Platform collects full card payment, pays Stripe fee from commission, pays out restaurant monthly/quarterly)
 */
exports.up = async function up(knex) {
  const hasMode = await knex.schema.hasColumn('orders', 'stripe_settlement_mode');
  const hasFeeEst = await knex.schema.hasColumn('orders', 'stripe_fee_estimate');
  const hasSettlementId = await knex.schema.hasColumn('orders', 'payout_settlement_id');

  if (!hasMode || !hasFeeEst || !hasSettlementId) {
    await knex.schema.alterTable('orders', (t) => {
      if (!hasMode) t.string('stripe_settlement_mode', 30).nullable();
      if (!hasFeeEst) t.decimal('stripe_fee_estimate', 10, 2).notNullable().defaultTo(0);
      if (!hasSettlementId) t.integer('payout_settlement_id').unsigned().nullable();
    });
  }

  const hasSettlements = await knex.schema.hasTable('restaurant_payout_settlements');
  if (!hasSettlements) {
    await knex.schema.createTable('restaurant_payout_settlements', (t) => {
      t.increments('id').primary();
      t.string('period_label', 120).notNullable();
      t.date('date_from').nullable();
      t.date('date_to').nullable();
      t.integer('orders_count').notNullable().defaultTo(0);
      t.decimal('gross_sales', 10, 2).notNullable().defaultTo(0);
      t.decimal('platform_commission', 10, 2).notNullable().defaultTo(0);
      t.decimal('stripe_fee_estimate', 10, 2).notNullable().defaultTo(0);
      t.decimal('platform_net_profit', 10, 2).notNullable().defaultTo(0);
      t.decimal('restaurant_payout_amount', 10, 2).notNullable().defaultTo(0);
      t.string('reference_note', 255).nullable();
      t.string('settled_by', 150).nullable();
      t.timestamp('created_at').defaultTo(knex.fn.now());
    });
  }
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty for live production safety
};
