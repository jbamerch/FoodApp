const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const sse = require('../services/sseService');

const router = express.Router();

// DEFAULT-DENY: Every /api/admin/* route requires a valid JWT + active user
router.use(requireAuth);

router.get('/dashboard', requirePermission('dashboard.view'), async (req, res, next) => {
  try {
    const branchId = req.user.role_name === 'admin' && req.query.branch_id ? Number(req.query.branch_id) : req.user.branch_id;
    const whereBranch = branchId ? 'WHERE branch_id = ?' : '';
    const params = branchId ? [branchId] : [];

    const [[ordersRow]] = await db.query(`SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS revenue FROM orders ${whereBranch}`, params);
    const [[branchesRow]] = await db.query('SELECT COUNT(*) AS count FROM branches WHERE is_active = 1');
    const [[itemsRow]] = await db.query('SELECT COUNT(*) AS count FROM items WHERE is_active = 1');

    res.json({
      orders_count: ordersRow.count,
      revenue: Number(ordersRow.revenue),
      active_branches: branchesRow.count,
      active_items: itemsRow.count,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/branches', requirePermission('branches.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT * FROM branches ORDER BY id ASC');
    res.json({ branches });
  } catch (err) {
    next(err);
  }
});

router.get('/orders', requirePermission('orders.view'), async (req, res, next) => {
  try {
    const branchId = req.user.role_name === 'admin' && req.query.branch_id ? Number(req.query.branch_id) : req.user.branch_id;
    const sql = branchId
      ? 'SELECT * FROM orders WHERE branch_id = ? ORDER BY created_at DESC LIMIT 100'
      : 'SELECT * FROM orders ORDER BY created_at DESC LIMIT 100';
    const [orders] = await db.query(sql, branchId ? [branchId] : []);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// Live KDS / OSS stream scoped by branch
router.get('/events', requirePermission('orders.view'), (req, res) => {
  const branchId = req.user.role_name === 'admin' ? req.query.branch_id : req.user.branch_id;
  sse.subscribe(req, res, branchId);
});

module.exports = router;
