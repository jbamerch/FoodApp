const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');

const router = express.Router();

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

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/admin');
  res.render('auth/login', { pageTitle: res.locals.t('auth.login_title') });
});

router.get('/admin', requireAuth, requirePermission('dashboard.view'), async (req, res, next) => {
  try {
    const [branches] = await db.query('SELECT id, name, slug, pickup_enabled, is_active FROM branches ORDER BY id ASC');
    res.render('admin/dashboard', { pageTitle: res.locals.t('admin.dashboard'), branches });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
