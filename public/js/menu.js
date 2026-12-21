(() => {
  const params = new URLSearchParams(window.location.search);
  const state = {
    branchId: document.getElementById('branchSelect')?.value || '',
    categoryId: params.get('cat') || 'all',
    search: params.get('q') || '',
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
  if (els.search && state.search) els.search.value = state.search;

  const fmt = (n) => '$' + Number(n || 0).toFixed(2);
  const saveCart = () => {
    localStorage.setItem('foodapp_pickup_cart', JSON.stringify(state.cart));
    const navTot = document.getElementById('navCartTotal');
    if (navTot) navTot.textContent = fmt(state.cart.reduce((s, x) => s + x.lineTotal, 0));
  };

  const dietaryBadge = (type) => {
    if (type === 'veg') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">VEG</span>';
    if (type === 'vegan') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">VEGAN</span>';
    if (type === 'non_veg') return '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">NON-VEG</span>';
    return '';
  };

  async function loadMenu() {
    const lang = window.FOODAPP_LANG || 'en';
    const url = `/api/menu?lang=${encodeURIComponent(lang)}&branch_id=${encodeURIComponent(state.branchId)}`;
    const data = await (await fetch(url)).json();
    state.categories = data.categories || [];
    state.items = data.items || [];
    renderPills();
    renderItems();
  }

  function renderPills() {
    const pills = [{ id: 'all', name: 'All Items' }, ...state.categories];
    els.pills.innerHTML = pills.map((c) => {
      const active = String(state.categoryId) === String(c.id);
      return `<button data-cat="${c.id}" class="px-4 py-2 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap border transition ${
        active ? 'bg-primary text-white border-primary shadow-fk-btn' : 'bg-white text-paragraph border-slate-200 hover:border-primary hover:text-primary'
      }">${c.name}</button>`;
    }).join('');
    els.pills.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => { state.categoryId = btn.dataset.cat; renderPills(); renderItems(); });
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
      els.grid.innerHTML = '<div class="col-span-full fk-card p-8 text-center text-sm text-paragraph">No dishes match your filter.</div>';
      return;
    }
    els.grid.innerHTML = filtered.map((i) => `
      <div class="fk-card overflow-hidden flex flex-col hover:border-primary transition group">
        <div class="h-44 bg-canvas flex items-center justify-center overflow-hidden relative">
          ${i.image_url ? `<img src="${i.image_url}" class="h-full w-full object-cover group-hover:scale-105 transition" alt="${i.name}" />` : '<span class="text-5xl">🍛</span>'}
          <div class="absolute top-3 left-3">${dietaryBadge(i.dietary_type)}</div>
        </div>
        <div class="p-4 flex-1 flex flex-col justify-between gap-3">
          <div>
            <h3 class="font-bold text-heading text-sm">${i.name}</h3>
            ${i.description ? `<p class="text-xs text-paragraph mt-1 line-clamp-2">${i.description}</p>` : ''}
          </div>
          <div class="flex items-center justify-between pt-2 border-t border-borderline">
            <span class="font-extrabold text-heading">${fmt(i.price)}</span>
            <button data-item="${i.id}" class="add-item-btn inline-flex items-center gap-1 rounded-full bg-primary-light hover:bg-primary text-primary hover:text-white text-xs font-bold px-3.5 py-1.5 transition">
              + Add
            </button>
          </div>
        </div>
      </div>`).join('');

    els.grid.querySelectorAll('.add-item-btn').forEach((btn) => {
      btn.addEventListener('click', () => openItemModal(Number(btn.dataset.item)));
    });
  }

  function calcModalTotal() {
    if (!state.activeItem) return 0;
    let unit = Number(state.activeItem.price);
    const chosenVar = document.querySelector('input[name="modal_var"]:checked');
    if (chosenVar) unit += Number(chosenVar.dataset.price || 0);
    document.querySelectorAll('input[name="modal_extra"]:checked').forEach((el) => { unit += Number(el.dataset.price || 0); });
    return unit * state.qty;
  }

  function openItemModal(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    state.activeItem = item; state.qty = 1;
    document.getElementById('modalTitle').textContent = item.name;
    document.getElementById('modalDesc').textContent = item.description || '';
    document.getElementById('modalQty').textContent = '1';
    document.getElementById('modalNotes').value = '';

    const varWrap = document.getElementById('modalVariations');
    const varList = document.getElementById('modalVariationsList');
    if (item.variations && item.variations.length) {
      varWrap.classList.remove('hidden');
      varList.innerHTML = item.variations.map((v, idx) => `
        <label class="flex items-center justify-between text-sm bg-canvas rounded-xl px-3.5 py-2.5 border border-borderline cursor-pointer">
          <span><input type="radio" name="modal_var" value="${v.id}" data-name="${v.name}" data-price="${v.price}" ${idx === 0 ? 'checked' : ''} class="mr-2 accent-[#FF006B]" />${v.name}</span>
          <span class="text-primary font-semibold text-xs">${Number(v.price) > 0 ? '+' + fmt(v.price) : 'Included'}</span>
        </label>`).join('');
    } else { varWrap.classList.add('hidden'); varList.innerHTML = ''; }

    const extWrap = document.getElementById('modalExtras');
    const extList = document.getElementById('modalExtrasList');
    if (item.extras && item.extras.length) {
      extWrap.classList.remove('hidden');
      extList.innerHTML = item.extras.map((e) => `
        <label class="flex items-center justify-between text-sm bg-canvas rounded-xl px-3.5 py-2.5 border border-borderline cursor-pointer">
          <span><input type="checkbox" name="modal_extra" value="${e.id}" data-name="${e.name}" data-price="${e.price}" class="mr-2 accent-[#FF006B]" />${e.name}</span>
          <span class="text-primary font-semibold text-xs">+${fmt(e.price)}</span>
        </label>`).join('');
    } else { extWrap.classList.add('hidden'); extList.innerHTML = ''; }

    const updateModalPrice = () => { document.getElementById('modalPrice').textContent = fmt(calcModalTotal()); };
    els.itemModal.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', updateModalPrice));
    updateModalPrice();
    els.itemModal.classList.remove('hidden'); els.itemModal.classList.add('flex');
  }

  function renderCart() {
    const count = state.cart.reduce((s, x) => s + x.qty, 0);
    const total = state.cart.reduce((s, x) => s + x.lineTotal, 0);
    els.cartCount.textContent = count;
    els.cartTotal.textContent = fmt(total);
    els.cartDrawerTotal.textContent = fmt(total);
    els.cartBar.classList.toggle('hidden', count === 0);

    if (!state.cart.length) {
      els.cartItemsList.innerHTML = '<p class="text-sm text-paragraph">Your pickup cart is empty.</p>';
      return;
    }
    els.cartItemsList.innerHTML = state.cart.map((c, idx) => `
      <div class="rounded-xl bg-canvas border border-borderline p-3 flex items-start justify-between gap-2 text-sm">
        <div>
          <div class="font-bold text-heading">${c.qty}× ${c.name}</div>
          ${c.variation ? `<div class="text-xs text-paragraph">Option: ${c.variation}</div>` : ''}
          ${c.extras.length ? `<div class="text-xs text-paragraph">Extras: ${c.extras.join(', ')}</div>` : ''}
          ${c.notes ? `<div class="text-xs text-primary italic">${c.notes}</div>` : ''}
        </div>
        <div class="text-right">
          <div class="font-bold text-heading">${fmt(c.lineTotal)}</div>
          <button data-rm="${idx}" class="text-xs text-rose-500 hover:underline mt-1">Remove</button>
        </div>
      </div>`).join('');
    els.cartItemsList.querySelectorAll('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => { state.cart.splice(Number(btn.dataset.rm), 1); saveCart(); renderCart(); });
    });
  }

  els.branchSelect?.addEventListener('change', (e) => { state.branchId = e.target.value; loadMenu(); });
  els.search?.addEventListener('input', (e) => { state.search = e.target.value; renderItems(); });
  document.getElementById('closeItemModal').addEventListener('click', () => { els.itemModal.classList.add('hidden'); els.itemModal.classList.remove('flex'); });
  document.getElementById('qtyMinus').addEventListener('click', () => { if (state.qty > 1) { state.qty--; document.getElementById('modalQty').textContent = state.qty; document.getElementById('modalPrice').textContent = fmt(calcModalTotal()); } });
  document.getElementById('qtyPlus').addEventListener('click', () => { state.qty++; document.getElementById('modalQty').textContent = state.qty; document.getElementById('modalPrice').textContent = fmt(calcModalTotal()); });
  document.getElementById('addToCartBtn').addEventListener('click', () => {
    if (!state.activeItem) return;
    const vEl = document.querySelector('input[name="modal_var"]:checked');
    const extras = [...document.querySelectorAll('input[name="modal_extra"]:checked')].map((x) => x.dataset.name);
    state.cart.push({
      branch_id: state.branchId, item_id: state.activeItem.id, name: state.activeItem.name, qty: state.qty,
      variation_id: vEl ? Number(vEl.value) : null, variation: vEl ? vEl.dataset.name : null,
      extra_ids: [...document.querySelectorAll('input[name="modal_extra"]:checked')].map((x) => Number(x.value)),
      extras, notes: document.getElementById('modalNotes').value.trim(), lineTotal: calcModalTotal(),
    });
    saveCart(); renderCart();
    els.itemModal.classList.add('hidden'); els.itemModal.classList.remove('flex');
  });
  document.getElementById('openCartBtn').addEventListener('click', () => { renderCart(); els.cartModal.classList.remove('hidden'); els.cartModal.classList.add('flex'); });
  document.getElementById('closeCartBtn').addEventListener('click', () => { els.cartModal.classList.add('hidden'); els.cartModal.classList.remove('flex'); });
  document.getElementById('clearCartBtn').addEventListener('click', () => { state.cart = []; saveCart(); renderCart(); });

  renderCart(); loadMenu();
})();
