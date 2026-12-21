/**
 * Idempotent starter menu seed for Jai Indian Restaurant.
 * Only inserts categories/items if item_categories is currently empty.
 */
exports.seed = async function seed(knex) {
  const existing = await knex('item_categories').count('id as count').first();
  if (existing && Number(existing.count) > 0) return;

  // Attributes
  let spiceAttr = await knex('item_attributes').where({ name: 'Spice Level' }).first();
  if (!spiceAttr) {
    const [id] = await knex('item_attributes').insert({ name: 'Spice Level', is_active: true });
    spiceAttr = { id };
  }

  const categoriesData = [
    {
      slug: 'appetizers',
      sort_order: 1,
      tr: {
        en: { name: 'Appetizers', description: 'Crispy starters & street favorites' },
        hi: { name: 'ऐपेटाइज़र', description: 'कुरकुरे स्टार्टर और स्ट्रीट फूड' },
        pa: { name: 'ਐਪੇਟਾਈਜ਼ਰ', description: 'ਕਰਾਰੇ ਸਟਾਰਟਰ ਅਤੇ ਸਟ੍ਰੀਟ ਫੂਡ' },
      },
    },
    {
      slug: 'curries',
      sort_order: 2,
      tr: {
        en: { name: 'Signature Curries', description: 'Slow-cooked house curries' },
        hi: { name: 'स्पेशल करी', description: 'धीमी आँच पर पकी हुई करी' },
        pa: { name: 'ਸਪੈਸ਼ਲ ਕਰੀ', description: 'ਹੌਲੀ ਅੱਗ ਤੇ ਪੱਕੀਆਂ ਕਰੀਆਂ' },
      },
    },
    {
      slug: 'breads',
      sort_order: 3,
      tr: {
        en: { name: 'Tandoori Breads', description: 'Freshly baked in clay oven' },
        hi: { name: 'तंदूरी रोटी / नान', description: 'मिट्टी के तंदूर में ताज़ा बेक' },
        pa: { name: 'ਤੰਦੂਰੀ ਰੋਟੀ / ਨਾਨ', description: 'ਤੰਦੂਰ ਵਿੱਚ ਤਾਜ਼ਾ ਬਣਿਆ' },
      },
    },
  ];

  const catIds = {};
  for (const c of categoriesData) {
    const [id] = await knex('item_categories').insert({ slug: c.slug, sort_order: c.sort_order, is_active: true });
    catIds[c.slug] = id;
    for (const [code, val] of Object.entries(c.tr)) {
      await knex('item_category_translations').insert({ category_id: id, language_code: code, ...val });
    }
  }

  const itemsData = [
    {
      category: 'appetizers',
      slug: 'veg-samosa',
      price: 6.99,
      dietary_type: 'vegan',
      is_featured: true,
      tr: {
        en: { name: 'Vegetable Samosa (2 pcs)', description: 'Crispy pastry filled with spiced potatoes and peas.' },
        hi: { name: 'वेज समोसा (2 पीस)', description: 'मसालेदार आलू और मटर से भरे कुरकुरे समोसे।' },
        pa: { name: 'ਵੈਜ ਸਮੋਸਾ (2 ਪੀਸ)', description: 'ਮਸਾਲੇਦਾਰ ਆਲੂ ਤੇ ਮਟਰ ਨਾਲ ਭਰੇ ਕਰਾਰੇ ਸਮੋਸੇ।' },
      },
      extras: [{ name: 'Extra Tamarind Chutney', price: 1.5 }, { name: 'Extra Mint Chutney', price: 1.5 }],
    },
    {
      category: 'curries',
      slug: 'butter-chicken',
      price: 16.99,
      dietary_type: 'non_veg',
      is_featured: true,
      tr: {
        en: { name: 'Butter Chicken', description: 'Tandoori chicken simmered in rich tomato cream sauce.' },
        hi: { name: 'बटर चिकन', description: 'मखमली टमाटर और क्रीम ग्रेवी में पका तंदूरी चिकन।' },
        pa: { name: 'ਬਟਰ ਚਿਕਨ', description: 'ਮੱਖਣ ਅਤੇ ਟਮਾਟਰ ਕਰੀਮ ਗ੍ਰੇਵੀ ਵਿੱਚ ਤੰਦੂਰੀ ਚਿਕਨ।' },
      },
      variations: [
        { attribute_id: spiceAttr.id, name: 'Mild', price: 0 },
        { attribute_id: spiceAttr.id, name: 'Medium', price: 0 },
        { attribute_id: spiceAttr.id, name: 'Spicy', price: 0 },
      ],
      extras: [{ name: 'Side Basmati Rice', price: 3.99 }],
    },
    {
      category: 'curries',
      slug: 'paneer-tikka-masala',
      price: 15.99,
      dietary_type: 'veg',
      is_featured: true,
      tr: {
        en: { name: 'Paneer Tikka Masala', description: 'Char-grilled cottage cheese in spiced onion tomato gravy.' },
        hi: { name: 'पनीर टिक्का मसाला', description: 'मसालेदार प्याज-टमाटर ग्रेवी में भुना हुआ पनीर।' },
        pa: { name: 'ਪਨੀਰ ਟਿੱਕਾ ਮਸਾਲਾ', description: 'ਮਸਾਲੇਦਾਰ ਗ੍ਰੇਵੀ ਵਿੱਚ ਤੰਦੂਰੀ ਪਨੀਰ।' },
      },
      variations: [
        { attribute_id: spiceAttr.id, name: 'Mild', price: 0 },
        { attribute_id: spiceAttr.id, name: 'Medium', price: 0 },
        { attribute_id: spiceAttr.id, name: 'Spicy', price: 0 },
      ],
    },
    {
      category: 'breads',
      slug: 'garlic-naan',
      price: 3.99,
      dietary_type: 'veg',
      is_featured: false,
      tr: {
        en: { name: 'Garlic Naan', description: 'Soft leavened bread brushed with garlic butter.' },
        hi: { name: 'गार्लिक नान', description: 'लहसुन और मक्खन के साथ ताज़ा तंदूरी नान।' },
        pa: { name: 'ਗਾਰਲਿਕ ਨਾਨ', description: 'ਲਸਣ ਅਤੇ ਮੱਖਣ ਵਾਲਾ ਤਾਜ਼ਾ ਤੰਦੂਰੀ ਨਾਨ।' },
      },
    },
  ];

  for (const item of itemsData) {
    const [itemId] = await knex('items').insert({
      category_id: catIds[item.category],
      slug: item.slug,
      price: item.price,
      dietary_type: item.dietary_type,
      is_featured: item.is_featured,
      is_active: true,
    });
    for (const [code, val] of Object.entries(item.tr)) {
      await knex('item_translations').insert({ item_id: itemId, language_code: code, ...val });
    }
    for (const v of item.variations || []) {
      await knex('item_variations').insert({ item_id: itemId, ...v, is_active: true });
    }
    for (const e of item.extras || []) {
      await knex('item_extras').insert({ item_id: itemId, ...e, is_active: true });
    }
  }
};
