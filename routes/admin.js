const express = require('express');
const fs = require('fs');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { verifyImageMagicBytes } = require('../config/security');
const { uploadImage } = require('../middleware/upload');
const { slugify } = require('../utils/slug');
const sse = require('../services/sseService');
const { invalidateBranchCache } = require('../services/branchContext');

const router = express.Router();

// DEFAULT-DENY: Every /api/admin/* route requires a valid JWT + active user
router.use(requireAuth);

// --- Dashboard ---
router.get('/dashboard', requirePermission('dashboard.view'), async (req, res, next) => {
  try {
    const branchId = req.user.role_name === 'admin' && req.query.branch_id ? Number(req.query.branch_id) : req.user.branch_id;
    const whereBranch = branchId ? 'WHERE branch_id = ?' : '';
    const params = branchId ? [branchId] : [];

    const [[ordersRow]] = await db.query(`SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS revenue FROM orders ${whereBranch}`, params);
    const [[branchesRow]] = await db.query('SELECT COUNT(*) AS count FROM branches WHERE is_active = 1');
    const [[itemsRow]] = await db.query('SELECT COUNT(*) AS count FROM items WHERE is_active = 1');
    const [[categoriesRow]] = await db.query('SELECT COUNT(*) AS count FROM item_categories WHERE is_active = 1');

    res.json({
      orders_count: ordersRow.count,
      revenue: Number(ordersRow.revenue),
      active_branches: branchesRow.count,
      active_items: itemsRow.count,
      active_categories: categoriesRow.count,
    });
  } catch (err) {
    next(err);
  }
});

// --- Image Upload (verified by file magic bytes) ---
router.post('/upload', requirePermission('menu.manage'), uploadImage.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No image file provided' });
  if (!verifyImageMagicBytes(req.file.path)) {
    fs.unlink(req.file.path, () => {});
    return res.status(400).json({ error: 'Invalid image file. Only genuine JPG, PNG, and WebP images are allowed.' });
  }
  res.json({ url: `/uploads/${req.file.filename}` });
});

// --- Branches (Multi-branch CRUD) ---
async function ensureSingleMainBranch(conn, preferredMainId = null) {
  if (preferredMainId) {
    const [[target]] = await conn.query('SELECT id, is_active FROM branches WHERE id = ?', [preferredMainId]);
    if (target && Number(target.is_active) === 1) {
      await conn.query('UPDATE branches SET is_main = CASE WHEN id = ? THEN 1 ELSE 0 END', [preferredMainId]);
    }
  }

  const [rows] = await conn.query('SELECT id, is_active, is_main FROM branches ORDER BY is_active DESC, id ASC');
  if (!rows.length) return;

  const active = rows.filter((r) => Number(r.is_active) === 1);
  if (active.length === 1) {
    await conn.query('UPDATE branches SET is_main = CASE WHEN id = ? THEN 1 ELSE 0 END', [active[0].id]);
  } else if (active.length > 1) {
    const activeMains = active.filter((r) => Number(r.is_main) === 1);
    const keepId = activeMains.length ? activeMains[0].id : active[0].id;
    const needsFix = activeMains.length !== 1 || rows.some((r) => Number(r.is_main) === 1 && r.id !== keepId);
    if (needsFix) {
      await conn.query('UPDATE branches SET is_main = CASE WHEN id = ? THEN 1 ELSE 0 END', [keepId]);
    }
  } else if (!rows.some((r) => Number(r.is_main) === 1)) {
    await conn.query('UPDATE branches SET is_main = CASE WHEN id = ? THEN 1 ELSE 0 END', [rows[0].id]);
  }
}

router.get('/branches', requirePermission('branches.manage'), async (_req, res, next) => {
  try {
    const [branches] = await db.query('SELECT * FROM branches ORDER BY is_main DESC, id ASC');
    res.json({ branches });
  } catch (err) {
    next(err);
  }
});

