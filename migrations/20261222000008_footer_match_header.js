/**
 * Updates default footer colors from the initial dark seed (#18181B/#D6D3D1)
 * to match the clean header (#FFFFFF/#57534E) unless the owner already customized them.
 */
exports.up = async function up(knex) {
  const hasSettings = await knex.schema.hasTable('settings');
  if (!hasSettings) return;

  await knex('settings')
    .where({ group_name: 'site', key_name: 'sf_bg_footer', value: '#18181B' })
    .update({ value: '#FFFFFF' });

  await knex('settings')
    .where({ group_name: 'site', key_name: 'sf_text_footer', value: '#D6D3D1' })
    .update({ value: '#57534E' });
};

exports.down = async function down() {};
