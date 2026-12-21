const bcrypt = require('bcryptjs');
const { ROLES, PERMISSIONS, ROLE_DEFAULT_PERMISSIONS } = require('../config/permissions');

exports.seed = async function seed(knex) {
  // 1. Languages
  const languages = [
    { code: 'en', name: 'English', direction: 'ltr', is_default: true, is_active: true },
    { code: 'hi', name: 'हिन्दी (Hindi)', direction: 'ltr', is_default: false, is_active: true },
    { code: 'pa', name: 'ਪੰਜਾਬੀ (Punjabi)', direction: 'ltr', is_default: false, is_active: true },
  ];
  for (const lang of languages) {
    const exists = await knex('languages').where({ code: lang.code }).first();
    if (!exists) await knex('languages').insert(lang);
  }

  // 2. Default Branch
  let mainBranch = await knex('branches').where({ slug: 'main' }).first();
  if (!mainBranch) {
    const [id] = await knex('branches').insert({
      name: 'Main Branch',
      slug: 'main',
      pickup_enabled: true,
      delivery_enabled: false,
      timezone: 'America/Toronto',
      is_active: true,
    });
    mainBranch = { id };
  }

  // 3. Roles
  const roleMap = {};
  for (const roleName of Object.values(ROLES)) {
    let role = await knex('roles').where({ name: roleName }).first();
    if (!role) {
      const label = roleName.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      const [id] = await knex('roles').insert({ name: roleName, label });
      role = { id };
    }
    roleMap[roleName] = role.id;
  }

  // 4. Permissions
  const permMap = {};
  for (const permName of PERMISSIONS) {
    let perm = await knex('permissions').where({ name: permName }).first();
    if (!perm) {
      const [id] = await knex('permissions').insert({ name: permName, description: permName });
      perm = { id };
    }
    permMap[permName] = perm.id;
  }

  // 5. Role -> Permissions
  for (const [roleName, permNames] of Object.entries(ROLE_DEFAULT_PERMISSIONS)) {
    const roleId = roleMap[roleName];
    for (const pName of permNames) {
      const permissionId = permMap[pName];
      const exists = await knex('role_permissions').where({ role_id: roleId, permission_id: permissionId }).first();
      if (!exists) {
        await knex('role_permissions').insert({ role_id: roleId, permission_id: permissionId });
      }
    }
  }

  // 6. Payment Methods (Mix: Stripe, PayPal, Cash at Pickup)
  const paymentMethods = [
    { slug: 'stripe', name: 'Credit / Debit Card (Stripe)', is_enabled: true, sort_order: 1 },
    { slug: 'paypal', name: 'PayPal', is_enabled: true, sort_order: 2 },
    { slug: 'cash', name: 'Pay at Pickup', is_enabled: true, sort_order: 3 },
  ];
  for (const pm of paymentMethods) {
    const exists = await knex('payment_methods').where({ slug: pm.slug }).first();
    if (!exists) await knex('payment_methods').insert(pm);
  }

  // 7. Initial Admin User (only if email not present)
  const adminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'admin@example.com';
  const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'change_me_admin';
  const existingAdmin = await knex('users').where({ email: adminEmail }).first();
  if (!existingAdmin) {
    const passwordHash = await bcrypt.hash(adminPassword, 12);
    await knex('users').insert({
      role_id: roleMap[ROLES.ADMIN],
      branch_id: mainBranch.id,
      name: 'Administrator',
      email: adminEmail,
      password_hash: passwordHash,
      preferred_language: 'en',
      is_active: true,
    });
  }
};
