/**
 * Additive, idempotent migration for:
 * - Phase 1: Order Receiver Tablet, Heartbeat Outage Guard, Open/Closed Hours,
 *            Scheduled Pickup, Busy Mode, Quick 86 Sold-Out, Escalation Timers
 * - Phase 3: Tipping, Loyalty Points, Smart Cart Upsells
 * - Phase 4: Thermal Kitchen Printers (Star CloudPRNT, PrintNode, Browser) & Print Jobs
 */
exports.up = async function up(knex) {
  // 1. branches operational & outage columns
  if (await knex.schema.hasTable('branches')) {
    const branchCols = {
      ordering_paused: (t) => t.boolean('ordering_paused').notNullable().defaultTo(false),
      pause_until: (t) => t.dateTime('pause_until').nullable(),
      pause_reason: (t) => t.string('pause_reason', 255).nullable(),
      busy_extra_minutes: (t) => t.integer('busy_extra_minutes').notNullable().defaultTo(0),
      default_prep_minutes: (t) => t.integer('default_prep_minutes').notNullable().defaultTo(20),
      max_orders_per_slot: (t) => t.integer('max_orders_per_slot').notNullable().defaultTo(0),
      weekly_hours_json: (t) => t.text('weekly_hours_json').nullable(),
      enforce_hours: (t) => t.boolean('enforce_hours').notNullable().defaultTo(false),
      last_tablet_heartbeat_at: (t) => t.dateTime('last_tablet_heartbeat_at').nullable(),
      tablet_offline_alerted_at: (t) => t.dateTime('tablet_offline_alerted_at').nullable(),
      auto_pause_on_tablet_offline: (t) => t.boolean('auto_pause_on_tablet_offline').notNullable().defaultTo(false),
      tablet_offline_threshold_mins: (t) => t.integer('tablet_offline_threshold_mins').notNullable().defaultTo(3),
      alert_phone: (t) => t.string('alert_phone', 40).nullable(),
      alert_email: (t) => t.string('alert_email', 160).nullable(),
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

  // 2. items Quick 86 sold_out_today
  if (await knex.schema.hasTable('items')) {
    if (!(await knex.schema.hasColumn('items', 'sold_out_today'))) {
      await knex.schema.alterTable('items', (t) => {
        t.boolean('sold_out_today').notNullable().defaultTo(false);
      });
    }
  }

  // 3. orders tipping, ETA, loyalty, escalation tracking
  if (await knex.schema.hasTable('orders')) {
    const orderCols = {
      tip_amount: (t) => t.decimal('tip_amount', 10, 2).notNullable().defaultTo(0),
      prep_minutes: (t) => t.integer('prep_minutes').nullable(),
      estimated_ready_at: (t) => t.dateTime('estimated_ready_at').nullable(),
      loyalty_points_earned: (t) => t.integer('loyalty_points_earned').notNullable().defaultTo(0),
      loyalty_points_redeemed: (t) => t.integer('loyalty_points_redeemed').notNullable().defaultTo(0),
      loyalty_discount: (t) => t.decimal('loyalty_discount', 10, 2).notNullable().defaultTo(0),
      sms_escalated_at: (t) => t.dateTime('sms_escalated_at').nullable(),
      voice_escalated_at: (t) => t.dateTime('voice_escalated_at').nullable(),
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

  // 4. users loyalty_points
  if (await knex.schema.hasTable('users')) {
    if (!(await knex.schema.hasColumn('users', 'loyalty_points'))) {
      await knex.schema.alterTable('users', (t) => {
        t.integer('loyalty_points').notNullable().defaultTo(0);
      });
    }
  }

  // 5. loyalty_transactions
  if (!(await knex.schema.hasTable('loyalty_transactions'))) {
    await knex.schema.createTable('loyalty_transactions', (t) => {
      t.increments('id').primary();
      t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.integer('order_id').unsigned().nullable().references('id').inTable('orders').onDelete('SET NULL');
      t.enu('type', ['earn', 'redeem', 'adjust']).notNullable();
      t.integer('points').notNullable();
      t.string('note', 255).nullable();
      t.timestamp('created_at').defaultTo(knex.fn.now());
    });
  }

  // 6. item_upsells ("Goes Well With")
  if (!(await knex.schema.hasTable('item_upsells'))) {
    await knex.schema.createTable('item_upsells', (t) => {
      t.increments('id').primary();
      t.integer('source_item_id').unsigned().nullable().references('id').inTable('items').onDelete('CASCADE');
      t.integer('source_category_id').unsigned().nullable().references('id').inTable('item_categories').onDelete('CASCADE');
      t.integer('upsell_item_id').unsigned().notNullable().references('id').inTable('items').onDelete('CASCADE');
      t.integer('sort_order').notNullable().defaultTo(0);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.timestamps(true, true);
    });
  }

  // 7. printers (Star CloudPRNT, PrintNode, Browser)
  if (!(await knex.schema.hasTable('printers'))) {
    await knex.schema.createTable('printers', (t) => {
      t.increments('id').primary();
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.string('name', 120).notNullable();
      t.enu('provider', ['cloudprnt', 'printnode', 'browser']).notNullable().defaultTo('cloudprnt');
      t.string('mac_address', 64).nullable();
      t.string('printnode_printer_id', 80).nullable();
      t.enu('auto_print_on', ['created', 'accepted', 'manual']).notNullable().defaultTo('created');
      t.integer('paper_width').notNullable().defaultTo(48);
      t.integer('copies').notNullable().defaultTo(1);
      t.boolean('is_active').notNullable().defaultTo(true);
      t.dateTime('last_poll_at').nullable();
      t.timestamps(true, true);
    });
  }

  // 8. print_jobs
  if (!(await knex.schema.hasTable('print_jobs'))) {
    await knex.schema.createTable('print_jobs', (t) => {
      t.increments('id').primary();
      t.integer('printer_id').unsigned().notNullable().references('id').inTable('printers').onDelete('CASCADE');
      t.integer('order_id').unsigned().nullable().references('id').inTable('orders').onDelete('SET NULL');
      t.integer('branch_id').unsigned().notNullable().references('id').inTable('branches').onDelete('CASCADE');
      t.string('job_token', 64).notNullable().unique();
      t.enu('status', ['pending', 'printing', 'printed', 'failed']).notNullable().defaultTo('pending');
      t.text('content_text').notNullable();
      t.string('error_message', 255).nullable();
      t.integer('attempts').notNullable().defaultTo(0);
      t.timestamp('created_at').defaultTo(knex.fn.now());
      t.dateTime('printed_at').nullable();
    });
  }
};

// Strictly non-destructive per JKMart Unraid convention
exports.down = async function down() {};
