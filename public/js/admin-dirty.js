/**
 * Global Admin Unsaved-Changes Notifier.
 * Tracks user edits (`e.isTrusted`) on any admin configuration form,
 * displays a sticky bottom "Unsaved changes" banner with a 1-click Save button,
 * and warns before leaving the page with pending edits.
 */
(function () {
  const cfg = window.FOODAPP_ADMIN_ALARM_CONFIG || {};
  // Skip live kitchen/terminal screens where inputs are transient actions, not saved settings
  if (['tablet', 'kds', 'oss', 'pos'].includes(cfg.activeNav)) return;

  const IGNORED_IDS = new Set([
    'iconSearchInput',
    'customIconInput',
    'testEmailRecipient',
    'payoutFrom',
    'payoutTo',
    'payoutLabelInput',
    'payoutRefInput',
    'menuSearch',
    'staffSearch',
    'orderSearch',
  ]);

  let dirtyForm = null;
  let barEl = null;

  function ensureBar() {
    if (barEl) return barEl;
    barEl = document.createElement('div');
    barEl.id = 'adminUnsavedBar';
    barEl.className = 'fixed bottom-4 left-1/2 -translate-x-1/2 z-50 hidden max-w-[94vw] w-auto';
    barEl.innerHTML = `
      <div class="flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-2xl shadow-2xl border-2 border-amber-400 bg-amber-50 text-amber-950">
        <div class="flex items-center gap-2 text-xs sm:text-sm font-bold">
          <span class="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse shrink-0"></span>
          <span>You have unsaved changes</span>
        </div>
        <div class="flex items-center gap-2 ml-auto">
          <button type="button" id="adminUnsavedDiscardBtn"
            class="px-3 py-1.5 rounded-xl text-xs font-semibold border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 transition cursor-pointer">
            Discard
          </button>
          <button type="button" id="adminUnsavedSaveBtn"
            class="px-4 py-1.5 rounded-xl text-xs font-bold fk-bg-primary text-white shadow-sm hover:opacity-90 transition cursor-pointer">
            Save Changes
          </button>
        </div>
      </div>`;
    document.body.appendChild(barEl);

    document.getElementById('adminUnsavedSaveBtn').addEventListener('click', () => {
      if (!dirtyForm) return;
      if (typeof dirtyForm.requestSubmit === 'function') {
        dirtyForm.requestSubmit();
      } else {
        dirtyForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    });

    document.getElementById('adminUnsavedDiscardBtn').addEventListener('click', () => {
      clearDirty();
      window.location.reload();
    });

    return barEl;
  }

  function markDirty(form) {
    dirtyForm = form;
    const bar = ensureBar();
    bar.classList.remove('hidden');
  }

  function clearDirty() {
    dirtyForm = null;
    if (barEl) barEl.classList.add('hidden');
  }

  function isTrackableControl(target) {
    if (!target || !target.matches || !target.matches('input, select, textarea')) return false;
    if (target.type === 'search' || target.type === 'button' || target.type === 'submit' || target.type === 'file') return false;
    if (target.id && IGNORED_IDS.has(target.id)) return false;
    if (target.closest('[data-no-dirty]')) return false;
    const form = target.closest('form');
    if (!form) return false;
    if (form.dataset.noDirty !== undefined) return false;
    // Ignore forms outside main/modals (e.g. header controls)
    if (!target.closest('main')) return false;
    return true;
  }

  function handleEdit(e) {
    if (!e.isTrusted) return;
    if (!isTrackableControl(e.target)) return;
    const form = e.target.closest('form');
    if (form) markDirty(form);
  }

  document.addEventListener('input', handleEdit, true);
  document.addEventListener('change', handleEdit, true);

  document.addEventListener('submit', (e) => {
    if (dirtyForm && e.target === dirtyForm) {
      clearDirty();
    }
  }, true);

  document.addEventListener('reset', (e) => {
    if (dirtyForm && e.target === dirtyForm) {
      clearDirty();
    }
  }, true);

  // Also clear when clicking explicit Cancel buttons inside modals/forms
  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('button');
    if (!btn) return;
    if (/cancel|close/i.test(btn.textContent || '') && dirtyForm && btn.closest('form') === dirtyForm) {
      clearDirty();
    }
  }, true);

  // Expose helper in case any page saves via custom button without form submit
  window.clearAdminDirtyState = clearDirty;

  window.addEventListener('beforeunload', (e) => {
    if (!dirtyForm) return;
    e.preventDefault();
    e.returnValue = '';
  });
})();
