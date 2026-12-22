/**
 * Additive migration: seeds new page & component-level permissions into `permissions`
 * and assigns defaults to existing `admin` and `branch_manager` roles.
 */
const { PERMISSIONS, ROLE_DEFAULT_PERMISSIONS } = require('../config/permissions');

exports.up = async function up(knex) {
  const hasPerms = await knex.schema.hasTable('permissions');
  const hasRoles = await knex.schema.hasTable('roles');
  const hasRP = await knex.schema.hasTable('role_permissions');
  if (!hasPerms || !hasRoles || !hasRP) return;

  for (const name of PERMISSIONS) {
    await knex.raw('INSERT IGNORE INTO permissions (name) VALUES (?)', [name]);
  }

  const permRows = await knex('permissions').select('id', 'name');
  const permIdByName = new Map(permRows.map((p) => [p.name, p.id]));
  const roles = await knex('roles').select('id', 'name');

  for (const role of roles) {
    const defaults = ROLE_DEFAULT_PERMISSIONS[role.name];
    if (!Array.isArray(defaults) || !defaults.length) continue;
    for (const pName of defaults) {
      const pid = permIdByName.get(pName);
      if (pid) {
        await knex.raw(
          'INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)',
          [role.id, pid]
        );
      }
    }
  }
};

exports.down = async function down() {
  // Strictly additive migration
};
