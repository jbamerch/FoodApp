(() => {
  const CATALOG = [
    // Indian (12)
    { url: '/icons/food/indian-samosa.svg', label: 'Samosa', cuisine: 'Indian', keywords: 'appetizer starter samosa pakora chaat tikki fritter snack' },
    { url: '/icons/food/indian-curry.svg', label: 'Curry', cuisine: 'Indian', keywords: 'curry lamb goat mutton masala korma vindaloo rogan josh gravy' },
    { url: '/icons/food/indian-butter-chicken.svg', label: 'Butter Chicken', cuisine: 'Indian', keywords: 'chicken tikka masala makhani butter korma jalfrezi' },
    { url: '/icons/food/indian-paneer.svg', label: 'Saag Paneer', cuisine: 'Indian', keywords: 'paneer saag palak vegetarian veg cheese spinach matar' },
    { url: '/icons/food/indian-tandoori.svg', label: 'Tandoori Chicken', cuisine: 'Indian', keywords: 'tandoori grill clay oven drumstick tikka roast' },
    { url: '/icons/food/indian-kebab.svg', label: 'Seekh Kebab', cuisine: 'Indian', keywords: 'kebab skewer seekh grill bbq' },
    { url: '/icons/food/indian-biryani.svg', label: 'Biryani', cuisine: 'Indian', keywords: 'biryani pulao rice saffron basmati' },
    { url: '/icons/food/indian-naan.svg', label: 'Garlic Naan', cuisine: 'Indian', keywords: 'naan nan bread roti paratha bhatura kulcha' },
    { url: '/icons/food/indian-dal.svg', label: 'Dal Makhani', cuisine: 'Indian', keywords: 'dal lentil tarka soup makhani chana' },
    { url: '/icons/food/indian-dosa.svg', label: 'Masala Dosa', cuisine: 'Indian', keywords: 'dosa south indian crepe idli' },
    { url: '/icons/food/indian-thali.svg', label: 'Indian Thali', cuisine: 'Indian', keywords: 'thali combo platter special meal' },
    { url: '/icons/food/indian-gulab-jamun.svg', label: 'Gulab Jamun', cuisine: 'Indian', keywords: 'dessert sweet gulab jamun kheer rasmalai' },

    // Italian (7)
    { url: '/icons/food/italian-pizza.svg', label: 'Pizza', cuisine: 'Italian', keywords: 'pizza pepperoni margherita slice crust' },
    { url: '/icons/food/italian-pasta.svg', label: 'Pasta', cuisine: 'Italian', keywords: 'pasta spaghetti penne fettuccine meatball' },
    { url: '/icons/food/italian-lasagna.svg', label: 'Lasagna', cuisine: 'Italian', keywords: 'lasagna baked layered casserole' },
    { url: '/icons/food/italian-ravioli.svg', label: 'Ravioli', cuisine: 'Italian', keywords: 'ravioli tortellini stuffed pasta' },
    { url: '/icons/food/italian-risotto.svg', label: 'Risotto', cuisine: 'Italian', keywords: 'risotto mushroom creamy rice' },
    { url: '/icons/food/italian-bruschetta.svg', label: 'Bruschetta', cuisine: 'Italian', keywords: 'bruschetta garlic bread crostini appetizer' },
    { url: '/icons/food/italian-tiramisu.svg', label: 'Tiramisu', cuisine: 'Italian', keywords: 'tiramisu cake dessert coffee sweet' },

    // Chinese (7)
    { url: '/icons/food/chinese-noodles.svg', label: 'Noodles', cuisine: 'Chinese', keywords: 'noodles chow mein lo mein ramen hakka' },
    { url: '/icons/food/chinese-dumplings.svg', label: 'Dumplings', cuisine: 'Chinese', keywords: 'dumpling momo gyoza dim sum potsticker' },
    { url: '/icons/food/chinese-fried-rice.svg', label: 'Fried Rice', cuisine: 'Chinese', keywords: 'fried rice wok egg vegetable' },
    { url: '/icons/food/chinese-spring-rolls.svg', label: 'Spring Rolls', cuisine: 'Chinese', keywords: 'spring roll egg roll crispy starter' },
    { url: '/icons/food/chinese-wok.svg', label: 'Wok Stir-Fry', cuisine: 'Chinese', keywords: 'wok stir fry chilli manchurian schezwan' },
    { url: '/icons/food/chinese-soup.svg', label: 'Hot Soup', cuisine: 'Chinese', keywords: 'soup broth lentil hot sour corn' },
    { url: '/icons/food/chinese-bao.svg', label: 'Steamed Bao', cuisine: 'Chinese', keywords: 'bao bun steamed dim sum' },

    // American (7)
    { url: '/icons/food/american-burger.svg', label: 'Burger', cuisine: 'American', keywords: 'burger cheeseburger patty bun slider' },
    { url: '/icons/food/american-fries.svg', label: 'French Fries', cuisine: 'American', keywords: 'fries potato wedges side' },
    { url: '/icons/food/american-wings.svg', label: 'Chicken Wings', cuisine: 'American', keywords: 'wings buffalo chicken crispy' },
    { url: '/icons/food/american-steak.svg', label: 'Steak', cuisine: 'American', keywords: 'steak beef grill sirloin ribeye' },
    { url: '/icons/food/american-hotdog.svg', label: 'Hot Dog', cuisine: 'American', keywords: 'hotdog sausage mustard bun' },
    { url: '/icons/food/american-sandwich.svg', label: 'Club Sandwich', cuisine: 'American', keywords: 'sandwich wrap panini sub toast' },
    { url: '/icons/food/american-bbq-ribs.svg', label: 'BBQ Ribs', cuisine: 'American', keywords: 'ribs bbq pork brisket barbecue' },

    // Sides & Drinks (7)
    { url: '/icons/food/seafood-shrimp-fish.svg', label: 'Shrimp & Fish', cuisine: 'Sides & Drinks', keywords: 'shrimp fish prawn seafood salmon calamari' },
    { url: '/icons/food/side-salad.svg', label: 'Fresh Salad', cuisine: 'Sides & Drinks', keywords: 'salad fresh green garden veggie' },
    { url: '/icons/food/side-raita.svg', label: 'Raita / Dip', cuisine: 'Sides & Drinks', keywords: 'raita yogurt dip sauce chutney pickle side' },
    { url: '/icons/food/side-rice.svg', label: 'Basmati Rice', cuisine: 'Sides & Drinks', keywords: 'rice basmati jeera steamed plain' },
    { url: '/icons/food/drink-mango-lassi.svg', label: 'Mango Lassi', cuisine: 'Sides & Drinks', keywords: 'lassi mango juice shake smoothie beverage drink' },
    { url: '/icons/food/drink-chai.svg', label: 'Masala Chai', cuisine: 'Sides & Drinks', keywords: 'chai tea coffee hot drink masala' },
    { url: '/icons/food/drink-soda.svg', label: 'Soft Drink', cuisine: 'Sides & Drinks', keywords: 'soda pop cola drink cold beverage' },
  ];

  const CUISINES = ['All', 'Indian', 'Italian', 'Chinese', 'American', 'Sides & Drinks'];

  function isIconUrl(url) {
    return typeof url === 'string' && url.startsWith('/icons/food/');
  }

  function matchByText(text, rules, fallback) {
    const t = String(text || '').toLowerCase();
    for (const [re, url] of rules) {
      if (re.test(t)) return url;
    }
    return fallback;
  }

  function getDefaultCategoryIcon(nameOrSlug) {
    return matchByText(nameOrSlug, [
      [/appetizer|starter|snack|samosa|pakora|chaat/, '/icons/food/indian-samosa.svg'],
      [/soup|broth/, '/icons/food/chinese-soup.svg'],
      [/vegan|vegetarian|paneer|saag|palak|veg/, '/icons/food/indian-paneer.svg'],
      [/tandoori|kebab|grill|skewer/, '/icons/food/indian-tandoori.svg'],
      [/chicken|poultry/, '/icons/food/indian-butter-chicken.svg'],
      [/lamb|goat|mutton|beef|meat/, '/icons/food/indian-curry.svg'],
      [/shrimp|fish|prawn|seafood/, '/icons/food/seafood-shrimp-fish.svg'],
      [/biryani|rice|pulao/, '/icons/food/indian-biryani.svg'],
      [/bread|naan|nan|roti|paratha|bhatura/, '/icons/food/indian-naan.svg'],
      [/side|raita|salad|pickle|chutney/, '/icons/food/side-raita.svg'],
      [/dessert|sweet|gulab|kheer|cake|tiramisu/, '/icons/food/indian-gulab-jamun.svg'],
      [/beverage|drink|lassi|tea|chai|soda|coffee|juice|shake/, '/icons/food/drink-mango-lassi.svg'],
      [/pizza/, '/icons/food/italian-pizza.svg'],
      [/pasta|spaghetti|lasagna|ravioli/, '/icons/food/italian-pasta.svg'],
      [/noodle|chow|hakka|ramen|chinese|wok/, '/icons/food/chinese-noodles.svg'],
      [/dumpling|momo|dim\s?sum/, '/icons/food/chinese-dumplings.svg'],
      [/burger/, '/icons/food/american-burger.svg'],
      [/wing|rib|steak|bbq/, '/icons/food/american-wings.svg'],
      [/sandwich|wrap|sub/, '/icons/food/american-sandwich.svg'],
    ], '/icons/food/indian-thali.svg');
  }

  function getDefaultItemIcon(item) {
    const text = `${item?.name || ''} ${item?.slug || ''}`;
    return matchByText(text, [
      [/samosa|pakora|tikki|papardam|papadum|platter/, '/icons/food/indian-samosa.svg'],
      [/dal\s*soup|soup/, '/icons/food/chinese-soup.svg'],
      [/lassi|mango\s*juice|milk\s*shake/, '/icons/food/drink-mango-lassi.svg'],
      [/chai|tea|coffee/, '/icons/food/drink-chai.svg'],
      [/soft\s*drink|soda|cola|pop/, '/icons/food/drink-soda.svg'],
      [/gulab|kheer|jamun|pudding/, '/icons/food/indian-gulab-jamun.svg'],
      [/salad/, '/icons/food/side-salad.svg'],
      [/raita|pickle|achar|chutney/, '/icons/food/side-raita.svg'],
      [/biryani/, '/icons/food/indian-biryani.svg'],
      [/fried\s*rice/, '/icons/food/chinese-fried-rice.svg'],
      [/\brice\b/, '/icons/food/side-rice.svg'],
      [/naan|\bnan\b|roti|paratha|bhatura|kulcha/, '/icons/food/indian-naan.svg'],
      [/tandoori|tikka\b(?!.*masala|.*saag|.*bhartha)/, '/icons/food/indian-tandoori.svg'],
      [/kebab|kabab|seekh/, '/icons/food/indian-kebab.svg'],
      [/dosa|idli/, '/icons/food/indian-dosa.svg'],
      [/shrimp|fish|prawn|salmon|seafood/, '/icons/food/seafood-shrimp-fish.svg'],
      [/paneer|panner|saag|palak|kofta/, '/icons/food/indian-paneer.svg'],
      [/\bdal\b|lentil|channa|choley/, '/icons/food/indian-dal.svg'],
      [/makhani|makhni|butter\s*chicken|tikka\s*masala/, '/icons/food/indian-butter-chicken.svg'],
      [/pizza/, '/icons/food/italian-pizza.svg'],
      [/lasagna/, '/icons/food/italian-lasagna.svg'],
      [/ravioli|tortellini/, '/icons/food/italian-ravioli.svg'],
      [/risotto/, '/icons/food/italian-risotto.svg'],
      [/bruschetta/, '/icons/food/italian-bruschetta.svg'],
      [/tiramisu/, '/icons/food/italian-tiramisu.svg'],
      [/pasta|spaghetti|penne|fettuccine/, '/icons/food/italian-pasta.svg'],
      [/dumpling|momo|gyoza/, '/icons/food/chinese-dumplings.svg'],
      [/spring\s*roll|egg\s*roll/, '/icons/food/chinese-spring-rolls.svg'],
      [/bao/, '/icons/food/chinese-bao.svg'],
      [/noodle|chow\s*mein|lo\s*mein|hakka|ramen/, '/icons/food/chinese-noodles.svg'],
      [/chilli\s*chicken|chili\s*chicken|manchurian|stir\s*fry|wok/, '/icons/food/chinese-wok.svg'],
      [/burger/, '/icons/food/american-burger.svg'],
      [/fries|wedges/, '/icons/food/american-fries.svg'],
      [/wing/, '/icons/food/american-wings.svg'],
      [/steak/, '/icons/food/american-steak.svg'],
      [/hot\s*dog/, '/icons/food/american-hotdog.svg'],
      [/sandwich|panini|wrap/, '/icons/food/american-sandwich.svg'],
      [/rib|bbq/, '/icons/food/american-bbq-ribs.svg'],
    ], '/icons/food/indian-curry.svg');
  }

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderRoundFrame(url, alt, opts = {}) {
    const sizeClass = opts.sizeClass || 'w-20 h-20';
    const iconPad = opts.iconPad || 'p-2.5';
    const borderColor = opts.borderColor || 'var(--fk-primary)';
    const extraClass = opts.extraClass || '';
    const src = url || '/icons/food/indian-curry.svg';
    const isIcon = isIconUrl(src);
    const imgClass = isIcon
      ? `w-full h-full object-contain ${iconPad}`
      : 'w-full h-full object-cover object-center';
    return `<div class="${sizeClass} rounded-full overflow-hidden border-2 flex items-center justify-center shrink-0 ${extraClass}" style="background: transparent; border-color: ${borderColor};">
      <img src="${esc(src)}" alt="${esc(alt)}" class="${imgClass}" />
    </div>`;
  }

  window.FOODAPP_FOOD_ICONS = {
    CATALOG,
    CUISINES,
    isIconUrl,
    getDefaultCategoryIcon,
    getDefaultItemIcon,
    renderRoundFrame,
  };
})();
