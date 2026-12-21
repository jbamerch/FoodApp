/**
 * Idempotent, additive initial schema for FoodApp.
 * Multi-branch, multi-language, pickup-first (delivery columns/types kept extensible for later).
 */
exports.up = async function up(knex) {
  // 1. Languages
  if (!(await knex.schema.hasTable('languages'))) {
    await knex.schema.createTable('languages', (t) => {
      t.increments('id').primary();
      t.string('code', 10).notNullable().unique();
      t.string('name', 60).notNullable();
      t.enu('direction', ['ltr', 'rtl']).notNullable().defaultTo('ltr');
      t.boolean('is_default').notNullable().defaultTo(false);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 2. Branches (multi-branch support)
  if (!(await knex.schema.hasTable('branches'))) {
    await knex.schema.createTable('branches', (t) => {
      t.increments('id').primary();
      t.string('name', 120).notNullable();
      t.string('slug', 120).notNullable().unique();
      t.string('email', 120);
      t.string('phone', 40);
      t.string('address', 255);
      t.string('city', 100);
      t.string('state', 100);
      t.string('postal_code', 30);
      t.decimal('latitude', 10, 7);
      t.decimal('longitude', 10, 7);
      t.string('timezone', 60).notNullable().defaultTo('America/Toronto');
      t.boolean('pickup_enabled').notNullable().defaultTo(true);
      t.boolean('delivery_enabled').notNullable().defaultTo(false);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 3. Roles & Permissions (default-deny RBAC)
  if (!(await knex.schema.hasTable('roles'))) {
    await knex.schema.createTable('roles', (t) => {
      t.increments('id').primary();
      t.string('name', 50).notNullable().unique();
      t.string('label', 80).notNullable();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('permissions'))) {
    await knex.schema.createTable('permissions', (t) => {
      t.increments('id').primary();
      t.string('name', 80).notNullable().unique();
      t.string('description', 200);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('role_permissions'))) {
    await knex.schema.createTable('role_permissions', (t) => {
      t.integer('role_id').unsigned().notNullable().references('id').inTable('roles').onDelete('CASCADE');
      t.integer('permission_id').unsigned().notNullable().references('id').inTable('permissions').onDelete('CASCADE');
      t.primary(['role_id', 'permission_id']);
    });
  }

  // 4. Users
  if (!(await knex.schema.hasTable('users'))) {
    await knex.schema.createTable('users', (t) => {
      t.increments('id').primary();
      t.integer('role_id').unsigned().notNullable().references('id').inTable('roles');
      t.integer('branch_id').unsigned().nullable().references('id').inTable('branches').onDelete('SET NULL');
      t.string('name', 120).notNullable();
      t.string('email', 160).notNullable().unique();
      t.string('phone', 40);
      t.string('password_hash', 255).notNullable();
      t.string('preferred_language', 10).notNullable().defaultTo('en');
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 5. Taxes
  if (!(await knex.schema.hasTable('taxes'))) {
    await knex.schema.createTable('taxes', (t) => {
      t.increments('id').primary();
      t.string('name', 80).notNullable();
      t.string('code', 30);
      t.decimal('rate', 8, 4).notNullable().defaultTo(0);
      t.enu('type', ['percentage', 'fixed']).notNullable().defaultTo('percentage');
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 6. Menu Catalog + Multi-language Translations
  if (!(await knex.schema.hasTable('item_categories'))) {
    await knex.schema.createTable('item_categories', (t) => {
      t.increments('id').primary();
      t.string('slug', 120).notNullable().unique();
      t.string('image_url', 255);
      t.integer('sort_order').notNullable().defaultTo(0);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('item_category_translations'))) {
    await knex.schema.createTable('item_category_translations', (t) => {
      t.increments('id').primary();
      t.integer('category_id').unsigned().notNullable().references('id').inTable('item_categories').onDelete('CASCADE');
      t.string('language_code', 10).notNullable();
      t.string('name', 120).notNullable();
      t.text('description');
      t.unique(['category_id', 'language_code']);
    });
  }

  if (!(await knex.schema.hasTable('items'))) {
    await knex.schema.createTable('items', (t) => {
      t.increments('id').primary();
      t.integer('category_id').unsigned().notNullable().references('id').inTable('item_categories');
      t.integer('tax_id').unsigned().nullable().references('id').inTable('taxes').onDelete('SET NULL');
      t.string('slug', 140).notNullable().unique();
      t.decimal('price', 10, 2).notNullable().defaultTo(0);
      t.enu('dietary_type', ['veg', 'non_veg', 'vegan', 'other']).notNullable().defaultTo('other');
      t.string('image_url', 255);
      t.boolean('is_featured').notNullable().defaultTo(false);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.integer('sort_order').notNullable().defaultTo(0);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('item_translations'))) {
    await knex.schema.createTable('item_translations', (t) => {
      t.increments('id').primary();
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.string('language_code', 10).notNullable();
      t.string('name', 160).notNullable();
      t.text('description');
      t.text('caution');
      t.unique(['item_id', 'language_code']);
    });
  }

  if (!(await knex.schema.hasTable('branch_items'))) {
    await knex.schema.createTable('branch_items', (t) => {
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.decimal('price_override', 10, 2).nullable();
      t.boolean('is_available').notNullable().defaultTo(true);
      t.primary(['branch_id', 'item_id']);
    });
  }

  if (!(await knex.schema.hasTable('item_attributes'))) {
    await knex.schema.createTable('item_attributes', (t) => {
      t.increments('id').primary();
      t.string('name', 80).notNullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('item_variations'))) {
    await knex.schema.createTable('item_variations', (t) => {
      t.increments('id').primary();
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.integer('attribute_id').unsigned().notNullable().references('id').inTable('item_attributes');
      t.string('name', 100).notNullable();
      t.decimal('price', 10, 2).notNullable().defaultTo(0);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('item_extras'))) {
    await knex.schema.createTable('item_extras', (t) => {
      t.increments('id').primary();
      t.integer('item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.string('name', 100).notNullable();
      t.decimal('price', 10, 2).notNullable().defaultTo(0);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 7. Dining Tables (QR dine-in ordering)
  if (!(await knex.schema.hasTable('dining_tables'))) {
    await knex.schema.createTable('dining_tables', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.string('name', 80).notNullable();
      t.string('slug', 120).notNullable().unique();
      t.integer('seat_capacity').notNullable().defaultTo(4);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 8. Branch Time Slots (pickup windows)
  if (!(await knex.schema.hasTable('time_slots'))) {
    await knex.schema.createTable('time_slots', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.integer('day_of_week').notNullable(); // 0=Sun..6=Sat
      t.time('opening_time').notNullable();
      t.time('closing_time').notNullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 9. Coupons & Offers
  if (!(await knex.schema.hasTable('coupons'))) {
    await knex.schema.createTable('coupons', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().nullable().references('id').inTable('branches').onDelete('SET NULL');
      t.string('code', 60).notNullable().unique();
      t.string('name', 120).notNullable();
      t.enu('discount_type', ['percentage', 'fixed']).notNullable().defaultTo('percentage');
      t.decimal('discount_value', 10, 2).notNullable().defaultTo(0);
      t.decimal('min_order', 10, 2).notNullable().defaultTo(0);
      t.decimal('max_discount', 10, 2).nullable();
      t.dateTime('starts_at').nullable();
      t.dateTime('ends_at').nullable();
      t.integer('usage_limit').nullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 10. Payment Methods (mix: stripe, paypal, cash, extensible)
  if (!(await knex.schema.hasTable('payment_methods'))) {
    await knex.schema.createTable('payment_methods', (t) => {
      t.increments('id').primary();
      t.string('slug', 40).notNullable().unique();
      t.string('name', 80).notNullable();
      t.boolean('is_enabled').notNullable().defaultTo(true);
      t.integer('sort_order').notNullable().defaultTo(0);
      t.timestamps(true, true);
    });
  }

  // 11. Orders & Immutable Snapshots (Pickup-first, Delivery extensible)
  if (!(await knex.schema.hasTable('orders'))) {
    await knex.schema.createTable('orders', (t) => {
      t.increments('id').primary();
      t.string('order_number', 40).notNullable().unique();
      t.string('token', 20).nullable();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches');
      t.integer('user_id').unsigned().nullable().references('id').inTable('users').onDelete('SET NULL');
      t.integer('dining_table_id').unsigned().nullable().references('id').inTable('dining_tables').onDelete('SET NULL');
      t.enu('order_type', ['pickup', 'pos', 'dine_in', 'delivery']).notNullable().defaultTo('pickup');
      t.enu('source', ['web', 'app', 'pos', 'table_qr']).notNullable().defaultTo('web');
      t.enu('status', ['pending', 'accepted', 'preparing', 'ready', 'completed', 'canceled', 'rejected'])
        .notNullable()
        .defaultTo('pending');
      t.enu('payment_status', ['unpaid', 'paid', 'refunded']).notNullable().defaultTo('unpaid');
      t.string('payment_method', 40).notNullable().defaultTo('cash');
      t.string('customer_name', 120).nullable();
      t.string('customer_phone', 40).nullable();
      t.string('customer_email', 160).nullable();
      t.dateTime('scheduled_pickup_at').nullable();
      t.decimal('subtotal', 10, 2).notNullable().defaultTo(0);
      t.decimal('discount_total', 10, 2).notNullable().defaultTo(0);
      t.decimal('tax_total', 10, 2).notNullable().defaultTo(0);
      t.decimal('total', 10, 2).notNullable().defaultTo(0);
      t.text('notes').nullable();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('order_items'))) {
    await knex.schema.createTable('order_items', (t) => {
      t.increments('id').primary();
      t.integer('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.integer('item_id').unsigned().nullable().references('id').inTable('items').onDelete('SET NULL');
      t.string('item_name', 160).notNullable(); // snapshotted
      t.integer('quantity').notNullable().defaultTo(1);
      t.decimal('unit_price', 10, 2).notNullable().defaultTo(0);
      t.decimal('tax_amount', 10, 2).notNullable().defaultTo(0);
      t.decimal('line_total', 10, 2).notNullable().defaultTo(0);
      t.json('variations_json').nullable();
      t.json('extras_json').nullable();
      t.text('instructions').nullable();
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('transactions'))) {
    await knex.schema.createTable('transactions', (t) => {
      t.increments('id').primary();
      t.integer('order_id').unsigned().notNullable().references('id').inTable('orders').onDelete('CASCADE');
      t.string('payment_method', 40).notNullable();
      t.string('provider_ref', 160).nullable();
      t.decimal('amount', 10, 2).notNullable().defaultTo(0);
      t.string('currency', 10).notNullable().defaultTo('CAD');
      t.enu('status', ['pending', 'succeeded', 'failed', 'refunded']).notNullable().defaultTo('pending');
      t.json('raw_payload').nullable();
      t.timestamps(true, true);
    });
  }

  // 12. Settings & CMS Pages
  if (!(await knex.schema.hasTable('settings'))) {
    await knex.schema.createTable('settings', (t) => {
      t.increments('id').primary();
      t.string('group_name', 60).notNullable();
      t.string('key_name', 100).notNullable();
      t.text('value').nullable();
      t.unique(['group_name', 'key_name']);
      t.timestamps(true, true);
    });
  }

  if (!(await knex.schema.hasTable('pages'))) {
    await knex.schema.createTable('pages', (t) => {
      t.increments('id').primary();
      t.string('slug', 120).notNullable().unique();
      t.string('language_code', 10).notNullable().defaultTo('en');
      t.string('title', 160).notNullable();
      t.text('content_html').nullable();
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }
};

exports.down = async function down() {
  // Strictly additive migrations in production; intentionally no destructive drops.
};
