const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { getEnabledProviders } = require('../services/paymentService');

const router = express.Router();

// --- Storefront (Pickup Only) ---
router.get('/', async (req, res, next) => {
  try {
    const branches = res.locals.activeBranches || [];

    let heroDish = null;
    try {
      const site = res.locals.site || {};
      const lang = req.lang || 'en';
      const selectedIds = String(site.hero_featured_item_ids || '')
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0);

      let pool = [];
      if (selectedIds.length) {
        const [rows] = await db.query(
          `SELECT i.id, i.slug, i.price, i.image_url, COALESCE(it.name, iten.name, i.slug) AS name
           FROM items i
           JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
           LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = ?
           LEFT JOIN item_translations iten ON iten.item_id = i.id AND iten.language_code = 'en'
           WHERE i.is_active = 1 AND i.id IN (?)`,
          [lang, selectedIds]
        );
        pool = rows;
      }
      if (!pool.length) {
        const [rows] = await db.query(
          `SELECT i.id, i.slug, i.price, i.image_url, COALESCE(it.name, iten.name, i.slug) AS name
           FROM items i
           JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
           LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = ?
           LEFT JOIN item_translations iten ON iten.item_id = i.id AND iten.language_code = 'en'
           WHERE i.is_active = 1
           ORDER BY i.is_featured DESC, i.sort_order ASC
           LIMIT 10`,
          [lang]
        );
        pool = rows;
      }
      if (pool.length) {
        heroDish = pool[Math.floor(Math.random() * pool.length)];
      }
    } catch {
      heroDish = null;
    }

    const brandName = (res.locals.site && res.locals.site.brand_name) || res.locals.t('app_name');
    res.render('storefront/home', { branches, heroDish, pageTitle: brandName });
  } catch (err) {
    next(err);
  }
});

