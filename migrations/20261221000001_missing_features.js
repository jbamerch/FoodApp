/**
 * Additive, idempotent migration completing remaining FoodKing feature parity
 * (offers, item_addons, sliders, subscribers, messages, kiosks, wallet, OTP/resets, notification logs).
 */
exports.up = async function up(knex) {
  // Add wallet balance to users if missing
  if (await knex.schema.hasTable('users')) {
    const hasBalance = await knex.schema.hasColumn('users', 'balance');
    if (!hasBalance) {
      await knex.schema.alterTable('users', (t) => {
        t.decimal('balance', 10, 2).notNullable().defaultTo(0);
      });
    }
  }

  if (!(await knex.schema.hasTable('offers'))) {
    await knex.schema.createTable('offers', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().nullable().references('id').inTable('branches').onDelete('SET NULL');
      t.string('name', 140).notNullable();
      t.string('slug', 140).notNullable().unique();
      t.decimal('discount_percent', 5, 2).notNullable().defaultTo(0);
      t.string('image_url', 255).nullable();
      t.dateTime('starts_at').nullable();
      t.dateTime('ends_at').nullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('offer_items'))) {
    await knex.schema.createTable('offer_items', (t) => {
      t.integer('offer_id').unsigned().notNullable().references('id').inTable('offers').onDelete('CASCADE');
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.primary(['offer_id', 'item_id']);
    });
  }

  if (!(await knex.schema.hasTable('item_addons'))) {
    await knex.schema.createTable('item_addons', (t) => {
      t.increments('id').primary();
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.integer('addon_item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.unique(['item_id', 'addon_item_id']);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('sliders'))) {
    await knex.schema.createTable('sliders', (t) => {
      t.increments('id').primary();
      t.string('title', 160).notNullable();
      t.string('subtitle', 255).nullable();
      t.string('image_url', 255).nullable();
      t.string('link_url', 255).nullable();
      t.integer('sort_order').notNullable().defaultTo(0);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('subscribers'))) {
    await knex.schema.createTable('subscribers', (t) => {
      t.increments('id').primary();
      t.string('email', 160).notNullable().unique();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('messages'))) {
    await knex.schema.createTable('messages', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('subject', 160).nullable();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('message_histories'))) {
    await knex.schema.createTable('message_histories', (t) => {
      t.increments('id').primary();
      t.integer('message_id').unsigned().notNullable().references('id').inTable('messages').onDelete('CASCADE');
      t.integer('sender_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.text('body').notNullable();
      t.boolean('is_read').notNullable().defaultTo(false);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('kiosk_machines'))) {
    await knex.schema.createTable('kiosk_machines', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.string('name', 120).notNullable();
      t.string('machine_code', 60).notNullable().unique();
      t.string('passcode_hash', 255).notNullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('wallet_transactions'))) {
    await knex.schema.createTable('wallet_transactions', (t) => {
      t.increments('id').primary();
      t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.integer('order_id').unsigned().nullable().references('id').inTable('orders').onDelete('SET NULL');
      t.enu('type', ['credit', 'debit']).notNullable();
      t.decimal('amount', 10, 2).notNullable();
      t.string('note', 255).nullable();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('password_resets'))) {
    await knex.schema.createTable('password_resets', (t) => {
      t.increments('id').primary();
      t.string('email', 160).notNullable().index();
      t.string('code', 12).notNullable();
      t.dateTime('expires_at').notNullable();
      t.boolean('used').notNullable().defaultTo(false);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('notification_logs'))) {
    await knex.schema.createTable('notification_logs', (t) => {
      t.increments('id').primary();
      t.enu('channel', ['email', 'sms', 'push']).notNullable();
      t.string('recipient', 160).notNullable();
      t.string('subject', 160).nullable();
      t.text('body').notNullable();
      t.enu('status', ['sent', 'logged', 'failed']).notNullable().defaultTo('logged');
      t.timestamps(true, true);
    });
  }
};

exports.down = async function down() {
  // Strictly additive migrations in production.
};
