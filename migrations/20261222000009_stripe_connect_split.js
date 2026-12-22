/**
 * Additive migration: Stripe Connect Direct Charge payment splitting
 * (restaurant pays 2.9% + $0.30 Stripe fee; platform receives application_fee_amount).
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('branches')) {
    const hasBranchAcct = await knex.schema.hasColumn('branches', 'stripe_connect_account_id');
    if (!hasBranchAcct) {
      await knex.schema.alterTable('branches', (t) => {
        t.string('stripe_connect_account_id', 100).nullable();
      });
    }
  }

  if (await knex.schema.hasTable('orders')) {
    const hasFee = await knex.schema.hasColumn('orders', 'platform_fee_amount');
    const hasPayout = await knex.schema.hasColumn('orders', 'restaurant_payout_amount');
    const hasAcct = await knex.schema.hasColumn('orders', 'stripe_connect_account_id');
    await knex.schema.alterTable('orders', (t) => {
      if (!hasFee) t.decimal('platform_fee_amount', 10, 2).notNullable().defaultTo(0);
      if (!hasPayout) t.decimal('restaurant_payout_amount', 10, 2).notNullable().defaultTo(0);
      if (!hasAcct) t.string('stripe_connect_account_id', 100).nullable();
    });
  }

  if (await knex.schema.hasTable('settings')) {
    const defaults = [
      ['stripe_connect_enabled', '0'],
      ['stripe_connect_account_id', ''],
      ['stripe_currency', 'usd'],
      ['platform_fee_percent', '5'],
      ['platform_fee_fixed', '0'],
      ['platform_fee_basis', 'subtotal'],
      ['platform_keep_tips', '0'],
    ];
    for (const [k, v] of defaults) {
      await knex.raw(
        `INSERT IGNORE INTO settings (group_name, key_name, value) VALUES ('site', ?, ?)`,
        [k, v]
      );
    }
  }
};

exports.down = async function down() {
  // Strictly additive migration
};
