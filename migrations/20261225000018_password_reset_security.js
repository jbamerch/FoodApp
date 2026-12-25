/**
 * Additive migration: widen password_resets.code to hold bcrypt hashes and track failed attempts.
 */
exports.up = async function up(knex) {
  if (!(await knex.schema.hasTable('password_resets'))) return;

  const hasAttempts = await knex.schema.hasColumn('password_resets', 'attempts');
  if (!hasAttempts) {
    await knex.schema.alterTable('password_resets', (t) => {
      t.integer('attempts').unsigned().notNullable().defaultTo(0);
    });
  }

  // Widen code column to store 60-char bcrypt hashes cleanly
  await knex.raw('ALTER TABLE password_resets MODIFY COLUMN code VARCHAR(120) NOT NULL');
};

exports.down = async function down() {
  // Additive migration — no destructive rollback
};
