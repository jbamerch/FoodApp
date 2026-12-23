(() => {
  const modal = document.getElementById('itemModal');
  if (!modal) return;

  const state = {
    item: null,
    qty: 1,
    branchId: '',
    editIndex: null,
    onAdded: null,
  };

  const fmt = (n) => '$' + Number(n || 0).toFixed(2);
  const getConfig = () => window.FOODAPP_MENU_CONFIG || { showImages: true, variationStyle: 'radio' };

  const dietaryBadge = (type) => {
    if (type === 'veg') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">VEG</span>';
    if (type === 'vegan') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">VEGAN</span>';
    if (type === 'non_veg') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">NON-VEG</span>';
    return '';
  };

  function close() {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function showToast(text) {
    const toast = document.getElementById('itemAddedToast');
    const txt = document.getElementById('itemAddedToastText');
    if (!toast) return;
    if (txt) txt.textContent = text;
    toast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toast.classList.add('hidden'), 3500);
  }

  function getSelectedVariations() {
    const selected = [];
    modal.querySelectorAll('select[data-var-group]').forEach((sel) => {
      const opt = sel.options[sel.selectedIndex];
      if (opt && opt.value) {
        selected.push({
          id: Number(opt.value),
          name: opt.dataset.name,
          price: Number(opt.dataset.price || 0),
        });
      }
    });
    modal.querySelectorAll('input[data-var-radio]:checked').forEach((inp) => {
      selected.push({
        id: Number(inp.value),
        name: inp.dataset.name,
        price: Number(inp.dataset.price || 0),
      });
    });
    return selected;
  }

  function calcTotal() {
    if (!state.item) return 0;
    let unit = Number(state.item.price || 0);
    getSelectedVariations().forEach((v) => { unit += Number(v.price || 0); });
    modal.querySelectorAll('input[name="modal_extra"]:checked').forEach((el) => {
      unit += Number(el.dataset.price || 0);
    });
    return unit * state.qty;
  }

  function updatePrice() {
    document.getElementById('modalPrice').textContent = fmt(calcTotal());
  }

  function open(item, options = {}) {
    if (!item) return;
    const cfg = getConfig();
    const existing = options.existingEntry || null;
    const isEdit = Number.isInteger(options.editIndex) && options.editIndex >= 0;
    state.item = item;
    state.qty = isEdit && existing && Number(existing.qty) > 0 ? Number(existing.qty) : 1;
    state.branchId = options.branchId || existing?.branch_id || '';
    state.editIndex = isEdit ? options.editIndex : null;
    state.onAdded = typeof options.onAdded === 'function' ? options.onAdded : null;

    const actionLbl = document.getElementById('modalActionLabel');
    if (actionLbl) actionLbl.textContent = isEdit ? 'Update Item' : 'Add to Cart';

    // Show photo header ONLY when dish has a real uploaded photo (no generic placeholder icons)
    const imgWrap = document.getElementById('modalImgWrap');
    const imgEl = document.getElementById('modalImg');
    const closeNoImg = document.getElementById('modalCloseNoImg');
    const foodIcons = window.FOODAPP_FOOD_ICONS;
    const hasRealPhoto = Boolean(item.image_url) && !(foodIcons && foodIcons.isIconUrl(item.image_url));
    if (cfg.showImages && hasRealPhoto) {
      imgEl.src = item.image_url;
      imgEl.alt = item.name || '';
      imgEl.className = 'w-full h-full object-cover object-center';
      imgWrap.classList.remove('hidden');
      closeNoImg.classList.add('hidden');
    } else {
      imgEl.src = '';
      imgWrap.classList.add('hidden');
      closeNoImg.classList.remove('hidden');
    }

    document.getElementById('modalTitle').textContent = item.name || '';
    document.getElementById('modalBadge').innerHTML = dietaryBadge(item.dietary_type);
    document.getElementById('modalBasePrice').textContent = fmt(item.price);
    document.getElementById('modalDesc').textContent = item.description || '';
    document.getElementById('modalQty').textContent = String(state.qty);
    document.getElementById('modalNotes').value = isEdit && existing?.notes ? String(existing.notes) : '';

    const preselectedVarIds = new Set(
      (isEdit && existing
        ? (Array.isArray(existing.variation_ids) && existing.variation_ids.length
            ? existing.variation_ids
            : (existing.variation_id ? [existing.variation_id] : []))
        : []
      ).map(Number)
    );
    const preselectedExtraIds = new Set(
      (isEdit && existing && Array.isArray(existing.extra_ids) ? existing.extra_ids : []).map(Number)
    );

    // Variations grouped by attribute (each group uses its own display_style: radio or dropdown)
    const varWrap = document.getElementById('modalVariations');
    const varList = document.getElementById('modalVariationsList');
    const vars = Array.isArray(item.variations) ? item.variations : [];
    if (vars.length) {
      varWrap.classList.remove('hidden');
      const groups = [];
      const groupMap = new Map();
      vars.forEach((v) => {
        const key = v.attribute_id ? `id:${v.attribute_id}` : `name:${v.attribute_name || 'Options'}`;
        if (!groupMap.has(key)) {
          const entry = {
            name: v.attribute_name || 'Options',
            style: (v.display_style === 'dropdown' || v.display_style === 'radio')
              ? v.display_style
              : (cfg.variationStyle || 'radio'),
            items: [],
          };
          groupMap.set(key, entry);
          groups.push(entry);
        }
        groupMap.get(key).items.push(v);
      });

      varList.innerHTML = groups.map((group, gIdx) => {
        const gName = group.name;
        const list = group.items;
        const groupHasPreselect = list.some((v) => preselectedVarIds.has(Number(v.id)));
        if (group.style === 'dropdown') {
          const opts = list.map((v, idx) => {
            const extra = Number(v.price) > 0 ? ` (+${fmt(v.price)})` : '';
            const sel = groupHasPreselect ? preselectedVarIds.has(Number(v.id)) : idx === 0;
            return `<option value="${v.id}" data-name="${v.name}" data-price="${v.price}" ${sel ? 'selected' : ''}>${v.name}${extra}</option>`;
          }).join('');
          return `
            <div>
              <label class="block text-xs font-bold uppercase tracking-wider mb-1.5" style="color: var(--fk-heading);">${gName}</label>
              <select data-var-group="${gIdx}" class="fk-input">${opts}</select>
            </div>`;
        }
        const radios = list.map((v, idx) => {
          const chk = groupHasPreselect ? preselectedVarIds.has(Number(v.id)) : idx === 0;
          return `
          <label class="flex items-center justify-between text-sm rounded-xl px-3.5 py-2.5 border cursor-pointer" style="background: var(--fk-bg); border-color: var(--fk-border); color: var(--fk-heading);">
            <span class="flex items-center gap-2">
              <input type="radio" data-var-radio="1" name="modal_var_${gIdx}" value="${v.id}" data-name="${v.name}" data-price="${v.price}" ${chk ? 'checked' : ''} style="accent-color: var(--fk-primary);" />
              <span>${v.name}</span>
            </span>
            <span class="fk-text-primary font-semibold text-xs">${Number(v.price) > 0 ? '+' + fmt(v.price) : 'Included'}</span>
          </label>`;
        }).join('');
        return `
          <div class="space-y-1.5">
            <div class="text-xs font-bold uppercase tracking-wider" style="color: var(--fk-heading);">${gName}</div>
            ${radios}
          </div>`;
      }).join('');
    } else {
      varWrap.classList.add('hidden');
      varList.innerHTML = '';
    }

    // Extras (always checkboxes)
    const extWrap = document.getElementById('modalExtras');
    const extList = document.getElementById('modalExtrasList');
    const extras = Array.isArray(item.extras) ? item.extras : [];
    if (extras.length) {
      extWrap.classList.remove('hidden');
      extList.innerHTML = extras.map((e) => `
        <label class="flex items-center justify-between text-sm rounded-xl px-3.5 py-2.5 border cursor-pointer" style="background: var(--fk-bg); border-color: var(--fk-border); color: var(--fk-heading);">
          <span class="flex items-center gap-2">
            <input type="checkbox" name="modal_extra" value="${e.id}" data-name="${e.name}" data-price="${e.price}" ${preselectedExtraIds.has(Number(e.id)) ? 'checked' : ''} style="accent-color: var(--fk-primary);" />
            <span>${e.name}</span>
          </span>
          <span class="fk-text-primary font-semibold text-xs">+${fmt(e.price)}</span>
        </label>`).join('');
    } else {
      extWrap.classList.add('hidden');
      extList.innerHTML = '';
    }

    modal.querySelectorAll('input, select').forEach((el) => el.addEventListener('change', updatePrice));
    updatePrice();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  modal.querySelectorAll('[data-close-item-modal]').forEach((btn) => btn.addEventListener('click', close));
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.classList.contains('hidden')) close(); });

  document.getElementById('qtyMinus').addEventListener('click', () => {
    if (state.qty > 1) {
      state.qty--;
      document.getElementById('modalQty').textContent = state.qty;
      updatePrice();
    }
  });
  document.getElementById('qtyPlus').addEventListener('click', () => {
    state.qty++;
    document.getElementById('modalQty').textContent = state.qty;
    updatePrice();
  });

  document.getElementById('addToCartBtn').addEventListener('click', async () => {
    if (!state.item) return;
    const chosenVars = getSelectedVariations();
    const checkedExtras = [...modal.querySelectorAll('input[name="modal_extra"]:checked')];
    const lineTotal = calcTotal();

    const entry = {
      branch_id: state.branchId,
      item_id: state.item.id,
      name: state.item.name,
      base_price: Number(state.item.price || 0),
      qty: state.qty,
      variation_id: chosenVars[0]?.id || null,
      variation_ids: chosenVars.map((v) => v.id),
      variation: chosenVars.length ? chosenVars.map((v) => v.name).join(', ') : null,
      variation_details: chosenVars.map((v) => ({ id: v.id, name: v.name, price: Number(v.price || 0) })),
      extra_ids: checkedExtras.map((x) => Number(x.value)),
      extras: checkedExtras.map((x) => x.dataset.name),
      extra_details: checkedExtras.map((x) => ({ id: Number(x.value), name: x.dataset.name, price: Number(x.dataset.price || 0) })),
      notes: document.getElementById('modalNotes').value.trim(),
      lineTotal,
    };

    const itemName = state.item.name;
    const wasEdit = Number.isInteger(state.editIndex) && state.editIndex >= 0;

    if (!wasEdit && window.FoodAppGroupCart && window.FoodAppGroupCart.isActive()) {
      await window.FoodAppGroupCart.addItem(entry);
      if (typeof window.syncFoodAppMenuBagBadges === 'function') window.syncFoodAppMenuBagBadges();
      close();
      showToast(`Added ${state.qty}× ${itemName} to Group Bag!`);
      return;
    }

    const cart = JSON.parse(localStorage.getItem('foodapp_pickup_cart') || '[]');
    if (wasEdit && state.editIndex < cart.length) {
      cart[state.editIndex] = entry;
    } else {
      cart.push(entry);
    }

    localStorage.setItem('foodapp_pickup_cart', JSON.stringify(cart));
    if (typeof window.syncFoodAppNavBag === 'function') window.syncFoodAppNavBag();
    if (typeof window.refreshFoodAppBagDrawer === 'function') window.refreshFoodAppBagDrawer();
    if (typeof window.syncFoodAppMenuBagBadges === 'function') window.syncFoodAppMenuBagBadges();
    const navTot = document.getElementById('navCartTotal');
    if (navTot) navTot.textContent = fmt(cart.reduce((s, x) => s + Number(x.lineTotal || 0), 0));

    close();
    if (state.onAdded) state.onAdded(cart);
    else showToast(wasEdit ? `Updated ${itemName}` : `Added ${state.qty}× ${itemName} to cart!`);
  });

  window.FoodAppItemModal = { open, close, dietaryBadge };
})();
