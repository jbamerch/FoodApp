const express = require('express');
const db = require('../config/db');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { queueOrderPrintJobs, sendTestPrint, dispatchPrintNodeJob } = require('../services/printerService');

const router = express.Router();

// =================== STAR CLOUDPRNT PROTOCOL (Public, MAC-matched) ===================
// Printer polls POST /api/cloudprnt -> fetches GET /api/cloudprnt -> acks DELETE /api/cloudprnt

router.post('/cloudprnt', async (req, res) => {
  try {
    const mac = String(req.body?.printerMAC || req.query.mac || '').trim().toUpperCase();
    if (!mac) return res.json({ jobReady: false });

    const [[printer]] = await db.query(
      "SELECT * FROM printers WHERE UPPER(mac_address) = ? AND provider = 'cloudprnt' AND is_active = 1 LIMIT 1",
      [mac]
    );
    if (!printer) return res.json({ jobReady: false });

    await db.query('UPDATE printers SET last_poll_at = NOW() WHERE id = ?', [printer.id]);

    const [[job]] = await db.query(
      "SELECT * FROM print_jobs WHERE printer_id = ? AND status = 'pending' ORDER BY id ASC LIMIT 1",
      [printer.id]
    );
    if (!job) return res.json({ jobReady: false });

    res.json({
      jobReady: true,
      mediaTypes: ['text/plain'],
      jobToken: job.job_token,
    });
  } catch {
    res.json({ jobReady: false });
  }
});

router.get('/cloudprnt', async (req, res) => {
  try {
    const token = String(req.query.token || '').trim();
    if (!token) return res.status(400).send('');
    const [[job]] = await db.query('SELECT * FROM print_jobs WHERE job_token = ? LIMIT 1', [token]);
    if (!job) return res.status(404).send('');

    await db.query("UPDATE print_jobs SET status = 'printing', attempts = attempts + 1 WHERE id = ?", [job.id]);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(job.content_text);
  } catch {
    res.status(500).send('');
  }
});

router.delete('/cloudprnt', async (req, res) => {
  try {
    const token = String(req.query.token || '').trim();
    const code = String(req.query.code || '200');
    if (token) {
      if (code.startsWith('2')) {
        await db.query("UPDATE print_jobs SET status = 'printed', printed_at = NOW(), error_message = NULL WHERE job_token = ?", [token]);
      } else {
        await db.query("UPDATE print_jobs SET status = 'failed', error_message = ? WHERE job_token = ?", [`Printer code ${code}`, token]);
      }
    }
    res.status(200).end();
  } catch {
    res.status(500).end();
  }
});

// =================== ADMIN PRINTERS & PRINT JOBS ===================

