(() => {
  const params = new URLSearchParams(window.location.search);
  const state = {
    branchId: document.getElementById('branchSelect')?.value || '',
    categoryId: params.get('cat') || '',
    search: params.get('q') || '',
    dietFilter: 'all', // all | vegan | favorites
    categories: [],
    items: [],
    favorites: new Set(),
    favoritesLoggedIn: false,
  };

  function getBagCountsMap() {
    const map = new Map();
    if (window.FoodAppGroupCart && window.FoodAppGroupCart.isActive()) {
      const gItems = window.FoodAppGroupCart.getItems() || [];
      gItems.forEach((c) => {
        const id = Number(c.item_id);
        map.set(id, (map.get(id) || 0) + Math.max(1, Number(c.qty || 1)));
      });
      return map;
    }
    try {
      const cart = JSON.parse(localStorage.getItem('foodapp_pickup_cart') || '[]');
      cart.forEach((c) => {
        const id = Number(c.item_id);
        map.set(id, (map.get(id) || 0) + Math.max(1, Number(c.qty || 1)));
      });
    } catch {}
    return map;
  }

  function updateCardBagBadges() {
    const counts = getBagCountsMap();
    document.querySelectorAll('[data-in-bag-badge]').forEach((el) => {
      const qty = counts.get(Number(el.dataset.inBagBadge)) || 0;
      if (qty > 0) {
        el.textContent = `${qty} in bag`;
        el.classList.remove('hidden');
      } else {
        el.textContent = '';
        el.classList.add('hidden');
      }
    });
  }
  window.syncFoodAppMenuBagBadges = updateCardBagBadges;

  async function loadFavorites() {
    try {
      const d = await (await fetch('/api/favorites')).json();
      state.favoritesLoggedIn = Boolean(d.logged_in);
      if (state.favoritesLoggedIn) {
        state.favorites = new Set((d.item_ids || []).map(Number));
        return;
      }
    } catch {}
    try {
      const local = JSON.parse(localStorage.getItem('foodapp_guest_favorites') || '[]');
      state.favorites = new Set((Array.isArray(local) ? local : []).map(Number));
    } catch { state.favorites = new Set(); }
  }

  async function toggleFavorite(itemId) {
    const id = Number(itemId);
    if (state.favoritesLoggedIn) {
      try {
        const res = await fetch(`/api/favorites/${id}/toggle`, { method: 'POST' });
        const d = await res.json();
        if (res.ok) {
          state.favorites = new Set((d.item_ids || []).map(Number));
          renderItems();
          return;
        }
      } catch {}
    }
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    try { localStorage.setItem('foodapp_guest_favorites', JSON.stringify([...state.favorites])); } catch {}
    renderItems();
  }

  const els = {
    branchSelect: document.getElementById('branchSelect'),
    search: document.getElementById('menuSearch'),
    filterChips: document.getElementById('menuFilterChips'),
    desktopRail: document.getElementById('desktopCategoryRail'),
    mobCatTrigger: document.getElementById('sfMobCatTrigger'),
    mobCatLabel: document.getElementById('sfMobCatLabel'),
    catSheetOverlay: document.getElementById('sfCatSheetOverlay'),
    catSheetGrid: document.getElementById('sfCatSheetGrid'),
    closeCatSheet: document.getElementById('sfCloseCatSheet'),
    heading: document.getElementById('activeCategoryHeading'),
    count: document.getElementById('activeCategoryCount'),
    grid: document.getElementById('menuGrid'),
  };

  if (els.search && state.search) els.search.value = state.search;

  const fmt = (n) => '$' + Number(n || 0).toFixed(2);
  const showImages = () => (window.FOODAPP_MENU_CONFIG ? window.FOODAPP_MENU_CONFIG.showImages : true);
  const showCatIcons = () => Boolean(window.FOODAPP_SHOW_CAT_ICONS);

  function countByCategory() {
    const map = new Map();
    state.items.forEach((i) => {
      const k = String(i.category_id);
      map.set(k, (map.get(k) || 0) + 1);
    });
    return map;
  }

  function syncFilterChips() {
    if (!els.filterChips) return;
    els.filterChips.querySelectorAll('[data-diet-filter]').forEach((btn) => {
      const active = btn.dataset.dietFilter === state.dietFilter;
      btn.style.background = active ? 'var(--sf-btn-bag-bg)' : 'var(--sf-bg-card)';
      btn.style.color = active ? 'var(--sf-btn-bag-text)' : 'var(--sf-text-body)';
      btn.style.borderColor = active ? 'var(--sf-btn-bag-bg)' : 'var(--sf-border-card)';
    });
  }

  function renderCategoryNav() {
    const counts = countByCategory();
    const foodIcons = window.FOODAPP_FOOD_ICONS;
    const allOption = { id: 'all', name: 'All Categories', count: state.items.length, image_url: '' };
    const entries = [
      allOption,
      ...state.categories.map((c) => ({
        id: String(c.id),
        name: c.name,
        count: counts.get(String(c.id)) || 0,
        image_url: c.image_url || (foodIcons ? foodIcons.getDefaultCategoryIcon(c.name || c.slug) : ''),
      })),
    ];

    const isSearching = Boolean(state.search.trim());
    const activeEntry = entries.find((e) => e.id === String(state.categoryId)) || entries[0];

    // Desktop Left Sticky Rail
    if (els.desktopRail) {
      els.desktopRail.innerHTML = entries.map((c) => {
        const active = !isSearching && String(state.categoryId) === c.id;
        return `
          <button type="button" data-pick-cat="${c.id}" class="sf-rail-btn ${active ? 'active' : ''}">
            <span class="flex items-center gap-2 min-w-0">
              ${showCatIcons() && c.image_url ? `<img src="${c.image_url}" alt="" class="w-5 h-5 object-contain shrink-0" />` : ''}
              <span class="truncate">${c.name}</span>
            </span>
            <span class="text-[11px] px-2 py-0.5 rounded-full shrink-0" style="background: ${active ? 'var(--sf-bg-card)' : 'var(--sf-bg-page)'}; color: ${active ? 'var(--sf-cat-active-text)' : 'var(--sf-text-muted)'};">${c.count}</span>
          </button>`;
      }).join('');

      els.desktopRail.querySelectorAll('[data-pick-cat]').forEach((btn) => {
        btn.addEventListener('click', () => selectCategory(btn.dataset.pickCat));
      });
    }

    // Mobile Pinned Bar Label
    if (els.mobCatLabel) {
      els.mobCatLabel.textContent = isSearching
        ? `Search: "${state.search.trim()}"`
        : `${activeEntry.name} (${activeEntry.count})`;
    }

    // Mobile 2-Column Category Sheet Grid
    if (els.catSheetGrid) {
      els.catSheetGrid.innerHTML = entries.map((c) => {
        const active = !isSearching && String(state.categoryId) === c.id;
        return `
          <button type="button" data-sheet-cat="${c.id}" class="p-3 rounded-xl border text-left transition cursor-pointer" style="background: ${active ? 'var(--sf-cat-active-bg)' : 'var(--sf-bg-page)'}; border-color: ${active ? 'var(--sf-color-primary)' : 'var(--sf-border-card)'}; color: ${active ? 'var(--sf-cat-active-text)' : 'var(--sf-text-heading)'};">
            <div class="flex items-center gap-2">
              ${showCatIcons() && c.image_url ? `<img src="${c.image_url}" alt="" class="w-5 h-5 object-contain shrink-0" />` : ''}
              <span class="font-bold text-xs sm:text-sm leading-snug line-clamp-2">${c.name}</span>
            </div>
            <div class="text-[11px] opacity-75 mt-1">${c.count} ${c.count === 1 ? 'item' : 'items'}</div>
          </button>`;
      }).join('');

      els.catSheetGrid.querySelectorAll('[data-sheet-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectCategory(btn.dataset.sheetCat);
          closeCatSheet();
        });
      });
    }
  }

  function selectCategory(catId) {
    state.categoryId = String(catId);
    state.search = '';
    if (els.search) els.search.value = '';
    renderCategoryNav();
    renderItems();
    // Smooth scroll back to top of dishes when switching categories
    const topTarget = els.heading || els.grid;
    if (topTarget) {
      const y = topTarget.getBoundingClientRect().top + window.scrollY - 140;
      if (window.scrollY > y) window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    }
  }

  function openCatSheet() {
    renderCategoryNav();
    els.catSheetOverlay?.classList.remove('hidden');
    els.catSheetOverlay?.classList.add('flex');
  }
  function closeCatSheet() {
    els.catSheetOverlay?.classList.add('hidden');
    els.catSheetOverlay?.classList.remove('flex');
  }

  async function quickAddSimpleItem(item) {
    const entry = {
      branch_id: state.branchId,
      item_id: item.id,
      name: item.name,
      base_price: Number(item.price || 0),
      qty: 1,
      variation_id: null,
      variation_ids: [],
      variation: null,
      variation_details: [],
      extra_ids: [],
      extras: [],
      extra_details: [],
      notes: '',
      lineTotal: Number(item.price),
    };

    if (window.FoodAppGroupCart && window.FoodAppGroupCart.isActive()) {
      await window.FoodAppGroupCart.addItem(entry);
      updateCardBagBadges();
      const toast = document.getElementById('itemAddedToast');
      const txt = document.getElementById('itemAddedToastText');
      if (toast && txt) {
        txt.textContent = `Added ${item.name} to Group Bag`;
        toast.classList.remove('hidden');
        clearTimeout(quickAddSimpleItem._t);
        quickAddSimpleItem._t = setTimeout(() => toast.classList.add('hidden'), 2400);
      }
      return;
    }

    const cart = JSON.parse(localStorage.getItem('foodapp_pickup_cart') || '[]');
    const existing = cart.find((c) => Number(c.item_id) === Number(item.id) && !c.variation_id && !(c.extra_ids || []).length && !c.notes);
    if (existing) {
      existing.qty += 1;
      existing.lineTotal = Number(item.price) * existing.qty;
    } else {
      cart.push(entry);
    }
    localStorage.setItem('foodapp_pickup_cart', JSON.stringify(cart));
    if (typeof window.syncFoodAppNavBag === 'function') window.syncFoodAppNavBag();
    if (typeof window.refreshFoodAppBagDrawer === 'function') window.refreshFoodAppBagDrawer();
    updateCardBagBadges();
    const toast = document.getElementById('itemAddedToast');
    const txt = document.getElementById('itemAddedToastText');
    if (toast && txt) {
      txt.textContent = `Added ${item.name} to bag`;
      toast.classList.remove('hidden');
      clearTimeout(quickAddSimpleItem._t);
      quickAddSimpleItem._t = setTimeout(() => toast.classList.add('hidden'), 2400);
    }
  }

  function openItem(id, quickAdd = false) {
    const item = state.items.find((x) => Number(x.id) === Number(id));
    if (!item || item.sold_out_today) return;
    const hasOptions = (Array.isArray(item.variations) && item.variations.length > 0) || (Array.isArray(item.extras) && item.extras.length > 0);
    if (quickAdd && !hasOptions) {
      quickAddSimpleItem(item);
      return;
    }
    if (!window.FoodAppItemModal) return;
    window.FoodAppItemModal.open(item, {
      branchId: state.branchId,
      onAdded: () => {
        if (typeof window.syncFoodAppNavBag === 'function') window.syncFoodAppNavBag();
        if (typeof window.refreshFoodAppBagDrawer === 'function') window.refreshFoodAppBagDrawer();
        updateCardBagBadges();
      },
    });
  }

  function renderItems() {
    const q = state.search.trim().toLowerCase();
    const filtered = state.items.filter((i) => {
      if (state.dietFilter === 'favorites') {
        if (!state.favorites.has(Number(i.id))) return false;
      } else if (!q && state.categoryId !== 'all' && String(i.category_id) !== String(state.categoryId)) {
        return false;
      }
      if (q && !(`${i.name || ''} ${i.description || ''}`.toLowerCase().includes(q))) return false;
      if (state.dietFilter === 'vegan' && i.dietary_type !== 'vegan') return false;
      return true;
    });

    const activeCat = state.categories.find((c) => String(c.id) === String(state.categoryId));
    if (els.heading) {
      els.heading.textContent = state.dietFilter === 'favorites'
        ? 'My Favorite Dishes'
        : q
          ? `Search: "${state.search.trim()}"`
          : (activeCat ? activeCat.name : 'All Menu Items');
    }
    if (els.count) els.count.textContent = `${filtered.length} ${filtered.length === 1 ? 'dish' : 'dishes'}`;

    if (!filtered.length) {
      els.grid.innerHTML = `
        <div class="col-span-full sf-card p-10 text-center space-y-2">
          <p class="text-sm font-medium" style="color: var(--sf-text-muted);">No dishes matched your filter.</p>
          <button type="button" id="sfResetMenuFilters" class="text-sm font-bold hover:underline" style="color: var(--sf-color-primary);">Clear search &amp; filters</button>
        </div>`;
      document.getElementById('sfResetMenuFilters')?.addEventListener('click', () => {
        state.search = '';
        state.dietFilter = 'all';
        if (els.search) els.search.value = '';
        syncFilterChips();
        renderCategoryNav();
        renderItems();
      });
      return;
    }

    const withImages = showImages();
    const foodIcons = window.FOODAPP_FOOD_ICONS;
    const bagCounts = getBagCountsMap();

    els.grid.innerHTML = filtered.map((i) => {
      const soldOut = Boolean(i.sold_out_today);
      const hasPhoto = withImages && i.image_url && !(foodIcons && foodIcons.isIconUrl(i.image_url));
      const isVeg = i.dietary_type === 'veg' || i.dietary_type === 'vegan';
      const ALLERGEN_META = {
        contains_nuts: { label: '🥜 Nuts', cls: 'bg-amber-100 text-amber-900' },
        gluten_free: { label: '🌾 GF', cls: 'bg-emerald-50 text-emerald-800 border border-emerald-200' },
        dairy_free: { label: '🥛 DF', cls: 'bg-sky-50 text-sky-800 border border-sky-200' },
        halal: { label: '☪️ Halal', cls: 'bg-teal-50 text-teal-800 border border-teal-200' },
        jain: { label: '🌿 Jain', cls: 'bg-lime-50 text-lime-800 border border-lime-200' },
      };
      const allergenHtml = String(i.allergen_tags || '').split(',').map((t) => t.trim()).filter((t) => ALLERGEN_META[t])
        .map((t) => `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-md ${ALLERGEN_META[t].cls}">${ALLERGEN_META[t].label}</span>`).join('');
      const inBagQty = bagCounts.get(Number(i.id)) || 0;
      const isFav = state.favorites.has(Number(i.id));
      return `
        <div ${soldOut ? '' : `data-open-item="${i.id}" role="button" tabindex="0"`} class="sf-card ${soldOut ? 'opacity-55 cursor-not-allowed' : 'sf-card-interactive cursor-pointer'} p-3.5 sm:p-4 flex items-stretch justify-between gap-3.5">
          <div class="min-w-0 flex-1 flex flex-col justify-between">
            <div>
              <div class="flex items-start justify-between gap-2 mb-1">
                <div class="font-bold text-[15px] leading-snug" style="color: var(--sf-text-heading);">${i.name}</div>
                <button type="button" data-fav-item="${i.id}" aria-label="${isFav ? 'Remove from favorites' : 'Save to favorites'}" title="${isFav ? 'Saved in Favorites' : 'Save to Favorites'}"
                  class="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-base leading-none transition hover:scale-110 cursor-pointer"
                  style="color: ${isFav ? '#e11d48' : 'var(--sf-text-muted)'};">
                  ${isFav ? '♥' : '♡'}
                </button>
              </div>
              ${i.description ? `<p class="sf-dish-desc text-xs sm:text-[13px] leading-relaxed mb-2.5" style="color: var(--sf-text-body);">${i.description}</p>` : ''}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              ${i.is_special_active && Number(i.regular_price) > Number(i.price) ? `
                <span class="font-bold text-sm" style="color: var(--sf-text-price);">${fmt(i.price)}</span>
                <span class="text-xs line-through opacity-60 mr-0.5" style="color: var(--sf-text-muted);">${fmt(i.regular_price)}</span>
                <span class="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">${i.special_label || 'Special'}</span>
              ` : `
                <span class="font-bold text-sm mr-0.5" style="color: var(--sf-text-price);">${fmt(i.price)}</span>
              `}
              ${soldOut ? '<span class="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-700">Sold Out</span>' : ''}
              ${!soldOut && isVeg ? `<span class="sf-badge-veg text-[10.5px] font-bold px-2 py-0.5 rounded-md">${i.dietary_type === 'vegan' ? 'Vegan' : 'Veg'}</span>` : ''}
              ${!soldOut && i.is_featured ? '<span class="sf-badge-pop text-[10.5px] font-bold px-2 py-0.5 rounded-md">Popular</span>' : ''}
              ${!soldOut ? allergenHtml : ''}
            </div>
          </div>
          ${soldOut ? (hasPhoto ? `
            <div class="relative w-[86px] h-[86px] shrink-0 rounded-xl overflow-hidden self-center" style="background: var(--sf-bg-page);">
              <img src="${i.image_url}" alt="${i.name}" loading="lazy" class="w-full h-full object-cover grayscale" />
            </div>` : '') : `
            <div class="flex flex-col items-end justify-between shrink-0 gap-2">
              ${hasPhoto ? `
                <div class="relative w-[86px] h-[86px] shrink-0 rounded-xl overflow-hidden" style="background: var(--sf-bg-page);">
                  <img src="${i.image_url}" alt="${i.name}" loading="lazy" class="w-full h-full object-cover" />
                  <button type="button" data-quick-add="${i.id}" aria-label="Add ${i.name}" class="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-white text-stone-900 font-bold text-base shadow-md flex items-center justify-center hover:scale-105 transition">+</button>
                </div>
              ` : `
                <button type="button" data-quick-add="${i.id}" class="sf-text-add-btn shrink-0 px-3.5 py-2 text-xs font-bold">+ Add</button>
              `}
              <span data-in-bag-badge="${i.id}" class="${inBagQty > 0 ? '' : 'hidden'} text-[10.5px] font-extrabold px-2.5 py-0.5 rounded-full shadow-sm whitespace-nowrap" style="background: var(--sf-color-primary); color: var(--sf-btn-primary-text);">${inBagQty > 0 ? `${inBagQty} in bag` : ''}</span>
            </div>
          `}
        </div>`;
    }).join('');

    els.grid.querySelectorAll('[data-fav-item]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFavorite(Number(btn.dataset.favItem));
      });
    });

    els.grid.querySelectorAll('[data-open-item]').forEach((el) => {
      el.addEventListener('click', () => openItem(Number(el.dataset.openItem), false));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(Number(el.dataset.openItem), false); }
      });
    });
    els.grid.querySelectorAll('[data-quick-add]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openItem(Number(btn.dataset.quickAdd), true);
      });
    });
  }

  async function loadMenu() {
    const lang = window.FOODAPP_LANG || 'en';
    const url = `/api/menu?lang=${encodeURIComponent(lang)}&branch_id=${encodeURIComponent(state.branchId)}`;
    const [data] = await Promise.all([
      fetch(url).then((r) => r.json()),
      loadFavorites(),
    ]);
    state.categories = data.categories || [];
    state.items = data.items || [];
    window.FOODAPP_MENU_ITEMS = state.items;

    if (!state.categoryId || (state.categoryId !== 'all' && !state.categories.some((c) => String(c.id) === String(state.categoryId)))) {
      state.categoryId = state.categories.length ? String(state.categories[0].id) : 'all';
    }
    if (els.search && state.items.length) {
      els.search.placeholder = `Search ${state.items.length} dishes...`;
    }

    syncFilterChips();
    renderCategoryNav();
    renderItems();
  }

  els.branchSelect?.addEventListener('change', (e) => { state.branchId = e.target.value; loadMenu(); });
  els.search?.addEventListener('input', (e) => { state.search = e.target.value; renderCategoryNav(); renderItems(); });
  els.filterChips?.querySelectorAll('[data-diet-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.dietFilter = btn.dataset.dietFilter;
      syncFilterChips();
      renderItems();
    });
  });

  els.mobCatTrigger?.addEventListener('click', openCatSheet);
  els.closeCatSheet?.addEventListener('click', closeCatSheet);
  els.catSheetOverlay?.addEventListener('click', (e) => { if (e.target === els.catSheetOverlay) closeCatSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCatSheet(); });

  loadMenu();
})();
