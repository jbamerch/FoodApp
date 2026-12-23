/**
 * Additive migration: Add ready_at timestamp to orders so we accurately track
 * how long a Ready order has been waiting for pickup (independent of payment/other updates).
 */
exports.up = async function up(knex) {
  const hasReadyAt = await knex.schema.hasColumn('orders', 'ready_at');
  if (!hasReadyAt) {
    await knex.schema.alterTable('orders', (t) => {
      t.dateTime('ready_at').nullable();
    });
  }
};

exports.down = async function down() {
  // Non-destructive rollback intentionally left empty
};
