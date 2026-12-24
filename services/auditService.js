const db = require('../config/db');

/**
 * Non-blocking Staff Activity / Audit Logger.
 * Never throws so operational endpoints never fail if audit table is missing during migration.
 */
async function logAudit(req, { action, target_type = null, target_id = null, summary = '', details = null }) {
  try {
    const actor = req?.user || {};
    const ip = String(req?.ip || req?.headers?.['x-forwarded-for'] || '').slice(0, 64);
    await db.query(
      `INSERT INTO audit_logs
        (actor_user_id, actor_name, actor_email, action, target_type, target_id, summary, details_json, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        actor.id && Number(actor.id) > 0 ? Number(actor.id) : null,
        String(actor.name || 'System').slice(0, 120),
        String(actor.email || '').slice(0, 160) || null,
        String(action || 'unknown').slice(0, 80),
        target_type ? String(target_type).slice(0, 60) : null,
        target_id !== null && target_id !== undefined ? String(target_id).slice(0, 80) : null,
        String(summary || action).slice(0, 255),
        details ? JSON.stringify(details) : null,
        ip || null,
      ]
    );
  } catch {
    // non-fatal
  }
}

module.exports = { logAudit };
