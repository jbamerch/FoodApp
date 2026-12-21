/**
 * Additive, idempotent migration for SMS phone verification (OTP) and cash-order anti-spam guardrails.
 */
exports.up = async function up(knex) {
  if (await knex.schema.hasTable('users')) {
    if (!(await knex.schema.hasColumn('users', 'phone_verified_at'))) {
      await knex.schema.alterTable('users', (t) => {
        t.dateTime('phone_verified_at').nullable();
      });
    }
    if (!(await knex.schema.hasColumn('users', 'cash_blocked'))) {
      await knex.schema.alterTable('users', (t) => {
        t.boolean('cash_blocked').notNullable().defaultTo(false);
      });
    }
    if (!(await knex.schema.hasColumn('users', 'no_show_count'))) {
      await knex.schema.alterTable('users', (t) => {
        t.integer('no_show_count').notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('phone_otps'))) {
    await knex.schema.createTable('phone_otps', (t) => {
      t.increments('id').primary();
      t.string('phone', 40).notNullable().index();
      t.string('code_hash', 255).notNullable();
      t.enu('purpose', ['register', 'checkout', 'verify']).notNullable().defaultTo('verify');
      t.dateTime('expires_at').notNullable();
      t.dateTime('verified_at').nullable();
      t.integer('attempts').notNullable().defaultTo(0);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('blocked_phones'))) {
    await knex.schema.createTable('blocked_phones', (t) => {
      t.increments('id').primary();
      t.string('phone', 40).notNullable().unique();
      t.string('reason', 255).nullable();
      t.integer('blocked_by').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
      t.timestamps(true, true);
    });
  }
};

exports.down = async function down() {
  // Strictly additive migrations in production.
};