router.post('/branches', requirePermission('branches.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Branch name is required' });
    const slug = slugify(req.body.slug || name);
    const operatingHours = req.body.operating_hours ? String(req.body.operating_hours).trim() || null : null;
    const timezone = String(req.body.timezone || 'America/Toronto').trim() || 'America/Toronto';
    const wantMain = req.body.is_main === true || req.body.is_main === 1 || req.body.is_main === '1' || req.body.is_main === 'true';

    await conn.beginTransaction();
    const specialHoursJson = req.body.special_hours_json
      ? (typeof req.body.special_hours_json === 'string' ? req.body.special_hours_json : JSON.stringify(req.body.special_hours_json))
      : null;
    const [result] = await conn.query(
      `INSERT INTO branches (name, slug, email, phone, address, city, state, postal_code, timezone, operating_hours,
                             default_prep_minutes, max_orders_per_slot, weekly_hours_json, special_hours_json,
                             first_order_buffer_mins, allow_order_ahead, allow_preorder_when_closed, enforce_hours,
                             auto_pause_on_tablet_offline, tablet_offline_threshold_mins, alert_phone, alert_email,
                             is_main, pickup_enabled, delivery_enabled, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?)`,
      [
        name,
        slug,
        req.body.email || null,
        req.body.phone || null,
        req.body.address || null,
        req.body.city || null,
        req.body.state || null,
        req.body.postal_code || null,
        timezone,
        operatingHours,
        Math.max(5, Math.min(180, parseInt(req.body.default_prep_minutes || '20', 10) || 20)),
        Math.max(0, parseInt(req.body.max_orders_per_slot || '0', 10) || 0),
        req.body.weekly_hours_json ? (typeof req.body.weekly_hours_json === 'string' ? req.body.weekly_hours_json : JSON.stringify(req.body.weekly_hours_json)) : null,
        specialHoursJson,
        Math.max(0, Math.min(120, parseInt(req.body.first_order_buffer_mins ?? '15', 10) || 0)),
        req.body.allow_order_ahead === false || req.body.allow_order_ahead === '0' ? 0 : 1,
        req.body.allow_preorder_when_closed === false || req.body.allow_preorder_when_closed === '0' ? 0 : 1,
        req.body.enforce_hours ? 1 : 0,
        req.body.auto_pause_on_tablet_offline ? 1 : 0,
        Math.max(1, Math.min(60, parseInt(req.body.tablet_offline_threshold_mins || '3', 10) || 3)),
        req.body.alert_phone || null,
        req.body.alert_email || null,
        req.body.pickup_enabled === false || req.body.pickup_enabled === '0' ? 0 : 1,
        req.body.is_active === false || req.body.is_active === '0' ? 0 : 1,
      ]
    );
    await ensureSingleMainBranch(conn, wantMain ? result.insertId : null);
    await conn.commit();
    invalidateBranchCache();

    const [[branch]] = await db.query('SELECT * FROM branches WHERE id = ?', [result.insertId]);
    res.status(201).json({ branch });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Branch slug already exists' });
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/branches/:id', requirePermission('branches.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    await conn.beginTransaction();
    const [[existing]] = await conn.query('SELECT * FROM branches WHERE id = ?', [id]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Branch not found' });
    }

    const name = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    const slug = req.body.slug !== undefined ? slugify(req.body.slug || name) : existing.slug;
    const operatingHours = req.body.operating_hours !== undefined
      ? (String(req.body.operating_hours || '').trim() || null)
      : existing.operating_hours;
    const timezone = req.body.timezone !== undefined
      ? (String(req.body.timezone || '').trim() || 'America/Toronto')
      : existing.timezone;
    const isActive = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
    const wantMain = req.body.is_main === true || req.body.is_main === 1 || req.body.is_main === '1' || req.body.is_main === 'true';

    const weeklyHoursJson = req.body.weekly_hours_json !== undefined
      ? (req.body.weekly_hours_json ? (typeof req.body.weekly_hours_json === 'string' ? req.body.weekly_hours_json : JSON.stringify(req.body.weekly_hours_json)) : null)
      : existing.weekly_hours_json;
    const specialHoursJson = req.body.special_hours_json !== undefined
      ? (req.body.special_hours_json ? (typeof req.body.special_hours_json === 'string' ? req.body.special_hours_json : JSON.stringify(req.body.special_hours_json)) : null)
      : existing.special_hours_json;
    const firstOrderBuffer = req.body.first_order_buffer_mins !== undefined
      ? Math.max(0, Math.min(120, parseInt(req.body.first_order_buffer_mins, 10) || 0))
      : (existing.first_order_buffer_mins ?? 15);
    const allowOrderAhead = req.body.allow_order_ahead !== undefined
      ? (req.body.allow_order_ahead ? 1 : 0)
      : (existing.allow_order_ahead ?? 1);
    const allowPreorderWhenClosed = req.body.allow_preorder_when_closed !== undefined
      ? (req.body.allow_preorder_when_closed ? 1 : 0)
      : (existing.allow_preorder_when_closed ?? 1);

    await conn.query(
      `UPDATE branches
       SET name = ?, slug = ?, email = ?, phone = ?, address = ?, city = ?, state = ?, postal_code = ?,
           timezone = ?, operating_hours = ?, default_prep_minutes = ?, max_orders_per_slot = ?,
           weekly_hours_json = ?, special_hours_json = ?, first_order_buffer_mins = ?,
           allow_order_ahead = ?, allow_preorder_when_closed = ?, enforce_hours = ?, auto_pause_on_tablet_offline = ?,
           tablet_offline_threshold_mins = ?, alert_phone = ?, alert_email = ?,
           pickup_enabled = ?, is_active = ?
       WHERE id = ?`,
      [
        name,
        slug,
        req.body.email !== undefined ? req.body.email || null : existing.email,
        req.body.phone !== undefined ? req.body.phone || null : existing.phone,
        req.body.address !== undefined ? req.body.address || null : existing.address,
        req.body.city !== undefined ? req.body.city || null : existing.city,
        req.body.state !== undefined ? req.body.state || null : existing.state,
        req.body.postal_code !== undefined ? req.body.postal_code || null : existing.postal_code,
        timezone,
        operatingHours,
        req.body.default_prep_minutes !== undefined ? Math.max(5, Math.min(180, parseInt(req.body.default_prep_minutes, 10) || 20)) : existing.default_prep_minutes,
        req.body.max_orders_per_slot !== undefined ? Math.max(0, parseInt(req.body.max_orders_per_slot, 10) || 0) : existing.max_orders_per_slot,
        weeklyHoursJson,
        specialHoursJson,
        firstOrderBuffer,
        allowOrderAhead,
        allowPreorderWhenClosed,
        req.body.enforce_hours !== undefined ? (req.body.enforce_hours ? 1 : 0) : existing.enforce_hours,
        req.body.auto_pause_on_tablet_offline !== undefined ? (req.body.auto_pause_on_tablet_offline ? 1 : 0) : existing.auto_pause_on_tablet_offline,
        req.body.tablet_offline_threshold_mins !== undefined ? Math.max(1, Math.min(60, parseInt(req.body.tablet_offline_threshold_mins, 10) || 3)) : existing.tablet_offline_threshold_mins,
        req.body.alert_phone !== undefined ? (req.body.alert_phone || null) : existing.alert_phone,
        req.body.alert_email !== undefined ? (req.body.alert_email || null) : existing.alert_email,
        req.body.pickup_enabled !== undefined ? (req.body.pickup_enabled ? 1 : 0) : existing.pickup_enabled,
        isActive,
        id,
      ]
    );

    if (req.body.is_main !== undefined && !wantMain && Number(existing.is_main) === 1) {
      await conn.query('UPDATE branches SET is_main = 0 WHERE id = ?', [id]);
    }
    await ensureSingleMainBranch(conn, wantMain ? id : null);
    await conn.commit();
    invalidateBranchCache();

    const [[branch]] = await db.query('SELECT * FROM branches WHERE id = ?', [id]);
    res.json({ branch });
  } catch (err) {
    await conn.rollback().catch(() => {});
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Branch slug already exists' });
    next(err);
  } finally {
    conn.release();
  }
});

