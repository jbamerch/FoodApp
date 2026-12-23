const jwt = require('jsonwebtoken');
const db = require('../config/db');
const { PERMISSIONS, getDisabledModulePermissions } = require('../config/permissions');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_replace_in_production';

function getSuperAdminEmail() {
  return String(process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
}

function isGodAdminEmail(email) {
  const superEmail = getSuperAdminEmail();
  return Boolean(superEmail && String(email || '').trim().toLowerCase() === superEmail);
}

function buildGodAdminUser() {
  return {
    id: 0,
    name: String(process.env.SUPER_ADMIN_NAME || 'System Owner').trim(),
    email: getSuperAdminEmail(),
    phone: null,
    phone_verified_at: null,
    cash_blocked: 0,
    no_show_count: 0,
    balance: 0,
    branch_id: null,
    preferred_language: 'en',
    is_active: 1,
    role_id: 0,
    role_name: 'admin',
    role_label: 'System Owner',
    is_god_admin: true,
    permissions: [...PERMISSIONS],
  };
}

function extractToken(req) {
  if (req.cookies && req.cookies.foodapp_token) return req.cookies.foodapp_token;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7);
  return null;
}

async function loadUserWithPermissions(subject) {
  if (subject === 'super_admin') {
    return getSuperAdminEmail() ? buildGodAdminUser() : null;
  }

  const [users] = await db.query(
    `SELECT u.id, u.name, u.email, u.phone, u.phone_verified_at, u.cash_blocked, u.no_show_count, u.balance,
            u.branch_id, u.preferred_language, u.is_active,
            r.id AS role_id, r.name AS role_name, r.label AS role_label
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? LIMIT 1`,
    [subject]
  );
  if (!users.length || !users[0].is_active) return null;

  const user = users[0];
  user.is_god_admin = isGodAdminEmail(user.email);
  if (user.is_god_admin) {
    user.role_name = 'admin';
    user.permissions = [...PERMISSIONS];
    return user;
  }

  const [perms] = await db.query(
    `SELECT p.name
     FROM role_permissions rp
     JOIN permissions p ON p.id = rp.permission_id
     WHERE rp.role_id = ?`,
    [user.role_id]
  );
  user.permissions = perms.map((p) => p.name);
  return user;
}

function userHasPermission(user, perm, site = null) {
  if (!user) return false;
  if (!user.is_god_admin && user.role_name === 'customer') return false;
  const disabledPerms = getDisabledModulePermissions(site);
  if (Array.isArray(perm)) {
    const enabledPerms = perm.filter((p) => !disabledPerms.has(p));
    if (!enabledPerms.length) return false;
    if (user.is_god_admin || user.role_name === 'admin') return true;
    const list = Array.isArray(user.permissions) ? user.permissions : [];
    return enabledPerms.some((p) => list.includes(p));
  }
  if (disabledPerms.has(perm)) return false;
  if (user.is_god_admin || user.role_name === 'admin') return true;
  const list = Array.isArray(user.permissions) ? user.permissions : [];
  return list.includes(perm);
}

async function optionalAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (token) {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = await loadUserWithPermissions(payload.sub);
    }
  } catch {
    req.user = null;
  }
  res.locals.can = (perm) => userHasPermission(req.user, perm, res.locals.site);
  res.locals.isGodAdmin = Boolean(req.user && req.user.is_god_admin);
  res.locals.godAdminConfigured = Boolean(getSuperAdminEmail());
  next();
}

async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return isApiRequest(req)
        ? res.status(401).json({ error: 'Authentication required' })
        : res.redirect('/login');
    }
    const payload = jwt.verify(token, JWT_SECRET);
    const user = await loadUserWithPermissions(payload.sub);
    if (!user) {
      return isApiRequest(req)
        ? res.status(401).json({ error: 'Invalid or inactive account' })
        : res.redirect('/login');
    }
    req.user = user;
    res.locals.can = (perm) => userHasPermission(req.user, perm, res.locals.site);
    res.locals.isGodAdmin = Boolean(req.user && req.user.is_god_admin);
    res.locals.godAdminConfigured = Boolean(getSuperAdminEmail());
    next();
  } catch {
    return isApiRequest(req)
      ? res.status(401).json({ error: 'Invalid or expired token' })
      : res.redirect('/login');
  }
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) {
      return isApiRequest(req)
        ? res.status(401).json({ error: 'Authentication required' })
        : res.redirect('/login');
    }
    if (userHasPermission(req.user, permission, res.locals.site)) {
      return next();
    }
    const label = Array.isArray(permission) ? permission.join(' or ') : permission;
    return isApiRequest(req)
      ? res.status(403).json({ error: `Missing permission: ${label}` })
      : res.status(403).render('pages/error', { status: 403, message: 'Access denied' });
  };
}

function isApiRequest(req) {
  return req.originalUrl.startsWith('/api/') || req.accepts(['html', 'json']) === 'json';
}

module.exports = {
  optionalAuth,
  requireAuth,
  requirePermission,
  userHasPermission,
  extractToken,
  getSuperAdminEmail,
  isGodAdminEmail,
};
