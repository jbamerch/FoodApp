(() => {
  const state = {
    branchId: document.getElementById('branchSelect')?.value || '',
    categoryId: 'all',
    search: '',
    categories: [],
    items: [],
    activeItem: null,
    qty: 1,
    cart: JSON.parse(localStorage.getItem('foodapp_pickup_cart') || '[]'),
  };

  const els = {
    branchSelect: document.getElementById('branchSelect'),
    search: document.getElementById('menuSearch'),
    pills: document.getElementById('categoryPills'),
    grid: document.getElementById('menuGrid'),
    cartBar: document.getElementById('cartBar'),
    cartCount: document.getElementById('cartCount'),
    cartTotal: document.getElementById('cartTotal'),
    cartDrawerTotal: document.getElementById('cartDrawerTotal'),
    cartItemsList: document.getElementById('cartItemsList'),
    itemModal: document.getElementById('itemModal'),
    cartModal: document.getElementById('cartModal'),
  };

  const fmt = (n) => '$' + Number(n || 0).toFixed(2);
  const saveCart = () => localStorage.setItem('foodapp_pickup_cart', JSON.stringify(state.cart));

  const dietaryBadge = (type) => {
    if (type === 'veg') return '<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">VEG</span>';
    if (type === 'vegan') return '<span class="text-[10px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">VEGAN</span>';
    if (type === 'non_veg') return '<span class="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">NON-VEG</span>';
    return '';
  };

  async function loadMenu() {
    const lang = window.FOODAPP_LANG || 'en';
    const url = `/api/menu?lang=${encodeURIComponent(lang)}&branch_id=${encodeURIComponent(state.branchId)}`;
    const res = await fetch(url);
    const data = await res.json();
    state.categories = data.categories || [];
    state.items = data.items || [];
    renderPills();
    renderItems();
  }

  function renderPills() {
    const pills = [{ id: 'all', name: 'All' }, ...state.categories];
    els.pills.innerHTML = pills
      .map((c) => {
        const active = String(state.categoryId) === String(c.id);
        return `<button data-cat="${c.id}" class="px-4 py-1.5 rounded-full text-sm whitespace-nowrap border transition ${
          active ? 'bg-brand-gold text-brand-navy border-brand-gold font-bold' : 'bg-brand-surface text-brand-muted border-slate-700 hover:border-brand-gold'
        }">${c.name}</button>`;
      })
      .join('');
    els.pills.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.categoryId = btn.dataset.cat;
        renderPills();
        renderItems();
      });
    });
  }

  function renderItems() {
    const q = state.search.toLowerCase();
    const filtered = state.items.filter((i) => {
      if (state.categoryId !== 'all' && String(i.category_id) !== String(state.categoryId)) return false;
      if (q && !(`${i.name} ${i.description}`.toLowerCase().includes(q))) return false;
      return true;
    });

    if (!filtered.length) {
      els.grid.innerHTML = '<p class="text-sm text-brand-muted">No dishes match your filter.</p>';
      return;
    }

    els.grid.innerHTML = filtered
      .map(
        (i) => `
      <div class="rounded-2xl bg-brand-surface border border-slate-800 overflow-hidden flex flex-col hover:border-brand-gold/50 transition">
        ${i.image_url ? `<img src="${i.image_url}" class="h-40 w-full object-cover" alt="${i.name}" />` : ''}
        <div class="p-4 flex-1 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-start justify-between gap-2">
              <h3 class="font-bold text-white">${i.name}</h3>
              <span class="font-bold text-brand-gold whitespace-nowrap">${fmt(i.price)}</span>
            </div>
            <div class="mt-1">${dietaryBadge(i.dietary_type)}</div>
            ${i.description ? `<p class="text-xs text-brand-muted mt-2">${i.description}</p>` : ''}
          </div>
          <button data-item="${i.id}" class="add-item-btn w-full py-2 rounded-xl bg-brand-card border border-slate-700 hover:bg-brand-gold hover:text-brand-navy hover:border-brand-gold text-sm font-semibold text-white transition">
            Customize & Add
          </button>
        </div>
      </div>`
      )
      .join('');

    els.grid.querySelectorAll('.add-item-btn').forEach((btn) => {
      btn.addEventListener('click', () => openItemModal(Number(btn.dataset.item)));
    });
  }

  function calcModalTotal() {
    if (!state.activeItem) return 0;
    let unit = Number(state.activeItem.price);
    const chosenVar = document.querySelector('input[name="modal_var"]:checked');
    if (chosenVar) unit += Number(chosenVar.dataset.price || 0);
    document.querySelectorAll('input[name="modal_extra"]:checked').forEach((el) => {
      unit += Number(el.dataset.price || 0);
    });
    return unit * state.qty;
  }

  function openItemModal(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    state.activeItem = item;
    state.qty = 1;
    document.getElementById('modalTitle').textContent = item.name;
    document.getElementById('modalDesc').textContent = item.description || '';
    document.getElementById('modalQty').textContent = '1';
    document.getElementById('modalNotes').value = '';

    const varWrap = document.getElementById('modalVariations');
    const varList = document.getElementById('modalVariationsList');
    if (item.variations && item.variations.length) {
      varWrap.classList.remove('hidden');
      varList.innerHTML = item.variations
        .map(
          (v, idx) => `
        <label class="flex items-center justify-between text-sm bg-brand-navy rounded-lg px-3 py-2 border border-slate-800 cursor-pointer">
          <span><input type="radio" name="modal_var" value="${v.id}" data-name="${v.name}" data-price="${v.price}" ${idx === 0 ? 'checked' : ''} class="mr-2" />${v.name}</span>
          <span class="text-brand-gold text-xs">${Number(v.price) > 0 ? '+' + fmt(v.price) : 'Included'}</span>
        </label>`
        )
        .join('');
    } else {
      varWrap.classList.add('hidden');
      varList.innerHTML = '';
    }

    const extWrap = document.getElementById('modalExtras');
    const extList = document.getElementById('modalExtrasList');
    if (item.extras && item.extras.length) {
      extWrap.classList.remove('hidden');
      extList.innerHTML = item.extras
        .map(
          (e) => `
        <label class="flex items-center justify-between text-sm bg-brand-navy rounded-lg px-3 py-2 border border-slate-800 cursor-pointer">
          <span><input type="checkbox" name="modal_extra" value="${e.id}" data-name="${e.name}" data-price="${e.price}" class="mr-2" />${e.name}</span>
          <span class="text-brand-gold text-xs">+${fmt(e.price)}</span>
        </label>`
        )
        .join('');
    } else {
      extWrap.classList.add('hidden');
      extList.innerHTML = '';
    }

    const updateModalPrice = () => {
      document.getElementById('modalPrice').textContent = fmt(calcModalTotal());
    };
    els.itemModal.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', updateModalPrice));
    updateModalPrice();

    els.itemModal.classList.remove('hidden');
    els.itemModal.classList.add('flex');
  }

  function renderCart() {
    const count = state.cart.reduce((s, x) => s + x.qty, 0);
    const total = state.cart.reduce((s, x) => s + x.lineTotal, 0);
    els.cartCount.textContent = count;
    els.cartTotal.textContent = fmt(total);
    els.cartDrawerTotal.textContent = fmt(total);
    if (count > 0) els.cartBar.classList.remove('hidden');
    else els.cartBar.classList.add('hidden');

    if (!state.cart.length) {
      els.cartItemsList.innerHTML = '<p class="text-sm text-brand-muted">Your pickup cart is empty.</p>';
      return;
    }
    els.cartItemsList.innerHTML = state.cart
      .map(
        (c, idx) => `
      <div class="rounded-xl bg-brand-navy border border-slate-800 p-3 flex items-start justify-between gap-2 text-sm">
        <div>
          <div class="font-semibold text-white">${c.qty}× ${c.name}</div>
          ${c.variation ? `<div class="text-xs text-slate-400">Option: ${c.variation}</div>` : ''}
          ${c.extras.length ? `<div class="text-xs text-slate-400">Extras: ${c.extras.join(', ')}</div>` : ''}
          ${c.notes ? `<div class="text-xs text-brand-gold/80 italic">${c.notes}</div>` : ''}
        </div>
        <div class="text-right">
          <div class="font-bold text-brand-gold">${fmt(c.lineTotal)}</div>
          <button data-rm="${idx}" class="text-xs text-rose-400 hover:underline mt-1">Remove</button>
        </div>
      </div>`
      )
      .join('');
    els.cartItemsList.querySelectorAll('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cart.splice(Number(btn.dataset.rm), 1);
        saveCart();
        renderCart();
      });
    });
  }

  // Events
  els.branchSelect?.addEventListener('change', (e) => {
    state.branchId = e.target.value;
    loadMenu();
  });
  els.search?.addEventListener('input', (e) => {
    state.search = e.target.value;
    renderItems();
  });
  document.getElementById('closeItemModal').addEventListener('click', () => {
    els.itemModal.classList.add('hidden');
    els.itemModal.classList.remove('flex');
  });
  document.getElementById('qtyMinus').addEventListener('click', () => {
    if (state.qty > 1) {
      state.qty--;
      document.getElementById('modalQty').textContent = state.qty;
      document.getElementById('modalPrice').textContent = fmt(calcModalTotal());
    }
  });
  document.getElementById('qtyPlus').addEventListener('click', () => {
    state.qty++;
    document.getElementById('modalQty').textContent = state.qty;
    document.getElementById('modalPrice').textContent = fmt(calcModalTotal());
  });
  document.getElementById('addToCartBtn').addEventListener('click', () => {
    if (!state.activeItem) return;
    const vEl = document.querySelector('input[name="modal_var"]:checked');
    const extras = [...document.querySelectorAll('input[name="modal_extra"]:checked')].map((x) => x.dataset.name);
    state.cart.push({
      branch_id: state.branchId,
      item_id: state.activeItem.id,
      name: state.activeItem.name,
      qty: state.qty,
      variation_id: vEl ? Number(vEl.value) : null,
      variation: vEl ? vEl.dataset.name : null,
      extra_ids: [...document.querySelectorAll('input[name="modal_extra"]:checked')].map((x) => Number(x.value)),
      extras,
      notes: document.getElementById('modalNotes').value.trim(),
      lineTotal: calcModalTotal(),
    });
    saveCart();
    renderCart();
    els.itemModal.classList.add('hidden');
    els.itemModal.classList.remove('flex');
  });
  document.getElementById('openCartBtn').addEventListener('click', () => {
    renderCart();
    els.cartModal.classList.remove('hidden');
    els.cartModal.classList.add('flex');
  });
  document.getElementById('closeCartBtn').addEventListener('click', () => {
    els.cartModal.classList.add('hidden');
    els.cartModal.classList.remove('flex');
  });
  document.getElementById('clearCartBtn').addEventListener('click', () => {
    state.cart = [];
    saveCart();
    renderCart();
  });

  renderCart();
  loadMenu();
})();
