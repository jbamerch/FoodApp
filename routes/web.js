const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');

const router = express.Router();

// --- Storefront (Pickup Only) ---
router.get('/', async (_req, res, next) => {
  try {
    const [branches] = await db.query(
      'SELECT id, name, slug, address, city, phone FROM branches WHERE is_active = 1 AND pickup_enabled = 1 ORDER BY id ASC'
    ).catch(() => [[]]);
    res.render('storefront/home', { branches, pageTitle: res.locals.t('app_name') });
  } catch (err) {
    next(err);
  }
});

router.get('/menu', async (req, res, next) => {
  try {
    const [branches] = await db.query(
      'SELECT id, name, slug, address, city, phone FROM branches WHERE is_active = 1 AND pickup_enabled = 1 ORDER BY id ASC'
    );
    const selectedBranchId = req.query.branch_id ? Number(req.query.branch_id) : (branches[0]?.id || null);
    res.render('storefront/menu', {
      pageTitle: `${res.locals.t('nav.menu')} - ${res.locals.t('app_name')}`,
      branches,
      selectedBranchId,
    });
  } catch (err) {
    next(err);
  }
});

// --- Auth ---
router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/admin');
  res.render('auth/login', { pageTitle: res.locals.t('auth.login_title') });
});

// --- Admin Portal ---
router.get('/admin', requireAuth, requirePermission('dashboard.view'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name, slug, pickup_enabled, is_active FROM branches ORDER BY id ASC');
    res.render('admin/dashboard', { pageTitle: res.locals.t('admin.dashboard'), branches, activeNav: 'dashboard' });
  } catch (err) {
    next(err);
  }
});

router.get('/admin/branches', requireAuth, requirePermission('branches.manage'), (_req, res) => {
  res.render('admin/branches', { pageTitle: res.locals.t('admin.branches'), activeNav: 'branches' });
});

router.get('/admin/menu', requireAuth, requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY id ASC');
    const [languages] = await db.query('SELECT code, name FROM languages WHERE is_active = 1 ORDER BY is_default DESC, code ASC');
    res.render('admin/menu', { pageTitle: res.locals.t('admin.menu'), activeNav: 'menu', branches, languages });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