router.get('/menu', async (_req, res, next) => {
  try {
    const branches = res.locals.activeBranches || [];
    const selectedBranchId = res.locals.activeBranch?.id || null;
    const brandName = (res.locals.site && res.locals.site.brand_name) || res.locals.t('app_name');
    res.render('storefront/menu', {
      pageTitle: `${res.locals.t('nav.menu')} - ${brandName}`,
      branches,
      selectedBranchId,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/checkout', async (_req, res, next) => {
  try {
    const branches = res.locals.activeBranches || [];
    const selectedBranchId = res.locals.activeBranch?.id || null;
    const [pmRows] = await db.query('SELECT slug, name FROM payment_methods WHERE is_enabled = 1 ORDER BY sort_order ASC');
    const configuredMap = new Map(getEnabledProviders().map((p) => [p.slug, p.configured]));
    const paymentMethods = pmRows.map((p) => ({
      ...p,
      configured: configuredMap.has(p.slug) ? Boolean(configuredMap.get(p.slug)) : true,
    }));
    res.render('storefront/checkout', { pageTitle: 'Pickup Checkout', branches, selectedBranchId, paymentMethods });
  } catch (err) {
    next(err);
  }
});

// Dynamic PWA Web App Manifest using restaurant's own Brand Name, Colors & Logo
router.get('/manifest.webmanifest', (_req, res) => {
  const site = res.locals.site || {};
  const name = site.brand_name || 'FoodApp Pickup';
  const themeColor = site.sf_color_primary || site.color_primary || '#EA580C';
  const bgColor = site.sf_bg_page || '#FAF7F2';
  const icons = [];
  if (site.logo_url) {
    icons.push({ src: site.logo_url, sizes: '192x192', type: 'image/png', purpose: 'any' });
    icons.push({ src: site.logo_url, sizes: '512x512', type: 'image/png', purpose: 'any' });
  }
  res.setHeader('Content-Type', 'application/manifest+json');
  res.json({
    name,
    short_name: name.slice(0, 14),
    start_url: '/menu',
    display: 'standalone',
    background_color: bgColor,
    theme_color: themeColor,
    icons,
  });
});

router.get('/gift-cards', (_req, res) => {
  res.render('storefront/gift-cards', { pageTitle: 'Digital Gift Cards' });
});

router.get('/track', (_req, res) => {
  res.render('storefront/track', { pageTitle: 'Track Your Order' });
});

router.get('/order/:orderNumber', (req, res) => {
  res.render('storefront/order-status', { pageTitle: `Order ${req.params.orderNumber}`, orderNumber: req.params.orderNumber });
});

router.get('/order/:orderNumber/receipt', async (req, res, next) => {
  try {
    const [[order]] = await db.query(
      `SELECT o.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone
       FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.order_number = ? LIMIT 1`,
      [req.params.orderNumber]
    );
    if (!order) return res.status(404).render('pages/error', { status: 404, message: 'Order not found' });
    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.render('storefront/receipt', { order, items });
  } catch (err) {
    next(err);
  }
});

router.get('/kiosk', async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 AND pickup_enabled = 1 ORDER BY is_main DESC, id ASC');
    res.render('storefront/kiosk', { pageTitle: 'Self-Order Kiosk', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/account', requireAuth, (req, res) => {
  res.render('storefront/account', { pageTitle: 'My Orders' });
});

// --- QR Table Ordering ---
router.get('/table/:slug', async (req, res, next) => {
  try {
    const [[table]] = await db.query(
      `SELECT t.*, b.name AS branch_name FROM dining_tables t JOIN branches b ON b.id = t.branch_id WHERE t.slug = ? AND t.is_active = 1 LIMIT 1`,
      [req.params.slug]
    );
    if (!table) return res.status(404).render('pages/error', { status: 404, message: 'Dining table not found' });
    res.render('table/menu', { pageTitle: `Table ${table.name}`, table });
  } catch (err) {
    next(err);
  }
});

// --- CMS Pages ---
router.get('/page/:slug', async (req, res, next) => {
  try {
    const { sanitizeCmsHtml } = require('../config/security');
    const [[page]] = await db.query('SELECT * FROM pages WHERE slug = ? AND is_active = 1 LIMIT 1', [req.params.slug]);
    if (!page) return res.status(404).render('pages/error', { status: 404, message: 'Page not found' });
    res.render('pages/cms', { pageTitle: page.title, page: { ...page, content_html: sanitizeCmsHtml(page.content_html) } });
  } catch (err) {
    next(err);
  }
});

// --- Auth ---
router.get('/login', (req, res) => {
  if (req.user) return res.redirect(req.user.role_name === 'customer' ? '/account' : '/admin');
  res.render('auth/login', { pageTitle: res.locals.t('auth.login_title') });
});

// --- Admin & Restaurant Operations Portal (Default-Deny + Smart Landing) ---
router.get('/admin', requireAuth, async (req, res, next) => {
  try {
    if (!res.locals.can('dashboard.view')) {
      const landingRoutes = [
        [['tablet.use', 'kds.use'], '/admin/tablet'],
        ['orders.view', '/admin/orders'],
        ['pos.use', '/admin/pos'],
        ['kds.use', '/admin/kds'],
        ['menu.manage', '/admin/menu'],
        ['reports.view', '/admin/reports'],
        [['settings.manage', 'settings.branding', 'settings.payments', 'settings.alerts'], '/admin/settings'],
      ];
      for (const [perm, dest] of landingRoutes) {
        if (res.locals.can(perm)) return res.redirect(dest);
      }
      return res.status(403).render('pages/error', { status: 403, message: 'Access denied' });
    }
    const [branches] = await db.query('SELECT id, name, slug, pickup_enabled, is_active FROM branches ORDER BY is_main DESC, id ASC');
    res.render('admin/dashboard', { pageTitle: res.locals.t('admin.dashboard'), branches, activeNav: 'dashboard' });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/orders', requireAuth, requirePermission('orders.view'), (_req, res) => {
  res.render('admin/orders', { pageTitle: 'Orders Queue', activeNav: 'orders' });
});

router.get('/admin/pos', requireAuth, requirePermission('pos.use'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/pos', { pageTitle: 'POS', activeNav: 'pos', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/kds', requireAuth, requirePermission('kds.use'), (_req, res) => {
  res.render('admin/kds', { pageTitle: 'Kitchen Display (KDS)', activeNav: 'kds' });
});

router.get('/admin/tablet', requireAuth, requirePermission(['tablet.use', 'kds.use']), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/tablet', { pageTitle: 'Order Receiver (Tablet)', activeNav: 'tablet', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/printers', requireAuth, requirePermission('printers.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/printers', { pageTitle: 'Kitchen Printers', activeNav: 'printers', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/orders/:id/kitchen-ticket', requireAuth, requirePermission('orders.view'), async (req, res, next) => {
  try {
    const [[order]] = await db.query(
      `SELECT o.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone
       FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ? LIMIT 1`,
      [Number(req.params.id)]
    );
    if (!order) return res.status(404).render('pages/error', { status: 404, message: 'Order not found' });
    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
    res.render('admin/kitchen-ticket', { order, items, autoprint: req.query.autoprint === '1' });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/oss', requireAuth, requirePermission('oss.view'), (_req, res) => {
  res.render('admin/oss', { pageTitle: 'Order Status Screen (OSS)', activeNav: 'oss' });
});

router.get('/admin/branches', requireAuth, requirePermission('branches.manage'), (_req, res) => {
  res.render('admin/branches', { pageTitle: res.locals.t('admin.branches'), activeNav: 'branches' });
});

router.get('/admin/menu', requireAuth, requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    const [languages] = await db.query('SELECT code, name FROM languages WHERE is_active = 1 ORDER BY is_default DESC, code ASC');
    res.render('admin/menu', { pageTitle: res.locals.t('admin.menu'), activeNav: 'menu', branches, languages });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/variations', requireAuth, requirePermission('menu.manage'), (_req, res) => {
  res.render('admin/variations', { pageTitle: 'Variations', activeNav: 'variations' });
});

router.get('/admin/tables', requireAuth, requirePermission('tables.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/tables', { pageTitle: 'Dining Tables & QR', activeNav: 'tables', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/coupons', requireAuth, requirePermission('coupons.manage'), (_req, res) => {
  res.render('admin/coupons', { pageTitle: 'Coupons', activeNav: 'coupons' });
});

router.get('/admin/staff', requireAuth, requirePermission(['staff.manage', 'roles.manage']), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/staff', { pageTitle: 'Staff & Users', activeNav: 'staff', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/reports', requireAuth, requirePermission('reports.view'), (_req, res) => {
  res.render('admin/reports', { pageTitle: 'Sales Reports', activeNav: 'reports' });
});

router.get('/admin/extras', requireAuth, requirePermission('offers.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY is_main DESC, id ASC');
    res.render('admin/extras', { pageTitle: 'Marketing & Extras', activeNav: 'extras', branches });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/settings', requireAuth, requirePermission(['settings.manage', 'settings.branding', 'settings.payments', 'settings.alerts', 'pages.manage']), (_req, res) => {
  res.render('admin/settings', { pageTitle: 'Settings', activeNav: 'settings' });
});

module.exports = router;
