const jwt = require('jsonwebtoken');
const db = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_replace_in_production';

function extractToken(req) {
  if (req.cookies && req.cookies.foodapp_token) return req.cookies.foodapp_token;
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) return auth.slice(7);
  return null;
}

async function loadUserWithPermissions(userId) {
  const [users] = await db.query(
    `SELECT u.id, u.name, u.email, u.phone, u.phone_verified_at, u.cash_blocked, u.no_show_count, u.balance,
            u.branch_id, u.preferred_language, u.is_active,
            r.id AS role_id, r.name AS role_name, r.label AS role_label
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.id = ? LIMIT 1`,
    [userId]
  );
  if (!users.length || !users[0].is_active) return null;

  const user = users[0];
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

function userHasPermission(user, perm) {
  if (!user) return false;
  if (user.role_name === 'admin') return true;
  const list = Array.isArray(user.permissions) ? user.permissions : [];
  if (Array.isArray(perm)) {
    return perm.some((p) => list.includes(p));
  }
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
  res.locals.can = (perm) => userHasPermission(req.user, perm);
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
    res.locals.can = (perm) => userHasPermission(req.user, perm);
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
    if (userHasPermission(req.user, permission)) {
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

module.exports = { optionalAuth, requireAuth, requirePermission, userHasPermission, extractToken };