router.get('/admin/printers', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [printers] = await db.query(
      `SELECT p.*, b.name AS branch_name
       FROM printers p JOIN branches b ON b.id = p.branch_id
       ORDER BY p.branch_id ASC, p.id ASC`
    );
    res.json({ printers, printnode_configured: Boolean(process.env.PRINTNODE_API_KEY) });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/printers', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const branchId = Number(req.body.branch_id);
    if (!name || !branchId) return res.status(400).json({ error: 'Printer name and branch are required' });

    const provider = ['cloudprnt', 'printnode', 'browser'].includes(req.body.provider) ? req.body.provider : 'cloudprnt';
    const autoPrintOn = ['created', 'accepted', 'manual'].includes(req.body.auto_print_on) ? req.body.auto_print_on : 'created';
    const mac = req.body.mac_address ? String(req.body.mac_address).trim().toUpperCase() : null;

    const [r] = await db.query(
      `INSERT INTO printers (branch_id, name, provider, mac_address, printnode_printer_id, auto_print_on, paper_width, copies, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        branchId,
        name,
        provider,
        mac,
        req.body.printnode_printer_id ? String(req.body.printnode_printer_id).trim() : null,
        autoPrintOn,
        Math.max(32, Math.min(64, Number(req.body.paper_width || 48))),
        Math.max(1, Math.min(3, Number(req.body.copies || 1))),
        req.body.is_active === false ? 0 : 1,
      ]
    );
    const [[printer]] = await db.query('SELECT * FROM printers WHERE id = ?', [r.insertId]);
    res.status(201).json({ printer });
  } catch (err) {
    next(err);
  }
});

router.put('/admin/printers/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const [[existing]] = await db.query('SELECT * FROM printers WHERE id = ? LIMIT 1', [id]);
    if (!existing) return res.status(404).json({ error: 'Printer not found' });

    const provider = ['cloudprnt', 'printnode', 'browser'].includes(req.body.provider) ? req.body.provider : existing.provider;
    const autoPrintOn = ['created', 'accepted', 'manual'].includes(req.body.auto_print_on) ? req.body.auto_print_on : existing.auto_print_on;
    await db.query(
      `UPDATE printers
       SET branch_id = ?, name = ?, provider = ?, mac_address = ?, printnode_printer_id = ?,
           auto_print_on = ?, paper_width = ?, copies = ?, is_active = ?
       WHERE id = ?`,
      [
        req.body.branch_id ? Number(req.body.branch_id) : existing.branch_id,
        req.body.name ? String(req.body.name).trim() : existing.name,
        provider,
        req.body.mac_address !== undefined ? (String(req.body.mac_address || '').trim().toUpperCase() || null) : existing.mac_address,
        req.body.printnode_printer_id !== undefined ? (String(req.body.printnode_printer_id || '').trim() || null) : existing.printnode_printer_id,
        autoPrintOn,
        req.body.paper_width !== undefined ? Math.max(32, Math.min(64, Number(req.body.paper_width))) : existing.paper_width,
        req.body.copies !== undefined ? Math.max(1, Math.min(3, Number(req.body.copies))) : existing.copies,
        req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active,
        id,
      ]
    );
    const [[printer]] = await db.query('SELECT * FROM printers WHERE id = ?', [id]);
    res.json({ printer });
  } catch (err) {
    next(err);
  }
});

router.delete('/admin/printers/:id', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    await db.query('DELETE FROM printers WHERE id = ?', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/printers/:id/test', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const result = await sendTestPrint(Number(req.params.id));
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/admin/print-jobs', requireAuth, requirePermission('settings.manage'), async (_req, res, next) => {
  try {
    const [jobs] = await db.query(
      `SELECT j.id, j.printer_id, j.order_id, j.status, j.error_message, j.attempts, j.created_at, j.printed_at,
              p.name AS printer_name, p.provider, o.order_number, o.token
       FROM print_jobs j
       JOIN printers p ON p.id = j.printer_id
       LEFT JOIN orders o ON o.id = j.order_id
       ORDER BY j.id DESC LIMIT 40`
    );
    res.json({ jobs });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/print-jobs/:id/retry', requireAuth, requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const [[job]] = await db.query(
      'SELECT j.*, p.provider, p.printnode_printer_id FROM print_jobs j JOIN printers p ON p.id = j.printer_id WHERE j.id = ? LIMIT 1',
      [Number(req.params.id)]
    );
    if (!job) return res.status(404).json({ error: 'Print job not found' });
    if (job.provider === 'printnode') {
      const r = await dispatchPrintNodeJob(job.id, job, job.content_text);
      return res.status(r.ok ? 200 : 400).json(r);
    }
    await db.query("UPDATE print_jobs SET status = 'pending', error_message = NULL WHERE id = ?", [job.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/admin/orders/:id/print', requireAuth, requirePermission('orders.manage'), async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    const jobs = await queueOrderPrintJobs(orderId, 'manual');
    res.json({ ok: true, queued_jobs: jobs.length, browser_ticket_url: `/admin/orders/${orderId}/kitchen-ticket?autoprint=1` });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