router.patch('/branches/:id/main', requirePermission('branches.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    await conn.beginTransaction();
    const [[existing]] = await conn.query('SELECT * FROM branches WHERE id = ?', [id]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Branch not found' });
    }
    if (!Number(existing.is_active)) {
      await conn.rollback();
      return res.status(400).json({ error: 'Only an active branch can be set as Main.' });
    }
    await ensureSingleMainBranch(conn, id);
    await conn.commit();
    invalidateBranchCache();

    const [[branch]] = await db.query('SELECT * FROM branches WHERE id = ?', [id]);
    res.json({ branch });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.delete('/branches/:id', requirePermission('branches.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    await conn.beginTransaction();
    const [[existing]] = await conn.query('SELECT id FROM branches WHERE id = ?', [id]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Branch not found' });
    }
    const [[countRow]] = await conn.query('SELECT COUNT(*) AS count FROM branches');
    if (Number(countRow.count) <= 1) {
      await conn.rollback();
      return res.status(400).json({ error: 'Cannot delete the last remaining branch.' });
    }
    const [[orderRow]] = await conn.query('SELECT COUNT(*) AS count FROM orders WHERE branch_id = ?', [id]);
    if (Number(orderRow.count) > 0) {
      await conn.rollback();
      return res.status(400).json({ error: 'Cannot delete a branch that has orders. Mark it Inactive instead.' });
    }
    await conn.query('DELETE FROM branches WHERE id = ?', [id]);
    await ensureSingleMainBranch(conn, null);
    await conn.commit();
    invalidateBranchCache();
    res.json({ ok: true });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// --- Languages ---
router.get('/languages', requirePermission('languages.manage'), async (_req, res, next) => {
  try {
    const [languages] = await db.query('SELECT * FROM languages ORDER BY is_default DESC, code ASC');
    res.json({ languages });
  } catch (err) {
    next(err);
  }
});

router.put('/languages/:id', requirePermission('languages.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[existing]] = await db.query('SELECT * FROM languages WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Language not found' });
    await db.query(
      'UPDATE languages SET name = ?, is_active = ? WHERE id = ?',
      [req.body.name || existing.name, req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active, id]
    );
    const [[language]] = await db.query('SELECT * FROM languages WHERE id = ?', [id]);
    res.json({ language });
  } catch (err) {
    next(err);
  }
});

// --- Categories (with multi-language translations) ---
router.get('/categories', requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [categories] = await db.query('SELECT * FROM item_categories ORDER BY sort_order ASC, id ASC');
    const [translations] = await db.query('SELECT * FROM item_category_translations');
    const [counts] = await db.query('SELECT category_id, COUNT(*) AS count FROM items GROUP BY category_id');
    const byCat = {};
    for (const tr of translations) {
      if (!byCat[tr.category_id]) byCat[tr.category_id] = {};
      byCat[tr.category_id][tr.language_code] = { name: tr.name, description: tr.description || '' };
    }
    const countMap = {};
    for (const row of counts) {
      countMap[row.category_id] = Number(row.count || 0);
    }
    res.json({
      categories: categories.map((c) => ({
        ...c,
        translations: byCat[c.id] || {},
        item_count: countMap[c.id] || 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/categories', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const translations = req.body.translations || {};
    const enName = String(translations.en?.name || req.body.name || '').trim();
    if (!enName) return res.status(400).json({ error: 'English category name is required' });

    const slug = slugify(req.body.slug || enName);
    await conn.beginTransaction();
    const scheduleMode = req.body.schedule_mode === 'special_pricing' ? 'special_pricing' : 'hide_outside';
    const scheduleDiscountType = ['percent', 'fixed'].includes(req.body.schedule_discount_type) ? req.body.schedule_discount_type : null;
    const scheduleDiscountValue = scheduleDiscountType ? Math.max(0, Number(req.body.schedule_discount_value || 0)) : 0;
    const scheduleLabel = req.body.schedule_label ? String(req.body.schedule_label).trim().slice(0, 60) : null;

    const [result] = await conn.query(
      'INSERT INTO item_categories (slug, image_url, sort_order, is_active, schedule_enabled, schedule_mode, schedule_days, schedule_start, schedule_end, schedule_discount_type, schedule_discount_value, schedule_label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        slug,
        req.body.image_url || null,
        Number(req.body.sort_order || 0),
        req.body.is_active === false ? 0 : 1,
        req.body.schedule_enabled ? 1 : 0,
        scheduleMode,
        req.body.schedule_days ? String(req.body.schedule_days).slice(0, 60) : null,
        req.body.schedule_start ? String(req.body.schedule_start).slice(0, 8) : null,
        req.body.schedule_end ? String(req.body.schedule_end).slice(0, 8) : null,
        scheduleDiscountType,
        scheduleDiscountValue,
        scheduleLabel,
      ]
    );
    const categoryId = result.insertId;

    const entries = Object.keys(translations).length ? translations : { en: { name: enName, description: req.body.description || '' } };
    for (const [code, val] of Object.entries(entries)) {
      if (!val?.name) continue;
      await conn.query(
        `INSERT INTO item_category_translations (category_id, language_code, name, description)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
        [categoryId, code.toLowerCase(), String(val.name).trim(), val.description || null]
      );
    }
    await conn.commit();
    res.status(201).json({ id: categoryId, slug });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Category slug already exists' });
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/categories/:id', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const [[existing]] = await conn.query('SELECT * FROM item_categories WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Category not found' });

    const scheduleMode = req.body.schedule_mode !== undefined
      ? (req.body.schedule_mode === 'special_pricing' ? 'special_pricing' : 'hide_outside')
      : (existing.schedule_mode || 'hide_outside');
    const scheduleDiscountType = req.body.schedule_discount_type !== undefined
      ? (['percent', 'fixed'].includes(req.body.schedule_discount_type) ? req.body.schedule_discount_type : null)
      : (existing.schedule_discount_type || null);
    const scheduleDiscountValue = req.body.schedule_discount_value !== undefined
      ? (scheduleDiscountType ? Math.max(0, Number(req.body.schedule_discount_value || 0)) : 0)
      : Number(existing.schedule_discount_value || 0);
    const scheduleLabel = req.body.schedule_label !== undefined
      ? (req.body.schedule_label ? String(req.body.schedule_label).trim().slice(0, 60) : null)
      : (existing.schedule_label || null);

    await conn.beginTransaction();
    await conn.query(
      'UPDATE item_categories SET slug = ?, image_url = ?, sort_order = ?, is_active = ?, schedule_enabled = ?, schedule_mode = ?, schedule_days = ?, schedule_start = ?, schedule_end = ?, schedule_discount_type = ?, schedule_discount_value = ?, schedule_label = ? WHERE id = ?',
      [
        req.body.slug ? slugify(req.body.slug) : existing.slug,
        req.body.image_url !== undefined ? req.body.image_url || null : existing.image_url,
        req.body.sort_order !== undefined ? Number(req.body.sort_order) : existing.sort_order,
        req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active,
        req.body.schedule_enabled !== undefined ? (req.body.schedule_enabled ? 1 : 0) : (existing.schedule_enabled || 0),
        scheduleMode,
        req.body.schedule_days !== undefined ? (req.body.schedule_days ? String(req.body.schedule_days).slice(0, 60) : null) : existing.schedule_days,
        req.body.schedule_start !== undefined ? (req.body.schedule_start ? String(req.body.schedule_start).slice(0, 8) : null) : existing.schedule_start,
        req.body.schedule_end !== undefined ? (req.body.schedule_end ? String(req.body.schedule_end).slice(0, 8) : null) : existing.schedule_end,
        scheduleDiscountType,
        scheduleDiscountValue,
        scheduleLabel,
        id,
      ]
    );
    if (req.body.translations && typeof req.body.translations === 'object') {
      for (const [code, val] of Object.entries(req.body.translations)) {
        if (!val?.name) continue;
        await conn.query(
          `INSERT INTO item_category_translations (category_id, language_code, name, description)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description)`,
          [id, code.toLowerCase(), String(val.name).trim(), val.description || null]
        );
      }
    }
    await conn.commit();
    res.json({ ok: true, id });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

router.patch('/categories/:id/status', requirePermission('menu.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[existing]] = await db.query('SELECT id, is_active FROM item_categories WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Category not found' });

    const nextActive = req.body.is_active !== undefined
      ? (req.body.is_active ? 1 : 0)
      : (Number(existing.is_active) ? 0 : 1);
    await db.query('UPDATE item_categories SET is_active = ? WHERE id = ?', [nextActive, id]);
    res.json({ ok: true, id, is_active: Boolean(nextActive) });
  } catch (err) {
    next(err);
  }
});

router.delete('/categories/:id', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const cascade = req.query.cascade === '1' || req.query.cascade === 'true' || req.body?.cascade === true;
    await conn.beginTransaction();

    const [[existing]] = await conn.query('SELECT id FROM item_categories WHERE id = ?', [id]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Category not found' });
    }

    const [[itemCountRow]] = await conn.query('SELECT COUNT(*) AS count FROM items WHERE category_id = ?', [id]);
    const itemCount = Number(itemCountRow.count || 0);
    if (itemCount > 0 && !cascade) {
      await conn.rollback();
      return res.status(409).json({
        error: 'Move or delete items in this category first, or confirm deleting them together.',
        item_count: itemCount,
      });
    }

    if (itemCount > 0 && cascade) {
      await conn.query('DELETE FROM items WHERE category_id = ?', [id]);
    }
    await conn.query('DELETE FROM item_categories WHERE id = ?', [id]);
    await conn.commit();
    res.json({ ok: true, deleted_items: itemCount });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// --- Attributes / Reusable Variation Groups (e.g., Size, Spice Level) ---
function normalizeVariationOptions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o) => ({
      name: String(o?.name || '').trim(),
      price: Number(o?.price || 0),
    }))
    .filter((o) => o.name && Number.isFinite(o.price) && o.price >= 0);
}

function parseSavedOptions(jsonStr) {
  if (!jsonStr) return [];
  try {
    const parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    return normalizeVariationOptions(parsed);
  } catch {
    return [];
  }
}

router.get('/attributes', requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [attributes] = await db.query('SELECT * FROM item_attributes ORDER BY id ASC');
    const [assignedRows] = await db.query(
      'SELECT attribute_id, item_id FROM item_variations GROUP BY attribute_id, item_id ORDER BY item_id ASC'
    );
    const assignedMap = new Map();
    for (const row of assignedRows) {
      if (!assignedMap.has(row.attribute_id)) assignedMap.set(row.attribute_id, []);
      assignedMap.get(row.attribute_id).push(Number(row.item_id));
    }

    res.json({
      attributes: attributes.map((a) => {
        const assignedItemIds = assignedMap.get(a.id) || [];
        return {
          ...a,
          display_style: a.display_style === 'dropdown' ? 'dropdown' : 'radio',
          options: parseSavedOptions(a.default_options_json),
          assigned_item_ids: assignedItemIds,
          assigned_count: assignedItemIds.length,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/attributes', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Variation name is required' });
    const displayStyle = req.body.display_style === 'dropdown' ? 'dropdown' : 'radio';
    const options = req.body.options !== undefined ? normalizeVariationOptions(req.body.options) : [];
    const reuseExisting = Boolean(req.body.reuse_existing);

    await conn.beginTransaction();
    const [[existing]] = await conn.query('SELECT * FROM item_attributes WHERE LOWER(name) = LOWER(?) LIMIT 1', [name]);
    if (existing) {
      await conn.rollback();
      if (reuseExisting) {
        return res.json({
          attribute: {
            ...existing,
            display_style: existing.display_style === 'dropdown' ? 'dropdown' : 'radio',
            options: parseSavedOptions(existing.default_options_json),
            assigned_item_ids: [],
            assigned_count: 0,
          },
        });
      }
      return res.status(409).json({ error: 'A variation with this name already exists' });
    }

    const defaultOptionsJson = options.length ? JSON.stringify(options) : null;
    const [result] = await conn.query(
      'INSERT INTO item_attributes (name, display_style, default_options_json, is_active) VALUES (?, ?, ?, 1)',
      [name, displayStyle, defaultOptionsJson]
    );
    const attrId = result.insertId;

    let assignedItemIds = [];
    if (Array.isArray(req.body.item_ids) && req.body.item_ids.length && options.length) {
      const requestedIds = [...new Set(req.body.item_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (requestedIds.length) {
        const [validRows] = await conn.query('SELECT id FROM items WHERE id IN (?)', [requestedIds]);
        assignedItemIds = validRows.map((r) => Number(r.id));
        for (const itemId of assignedItemIds) {
          for (const opt of options) {
            await conn.query(
              'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
              [itemId, attrId, opt.name, opt.price, displayStyle]
            );
          }
        }
      }
    }

    await conn.commit();
    res.status(201).json({
      attribute: {
        id: attrId,
        name,
        display_style: displayStyle,
        default_options_json: defaultOptionsJson,
        options,
        assigned_item_ids: assignedItemIds,
        assigned_count: assignedItemIds.length,
        is_active: 1,
      },
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/attributes/:id', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Variation name is required' });

    await conn.beginTransaction();
    const [[existing]] = await conn.query('SELECT * FROM item_attributes WHERE id = ?', [id]);
    if (!existing) {
      await conn.rollback();
      return res.status(404).json({ error: 'Variation not found' });
    }

    const displayStyle = req.body.display_style !== undefined
      ? (req.body.display_style === 'dropdown' ? 'dropdown' : 'radio')
      : (existing.display_style === 'dropdown' ? 'dropdown' : 'radio');
    const options = req.body.options !== undefined
      ? normalizeVariationOptions(req.body.options)
      : parseSavedOptions(existing.default_options_json);
    const defaultOptionsJson = options.length ? JSON.stringify(options) : null;

    await conn.query(
      'UPDATE item_attributes SET name = ?, display_style = ?, default_options_json = ? WHERE id = ?',
      [name, displayStyle, defaultOptionsJson, id]
    );

    let updatedItemsCount = 0;
    const applyToAssigned = req.body.apply_to_assigned !== false;
    if (applyToAssigned && options.length) {
      const [assignedRows] = await conn.query(
        'SELECT DISTINCT item_id FROM item_variations WHERE attribute_id = ?',
        [id]
      );
      const assignedIds = assignedRows.map((r) => Number(r.item_id));
      for (const itemId of assignedIds) {
        await conn.query('DELETE FROM item_variations WHERE item_id = ? AND attribute_id = ?', [itemId, id]);
        for (const opt of options) {
          await conn.query(
            'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
            [itemId, id, opt.name, opt.price, displayStyle]
          );
        }
      }
      updatedItemsCount = assignedIds.length;
    }

    await conn.commit();
    res.json({
      ok: true,
      updated_items_count: updatedItemsCount,
      attribute: {
        ...existing,
        name,
        display_style: displayStyle,
        default_options_json: defaultOptionsJson,
        options,
      },
    });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/attributes/:id/items', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const rawIds = Array.isArray(req.body.item_ids) ? req.body.item_ids : [];
    const requestedIds = [...new Set(rawIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];

    await conn.beginTransaction();
    const [[attr]] = await conn.query('SELECT * FROM item_attributes WHERE id = ?', [id]);
    if (!attr) {
      await conn.rollback();
      return res.status(404).json({ error: 'Variation not found' });
    }

    const options = parseSavedOptions(attr.default_options_json);
    if (!options.length && requestedIds.length) {
      await conn.rollback();
      return res.status(400).json({ error: 'Add at least one option to this variation before assigning it to menu items.' });
    }

    let validItemIds = [];
    if (requestedIds.length) {
      const [validRows] = await conn.query('SELECT id FROM items WHERE id IN (?)', [requestedIds]);
      validItemIds = validRows.map((r) => Number(r.id));
    }

    // Remove from items that were unchecked
    if (validItemIds.length) {
      await conn.query('DELETE FROM item_variations WHERE attribute_id = ? AND item_id NOT IN (?)', [id, validItemIds]);
    } else {
      await conn.query('DELETE FROM item_variations WHERE attribute_id = ?', [id]);
    }

    // Sync selected items with the variation template's options & display style
    const displayStyle = attr.display_style === 'dropdown' ? 'dropdown' : 'radio';
    for (const itemId of validItemIds) {
      await conn.query('DELETE FROM item_variations WHERE item_id = ? AND attribute_id = ?', [itemId, id]);
      for (const opt of options) {
        await conn.query(
          'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [itemId, id, opt.name, opt.price, displayStyle]
        );
      }
    }

    await conn.commit();
    res.json({ ok: true, attribute_id: id, assigned_count: validItemIds.length });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

router.delete('/attributes/:id', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const force = req.query.force === '1' || req.query.force === 'true' || req.body?.force === true;
    await conn.beginTransaction();

    const [[usedRow]] = await conn.query(
      'SELECT COUNT(DISTINCT item_id) AS count FROM item_variations WHERE attribute_id = ?',
      [id]
    );
    const assignedCount = Number(usedRow.count || 0);
    if (assignedCount > 0 && !force) {
      await conn.rollback();
      return res.status(409).json({
        error: 'This variation is currently assigned to menu items. Confirm deletion to remove it from all assigned items.',
        assigned_count: assignedCount,
      });
    }
    if (assignedCount > 0 && force) {
      await conn.query('DELETE FROM item_variations WHERE attribute_id = ?', [id]);
    }
    await conn.query('DELETE FROM item_attributes WHERE id = ?', [id]);
    await conn.commit();
    res.json({ ok: true, removed_from_items: assignedCount });
  } catch (err) {
    await conn.rollback().catch(() => {});
    next(err);
  } finally {
    conn.release();
  }
});

// --- Menu Items (translations, variations, extras, branch overrides) ---
router.get('/items', requirePermission('menu.manage'), async (_req, res, next) => {
  try {
    const [items] = await db.query('SELECT * FROM items ORDER BY sort_order ASC, id ASC');
    const [translations] = await db.query('SELECT * FROM item_translations');
    const [variations] = await db.query(
      `SELECT v.*, a.name AS attribute_name
       FROM item_variations v
       JOIN item_attributes a ON a.id = v.attribute_id
       ORDER BY v.id ASC`
    );
    const [extras] = await db.query('SELECT * FROM item_extras ORDER BY id ASC');
    const [branchOverrides] = await db.query('SELECT * FROM branch_items');

    const mapBy = (rows, key) =>
      rows.reduce((acc, row) => {
        (acc[row[key]] = acc[row[key]] || []).push(row);
        return acc;
      }, {});

    const trByItem = {};
    for (const tr of translations) {
      if (!trByItem[tr.item_id]) trByItem[tr.item_id] = {};
      trByItem[tr.item_id][tr.language_code] = {
        name: tr.name,
        description: tr.description || '',
        caution: tr.caution || '',
      };
    }
    const varByItem = mapBy(variations, 'item_id');
    const extByItem = mapBy(extras, 'item_id');
    const brByItem = mapBy(branchOverrides, 'item_id');

    res.json({
      items: items.map((item) => ({
        ...item,
        price: Number(item.price),
        special_price: item.special_price !== null && item.special_price !== undefined ? Number(item.special_price) : null,
        translations: trByItem[item.id] || {},
        variations: (varByItem[item.id] || []).map((v) => ({ ...v, price: Number(v.price) })),
        extras: (extByItem[item.id] || []).map((e) => ({ ...e, price: Number(e.price) })),
        branch_overrides: brByItem[item.id] || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/items', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const translations = req.body.translations || {};
    const enName = String(translations.en?.name || req.body.name || '').trim();
    const categoryId = Number(req.body.category_id);
    if (!enName || !categoryId) {
      return res.status(400).json({ error: 'Category and English item name are required' });
    }

    const slug = slugify(req.body.slug || enName);
    await conn.beginTransaction();
    const allergenTags = Array.isArray(req.body.allergen_tags)
      ? req.body.allergen_tags.filter(Boolean).join(',').slice(0, 255)
      : (req.body.allergen_tags ? String(req.body.allergen_tags).slice(0, 255) : null);
    const rawSpecial = req.body.special_price;
    const specialPrice = rawSpecial !== undefined && rawSpecial !== null && String(rawSpecial).trim() !== '' && Number(rawSpecial) > 0
      ? Number(Number(rawSpecial).toFixed(2))
      : null;
    const [result] = await conn.query(
      `INSERT INTO items (category_id, slug, price, special_price, dietary_type, allergen_tags, image_url, is_featured, is_active, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        categoryId,
        slug,
        Number(req.body.price || 0),
        specialPrice,
        ['veg', 'non_veg', 'vegan', 'other'].includes(req.body.dietary_type) ? req.body.dietary_type : 'other',
        allergenTags,
        req.body.image_url || null,
        req.body.is_featured ? 1 : 0,
        req.body.is_active === false ? 0 : 1,
        Number(req.body.sort_order || 0),
      ]
    );
    const itemId = result.insertId;

    const entries = Object.keys(translations).length ? translations : { en: { name: enName, description: req.body.description || '' } };
    for (const [code, val] of Object.entries(entries)) {
      if (!val?.name) continue;
      await conn.query(
        `INSERT INTO item_translations (item_id, language_code, name, description, caution)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), caution = VALUES(caution)`,
        [itemId, code.toLowerCase(), String(val.name).trim(), val.description || null, val.caution || null]
      );
    }

    if (Array.isArray(req.body.variations)) {
      for (const v of req.body.variations) {
        if (!v?.name || !v?.attribute_id) continue;
        const displayStyle = v.display_style === 'dropdown' ? 'dropdown' : 'radio';
        await conn.query(
          'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [itemId, Number(v.attribute_id), String(v.name).trim(), Number(v.price || 0), displayStyle]
        );
      }
    }

    if (Array.isArray(req.body.extras)) {
      for (const e of req.body.extras) {
        if (!e?.name) continue;
        await conn.query(
          'INSERT INTO item_extras (item_id, name, price, is_active) VALUES (?, ?, ?, 1)',
          [itemId, String(e.name).trim(), Number(e.price || 0)]
        );
      }
    }

    await conn.commit();
    res.status(201).json({ id: itemId, slug });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Item slug already exists' });
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/items/:id', requirePermission('menu.manage'), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    const id = Number(req.params.id);
    const [[existing]] = await conn.query('SELECT * FROM items WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Item not found' });

    await conn.beginTransaction();
    const allergenTags = req.body.allergen_tags !== undefined
      ? (Array.isArray(req.body.allergen_tags)
          ? req.body.allergen_tags.filter(Boolean).join(',').slice(0, 255) || null
          : (req.body.allergen_tags ? String(req.body.allergen_tags).slice(0, 255) : null))
      : existing.allergen_tags;
    const specialPrice = req.body.special_price !== undefined
      ? (req.body.special_price !== null && String(req.body.special_price).trim() !== '' && Number(req.body.special_price) > 0
          ? Number(Number(req.body.special_price).toFixed(2))
          : null)
      : existing.special_price;
    await conn.query(
      `UPDATE items
       SET category_id = ?, slug = ?, price = ?, special_price = ?, dietary_type = ?, allergen_tags = ?, image_url = ?, is_featured = ?, is_active = ?, sort_order = ?
       WHERE id = ?`,
      [
        req.body.category_id ? Number(req.body.category_id) : existing.category_id,
        req.body.slug ? slugify(req.body.slug) : existing.slug,
        req.body.price !== undefined ? Number(req.body.price) : existing.price,
        specialPrice,
        ['veg', 'non_veg', 'vegan', 'other'].includes(req.body.dietary_type) ? req.body.dietary_type : existing.dietary_type,
        allergenTags,
        req.body.image_url !== undefined ? req.body.image_url || null : existing.image_url,
        req.body.is_featured !== undefined ? (req.body.is_featured ? 1 : 0) : existing.is_featured,
        req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active,
        req.body.sort_order !== undefined ? Number(req.body.sort_order) : existing.sort_order,
        id,
      ]
    );

    if (req.body.translations && typeof req.body.translations === 'object') {
      for (const [code, val] of Object.entries(req.body.translations)) {
        if (!val?.name) continue;
        await conn.query(
          `INSERT INTO item_translations (item_id, language_code, name, description, caution)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), caution = VALUES(caution)`,
          [id, code.toLowerCase(), String(val.name).trim(), val.description || null, val.caution || null]
        );
      }
    }

    if (Array.isArray(req.body.variations)) {
      await conn.query('DELETE FROM item_variations WHERE item_id = ?', [id]);
      for (const v of req.body.variations) {
        if (!v?.name || !v?.attribute_id) continue;
        const displayStyle = v.display_style === 'dropdown' ? 'dropdown' : 'radio';
        await conn.query(
          'INSERT INTO item_variations (item_id, attribute_id, name, price, display_style, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [id, Number(v.attribute_id), String(v.name).trim(), Number(v.price || 0), displayStyle]
        );
      }
    }

    if (Array.isArray(req.body.extras)) {
      await conn.query('DELETE FROM item_extras WHERE item_id = ?', [id]);
      for (const e of req.body.extras) {
        if (!e?.name) continue;
        await conn.query(
          'INSERT INTO item_extras (item_id, name, price, is_active) VALUES (?, ?, ?, 1)',
          [id, String(e.name).trim(), Number(e.price || 0)]
        );
      }
    }

    if (Array.isArray(req.body.branch_overrides)) {
      for (const bo of req.body.branch_overrides) {
        if (!bo?.branch_id) continue;
        const priceOverride = bo.price_override === '' || bo.price_override === null || bo.price_override === undefined
          ? null
          : Number(bo.price_override);
        await conn.query(
          `INSERT INTO branch_items (branch_id, item_id, price_override, is_available)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE price_override = VALUES(price_override), is_available = VALUES(is_available)`,
          [Number(bo.branch_id), id, priceOverride, bo.is_available === false ? 0 : 1]
        );
      }
    }

    await conn.commit();
    res.json({ ok: true, id });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

router.delete('/items/:id', requirePermission('menu.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM items WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// --- Orders (read endpoint; full workflow in Phase 4) ---
router.get('/orders', requirePermission('orders.view'), async (req, res, next) => {
  try {
    const branchId = req.user.role_name === 'admin' && req.query.branch_id ? Number(req.query.branch_id) : req.user.branch_id;
    const orderClause = `ORDER BY CASE WHEN status IN ('pending','accepted','preparing','ready') THEN 0 ELSE 1 END ASC,
                         CASE WHEN status IN ('pending','accepted','preparing','ready') THEN created_at END ASC,
                         created_at DESC LIMIT 100`;
    const sql = branchId
      ? `SELECT * FROM orders WHERE branch_id = ? ${orderClause}`
      : `SELECT * FROM orders ${orderClause}`;
    const [orders] = await db.query(sql, branchId ? [branchId] : []);
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

// --- Live KDS / OSS stream scoped by branch ---
router.get('/events', requirePermission('orders.view'), (req, res) => {
  const branchId = req.user.role_name === 'admin' ? req.query.branch_id : req.user.branch_id;
  sse.subscribe(req, res, branchId);
});

module.exports = router;
