/**
 * Additive migration: add is_main and operating_hours to branches.
 * Strictly additive and idempotent for safe Unraid upgrades.
 */
exports.up = async function up(knex) {
  const hasBranches = await knex.schema.hasTable('branches');
  if (!hasBranches) return;

  const hasIsMain = await knex.schema.hasColumn('branches', 'is_main');
  const hasOperatingHours = await knex.schema.hasColumn('branches', 'operating_hours');

  if (!hasIsMain || !hasOperatingHours) {
    await knex.schema.alterTable('branches', (t) => {
      if (!hasIsMain) {
        t.boolean('is_main').notNullable().defaultTo(false);
      }
      if (!hasOperatingHours) {
        t.text('operating_hours').nullable();
      }
    });
  }

  // Ensure at least one branch is marked as Main if any branch exists
  const existingMain = await knex('branches').where('is_main', 1).first();
  if (!existingMain) {
    const firstBranch = await knex('branches')
      .orderBy('is_active', 'desc')
      .orderBy('id', 'asc')
      .first();
    if (firstBranch) {
      await knex('branches').where('id', firstBranch.id).update({ is_main: 1 });
    }
  }
};

// Strictly non-destructive per JKMart Unraid convention
exports.down = async function down() {};
