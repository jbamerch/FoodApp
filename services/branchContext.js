const db = require('../config/db');

let cache = { rows: null, expiresAt: 0 };
const CACHE_TTL_MS = 15 * 1000;

async function getActiveBranches() {
  const now = Date.now();
  if (cache.rows && now < cache.expiresAt) {
    return cache.rows;
  }
  try {
    const [rows] = await db.query(
      `SELECT id, name, slug, email, phone, address, city, state, postal_code, timezone, operating_hours, is_main
       FROM branches
       WHERE is_active = 1 AND pickup_enabled = 1
       ORDER BY is_main DESC, id ASC`
    );
    cache = { rows: rows || [], expiresAt: now + CACHE_TTL_MS };
    return cache.rows;
  } catch {
    return [];
  }
}

function invalidateBranchCache() {
  cache = { rows: null, expiresAt: 0 };
}

function formatBranchAddress(b) {
  if (!b) return '';
  const stateZip = [b.state, b.postal_code].filter(Boolean).join(' ');
  return [b.address, b.city, stateZip].filter(Boolean).join(', ');
}

async function branchContextMiddleware(req, res, next) {
  try {
    const branches = await getActiveBranches();
    const findById = (raw) => {
      if (raw === undefined || raw === null || raw === '') return null;
      const num = Number(raw);
      if (!Number.isInteger(num) || num <= 0) return null;
      return branches.find((b) => Number(b.id) === num) || null;
    };

    const favoriteBranch = findById(req.cookies?.foodapp_fav_branch);
    const queryBranch = findById(req.query?.branch_id);

    let activeBranch = null;
    if (queryBranch) {
      activeBranch = queryBranch;
      // Session cookie (no maxAge) — overrides default only for the current browser session
      res.cookie('foodapp_branch', String(queryBranch.id), {
        httpOnly: false,
        sameSite: 'lax',
        path: '/',
      });
    } else {
      activeBranch =
        findById(req.cookies?.foodapp_branch) ||
        favoriteBranch ||
        branches.find((b) => Number(b.is_main) === 1) ||
        branches[0] ||
        null;
    }

    req.activeBranch = activeBranch;
    res.locals.activeBranches = branches;
    res.locals.activeBranch = activeBranch;
    res.locals.favoriteBranchId = favoriteBranch ? Number(favoriteBranch.id) : null;
    res.locals.formatBranchAddress = formatBranchAddress;
    next();
  } catch (err) {
    req.activeBranch = null;
    res.locals.activeBranches = [];
    res.locals.activeBranch = null;
    res.locals.favoriteBranchId = null;
    res.locals.formatBranchAddress = formatBranchAddress;
    next(err);
  }
}

module.exports = {
  getActiveBranches,
  invalidateBranchCache,
  formatBranchAddress,
  branchContextMiddleware,
};
