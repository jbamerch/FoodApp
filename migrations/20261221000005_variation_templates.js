/**
 * Additive migration: add display_style and default_options_json to item_attributes
 * so variation groups can be created once in /admin/variations and bulk-assigned to menu items.
 */
exports.up = async function up(knex) {
  const hasAttrs = await knex.schema.hasTable('item_attributes');
  if (!hasAttrs) return;

  const hasDisplayStyle = await knex.schema.hasColumn('item_attributes', 'display_style');
  const hasDefaultOptions = await knex.schema.hasColumn('item_attributes', 'default_options_json');

  if (!hasDisplayStyle || !hasDefaultOptions) {
    await knex.schema.alterTable('item_attributes', (t) => {
      if (!hasDisplayStyle) {
        t.string('display_style', 20).notNullable().defaultTo('radio');
      }
      if (!hasDefaultOptions) {
        t.text('default_options_json').nullable();
      }
    });
  }

  // Backfill existing attributes from the first item currently using each attribute
  const hasVariations = await knex.schema.hasTable('item_variations');
  if (hasVariations) {
    const hasVarDisplayStyle = await knex.schema.hasColumn('item_variations', 'display_style');
    const attrs = await knex('item_attributes').whereNull('default_options_json');
    for (const attr of attrs) {
      const firstRow = await knex('item_variations')
        .where('attribute_id', attr.id)
        .orderBy('id', 'asc')
        .first();
      if (!firstRow) continue;

      const sampleRows = await knex('item_variations')
        .where({ attribute_id: attr.id, item_id: firstRow.item_id })
        .orderBy('id', 'asc');
      const options = sampleRows.map((r) => ({
        name: String(r.name || '').trim(),
        price: Number(r.price || 0),
      })).filter((o) => o.name);

      if (options.length) {
        const style = (hasVarDisplayStyle && firstRow.display_style === 'dropdown') ? 'dropdown' : 'radio';
        await knex('item_attributes')
          .where('id', attr.id)
          .update({
            display_style: style,
            default_options_json: JSON.stringify(options),
          });
      }
    }
  }
};

// Strictly non-destructive per JKMart Unraid convention
exports.down = async function down() {};
