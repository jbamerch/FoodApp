(() => {
  const params = new URLSearchParams(window.location.search);
  const state = {
    branchId: document.getElementById('branchSelect')?.value || '',
    categoryId: params.get('cat') || 'all',
    search: params.get('q') || '',
    categories: [],
    items: [],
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
    cartModal: document.getElementById('cartModal'),
  };
  if (els.search && state.search) els.search.value = state.search;

  const fmt = (n) => '$' + Number(n || 0).toFixed(2);
  const showImages = () => (window.FOODAPP_MENU_CONFIG ? window.FOODAPP_MENU_CONFIG.showImages : true);
  const badge = (type) => (window.FoodAppItemModal ? window.FoodAppItemModal.dietaryBadge(type) : '');

  const saveCart = () => {
    localStorage.setItem('foodapp_pickup_cart', JSON.stringify(state.cart));
    const navTot = document.getElementById('navCartTotal');
    if (navTot) navTot.textContent = fmt(state.cart.reduce((s, x) => s + Number(x.lineTotal || 0), 0));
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
      return `<button data-cat="${c.id}" class="px-4 py-2 rounded-full text-sm sm:text-base font-semibold whitespace-nowrap border transition ${
        active ? 'fk-bg-primary text-white fk-border-primary shadow' : ''
      }" style="${active ? '' : 'background: var(--fk-surface); color: var(--fk-paragraph); border-color: var(--fk-border);'}">${c.name}</button>`;
    }).join('');
    els.pills.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => { state.categoryId = btn.dataset.cat; renderPills(); renderItems(); });
    });
  }

  function openItem(id) {
    const item = state.items.find((x) => Number(x.id) === Number(id));
    if (!item || item.sold_out_today || !window.FoodAppItemModal) return;
    window.FoodAppItemModal.open(item, {
      branchId: state.branchId,
      onAdded: (updatedCart) => {
        state.cart = updatedCart;
        renderCart();
      },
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
      els.grid.innerHTML = '<div class="col-span-full fk-card p-8 text-center text-sm" style="color: var(--fk-paragraph);">No dishes match your filter.</div>';
      return;
    }

    const withImages = showImages();
    const foodIcons = window.FOODAPP_FOOD_ICONS;
    els.grid.innerHTML = filtered.map((i) => {
      const soldOut = Boolean(i.sold_out_today);
      const itemMedia = i.image_url || (foodIcons ? foodIcons.getDefaultItemIcon(i) : '');
      const itemFrame = (withImages && foodIcons)
        ? foodIcons.renderRoundFrame(itemMedia, i.name, { sizeClass: 'w-28 h-28 sm:w-32 sm:h-32', iconPad: 'p-3', extraClass: soldOut ? 'mx-auto opacity-50 grayscale' : 'mx-auto group-hover:scale-105 transition' })
        : '';
      return `
      <div ${soldOut ? '' : `data-open-item="${i.id}" role="button" tabindex="0"`} class="fk-card overflow-hidden flex flex-col ${soldOut ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer hover:opacity-95'} transition group p-5 gap-3">
        ${withImages ? `
          <div class="relative flex items-center justify-center pt-1 pb-2">
            ${itemFrame}
            <div class="absolute -top-1 -right-1">${soldOut ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">SOLD OUT</span>' : badge(i.dietary_type)}</div>
          </div>
        ` : ''}
        <div class="flex-1 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-start justify-between gap-2">
              <h3 class="font-bold text-base sm:text-lg leading-snug" style="color: var(--fk-heading);">${i.name}</h3>
              ${!withImages ? `<span class="shrink-0">${soldOut ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">SOLD OUT</span>' : badge(i.dietary_type)}</span>` : ''}
            </div>
            ${i.description ? `<p class="text-sm leading-relaxed mt-1.5 line-clamp-2" style="color: var(--fk-paragraph);">${i.description}</p>` : ''}
          </div>
          <div class="flex items-center justify-between pt-3 border-t" style="border-color: var(--fk-border);">
            <span class="font-extrabold text-base sm:text-lg" style="color: var(--fk-heading);">${fmt(i.price)}</span>
            ${soldOut
              ? '<span class="text-xs font-bold px-3 py-1.5 rounded-full bg-slate-200 text-slate-600">Sold Out Today</span>'
              : `<button type="button" data-open-item="${i.id}" class="inline-flex items-center gap-1 rounded-full fk-bg-primary-light fk-text-primary text-sm font-bold px-4 py-1.5 transition hover:opacity-85">+ Add</button>`}
          </div>
        </div>
      </div>`;
    }).join('');

    els.grid.querySelectorAll('[data-open-item]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        openItem(Number(el.dataset.openItem));
      });
      if (el.getAttribute('role') === 'button') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(Number(el.dataset.openItem)); }
        });
      }
    });
  }

  function renderCart() {
    const count = state.cart.reduce((s, x) => s + x.qty, 0);
    const total = state.cart.reduce((s, x) => s + Number(x.lineTotal || 0), 0);
    els.cartCount.textContent = count;
    els.cartTotal.textContent = fmt(total);
    els.cartDrawerTotal.textContent = fmt(total);
    els.cartBar.classList.toggle('hidden', count === 0);

    if (!state.cart.length) {
      els.cartItemsList.innerHTML = '<p class="text-sm" style="color: var(--fk-paragraph);">Your pickup cart is empty.</p>';
      return;
    }
    els.cartItemsList.innerHTML = state.cart.map((c, idx) => `
      <div class="rounded-xl border p-3 flex items-start justify-between gap-2 text-sm" style="background: var(--fk-bg); border-color: var(--fk-border);">
        <div>
          <div class="font-bold" style="color: var(--fk-heading);">${c.qty}× ${c.name}</div>
          ${c.variation ? `<div class="text-xs" style="color: var(--fk-paragraph);">Option: ${c.variation}</div>` : ''}
          ${(c.extras || []).length ? `<div class="text-xs" style="color: var(--fk-paragraph);">Extras: ${c.extras.join(', ')}</div>` : ''}
          ${c.notes ? `<div class="text-xs fk-text-primary italic">${c.notes}</div>` : ''}
        </div>
        <div class="text-right">
          <div class="font-bold" style="color: var(--fk-heading);">${fmt(c.lineTotal)}</div>
          <button data-rm="${idx}" class="text-xs text-rose-500 hover:underline mt-1">Remove</button>
        </div>
      </div>`).join('');
    els.cartItemsList.querySelectorAll('[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => { state.cart.splice(Number(btn.dataset.rm), 1); saveCart(); renderCart(); loadCartUpsells(); });
    });
  }

  async function loadCartUpsells() {
    if (!state.cart.length) return;
    let upsellBox = document.getElementById('cartUpsellsBox');
    if (!upsellBox && els.cartItemsList?.parentNode) {
      upsellBox = document.createElement('div');
      upsellBox.id = 'cartUpsellsBox';
      upsellBox.className = 'space-y-2 pt-2 border-t';
      upsellBox.style.borderColor = 'var(--fk-border)';
      els.cartItemsList.after(upsellBox);
    }
    if (!upsellBox) return;
    try {
      const ids = state.cart.map((c) => c.item_id).join(',');
      const { upsells = [] } = await (await fetch(`/api/upsells?item_ids=${encodeURIComponent(ids)}&branch_id=${encodeURIComponent(state.branchId)}`)).json();
      if (!upsells.length) { upsellBox.classList.add('hidden'); return; }
      upsellBox.classList.remove('hidden');
      upsellBox.innerHTML = `<div class="text-xs font-bold uppercase tracking-wider fk-text-primary">Goes Well With</div>` +
        upsells.slice(0, 2).map((u) => `
          <div class="flex items-center justify-between gap-2 text-xs rounded-xl border p-2.5" style="background: var(--fk-bg); border-color: var(--fk-border);">
            <span class="font-bold truncate" style="color: var(--fk-heading);">${u.name} <span class="fk-text-primary">${fmt(u.price)}</span></span>
            <button type="button" data-cart-upsell="${u.id}" class="px-2.5 py-1 rounded-full fk-bg-primary-light fk-text-primary font-bold shrink-0">+ Add</button>
          </div>`).join('');
      upsellBox.querySelectorAll('[data-cart-upsell]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const u = upsells.find((x) => Number(x.id) === Number(btn.dataset.cartUpsell));
          if (!u) return;
          state.cart.push({
            branch_id: state.branchId,
            item_id: u.id,
            name: u.name,
            qty: 1,
            variation_id: null,
            variation_ids: [],
            extra_ids: [],
            notes: '',
            lineTotal: Number(u.price),
          });
          saveCart();
          renderCart();
          loadCartUpsells();
        });
      });
    } catch {}
  }

  els.branchSelect?.addEventListener('change', (e) => { state.branchId = e.target.value; loadMenu(); });
  els.search?.addEventListener('input', (e) => { state.search = e.target.value; renderItems(); });
  document.getElementById('openCartBtn').addEventListener('click', () => { renderCart(); loadCartUpsells(); els.cartModal.classList.remove('hidden'); els.cartModal.classList.add('flex'); });
  document.getElementById('closeCartBtn').addEventListener('click', () => { els.cartModal.classList.add('hidden'); els.cartModal.classList.remove('flex'); });
  document.getElementById('clearCartBtn').addEventListener('click', () => { state.cart = []; saveCart(); renderCart(); });

  renderCart();
  loadMenu();
})();
