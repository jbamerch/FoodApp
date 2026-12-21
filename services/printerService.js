/**
 * Thermal Kitchen Ticket Formatter & Auto-Print Service.
 * Supports:
 * - Star CloudPRNT (direct printer polling via /api/cloudprnt, zero PC required)
 * - PrintNode (universal USB/LAN thermal printer middleware via PRINTNODE_API_KEY)
 * - Browser thermal print (/admin/orders/:id/kitchen-ticket)
 */
const crypto = require('crypto');
const db = require('../config/db');

function padLine(left, right, width) {
  const l = String(left || '');
  const r = String(right || '');
  const gap = Math.max(1, width - l.length - r.length);
  return `${l}${' '.repeat(gap)}${r}`;
}

function centerText(text, width) {
  const s = String(text || '');
  if (s.length >= width) return s.slice(0, width);
  const left = Math.floor((width - s.length) / 2);
  return `${' '.repeat(left)}${s}`;
}

function safeParseArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const p = JSON.parse(val);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

function formatKitchenTicket(order, items = [], paperWidth = 48) {
  const w = Math.max(32, Math.min(64, Number(paperWidth) || 48));
  const eq = '='.repeat(w);
  const dash = '-'.repeat(w);
  const lines = [];

  lines.push(eq);
  lines.push(centerText(order.branch_name || 'KITCHEN TICKET', w));
  lines.push(centerText(`TOKEN #${order.token || '--'}`, w));
  lines.push(eq);
  lines.push(padLine(`Order: ${order.order_number}`, String(order.order_type || 'pickup').toUpperCase(), w));
  lines.push(`Time: ${new Date(order.created_at || Date.now()).toLocaleString()}`);
  if (order.scheduled_pickup_at) {
    lines.push(`SCHEDULED: ${new Date(order.scheduled_pickup_at).toLocaleString()}`);
  } else if (order.estimated_ready_at) {
    lines.push(`READY BY: ${new Date(order.estimated_ready_at).toLocaleTimeString()}`);
  }
  lines.push(dash);

  const custParts = [order.customer_name || 'Guest', order.customer_phone || ''].filter(Boolean);
  lines.push(`Customer: ${custParts.join(' | ')}`);
  const payBadge = order.payment_status === 'paid'
    ? `PAID (${String(order.payment_method || '').toUpperCase()})`
    : `COLLECT $${Number(order.total || 0).toFixed(2)} (${String(order.payment_method || 'CASH').toUpperCase()})`;
  lines.push(centerText(`*** ${payBadge} ***`, w));
  lines.push(dash);

  for (const item of items) {
    const qty = Number(item.quantity || 1);
    const total = Number(item.line_total || 0).toFixed(2);
    lines.push(padLine(`${qty}x ${item.item_name}`, `$${total}`, w));

    for (const v of safeParseArray(item.variations_json)) {
      const extra = Number(v.price || 0) > 0 ? ` (+$${Number(v.price).toFixed(2)})` : '';
      lines.push(`   - ${v.name}${extra}`);
    }
    for (const ex of safeParseArray(item.extras_json)) {
      const extra = Number(ex.price || 0) > 0 ? ` (+$${Number(ex.price).toFixed(2)})` : '';
      lines.push(`   + ${ex.name}${extra}`);
    }
    if (item.instructions) {
      lines.push(`   NOTE: ${item.instructions}`);
    }
  }

  lines.push(dash);
  if (order.notes) {
    lines.push(`ORDER NOTE: ${order.notes}`);
    lines.push(dash);
  }

  lines.push(padLine('Subtotal', `$${Number(order.subtotal || 0).toFixed(2)}`, w));
  if (Number(order.discount_total || 0) > 0) {
    lines.push(padLine('Discount', `-$${Number(order.discount_total).toFixed(2)}`, w));
  }
  if (Number(order.loyalty_discount || 0) > 0) {
    lines.push(padLine('Loyalty Reward', `-$${Number(order.loyalty_discount).toFixed(2)}`, w));
  }
  lines.push(padLine('Tax', `$${Number(order.tax_total || 0).toFixed(2)}`, w));
  if (Number(order.tip_amount || 0) > 0) {
    lines.push(padLine('Tip', `$${Number(order.tip_amount).toFixed(2)}`, w));
  }
  lines.push(padLine('TOTAL', `$${Number(order.total || 0).toFixed(2)}`, w));
  lines.push(eq);
  lines.push('');
  lines.push('');

  return lines.join('\n');
}

async function dispatchPrintNodeJob(jobId, printer, contentText) {
  const apiKey = process.env.PRINTNODE_API_KEY;
  if (!apiKey || !printer.printnode_printer_id) {
    await db.query(
      "UPDATE print_jobs SET status = 'failed', error_message = ?, attempts = attempts + 1 WHERE id = ?",
      ['PRINTNODE_API_KEY or PrintNode Printer ID not configured', jobId]
    );
    return { ok: false, error: 'PrintNode not configured' };
  }

  try {
    const auth = Buffer.from(`${apiKey}:`).toString('base64');
    const res = await fetch('https://api.printnode.com/printjobs', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        printerId: Number(printer.printnode_printer_id),
        title: `FoodApp Ticket #${jobId}`,
        contentType: 'raw_base64',
        content: Buffer.from(contentText, 'utf8').toString('base64'),
        source: 'FoodApp',
      }),
    });
    if (res.ok) {
      await db.query(
        "UPDATE print_jobs SET status = 'printed', printed_at = NOW(), error_message = NULL, attempts = attempts + 1 WHERE id = ?",
        [jobId]
      );
      return { ok: true };
    }
    const errText = (await res.text()).slice(0, 200);
    await db.query(
      "UPDATE print_jobs SET status = 'failed', error_message = ?, attempts = attempts + 1 WHERE id = ?",
      [`PrintNode HTTP ${res.status}: ${errText}`, jobId]
    );
    return { ok: false, error: errText };
  } catch (err) {
    await db.query(
      "UPDATE print_jobs SET status = 'failed', error_message = ?, attempts = attempts + 1 WHERE id = ?",
      [String(err.message || err).slice(0, 200), jobId]
    );
    return { ok: false, error: String(err.message || err) };
  }
}

async function queueOrderPrintJobs(orderId, triggerEvent = 'created') {
  try {
    const [[order]] = await db.query(
      `SELECT o.*, b.name AS branch_name FROM orders o JOIN branches b ON b.id = o.branch_id WHERE o.id = ? LIMIT 1`,
      [Number(orderId)]
    );
    if (!order) return [];
    const [items] = await db.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);

    const params = [order.branch_id];
    let sql = 'SELECT * FROM printers WHERE branch_id = ? AND is_active = 1';
    if (triggerEvent !== 'manual') {
      sql += ' AND auto_print_on = ?';
      params.push(triggerEvent);
    }
    const [printers] = await db.query(sql, params);
    const createdJobs = [];

    for (const printer of printers) {
      const copies = Math.max(1, Math.min(3, Number(printer.copies || 1)));
      const content = formatKitchenTicket(order, items, printer.paper_width || 48);
      for (let c = 0; c < copies; c++) {
        const token = crypto.randomBytes(16).toString('hex');
        const [r] = await db.query(
          `INSERT INTO print_jobs (printer_id, order_id, branch_id, job_token, status, content_text)
           VALUES (?, ?, ?, ?, 'pending', ?)`,
          [printer.id, order.id, order.branch_id, token, content]
        );
        const jobId = r.insertId;
        if (printer.provider === 'printnode') {
          await dispatchPrintNodeJob(jobId, printer, content);
        }
        createdJobs.push(jobId);
      }
    }
    return createdJobs;
  } catch (err) {
    console.error('[PrinterService] queueOrderPrintJobs error:', err.message);
    return [];
  }
}

async function sendTestPrint(printerId) {
  const [[printer]] = await db.query(
    'SELECT p.*, b.name AS branch_name FROM printers p JOIN branches b ON b.id = p.branch_id WHERE p.id = ? LIMIT 1',
    [Number(printerId)]
  );
  if (!printer) return { ok: false, error: 'Printer not found' };

  const w = Math.max(32, Math.min(64, Number(printer.paper_width) || 48));
  const content = [
    '='.repeat(w),
    centerText('FOODAPP TEST PRINT', w),
    centerText(printer.branch_name || '', w),
    '='.repeat(w),
    `Printer: ${printer.name}`,
    `Provider: ${printer.provider}`,
    `Time: ${new Date().toLocaleString()}`,
    '-'.repeat(w),
    centerText('Auto-printing is configured OK!', w),
    '='.repeat(w),
    '',
    '',
  ].join('\n');

  const token = crypto.randomBytes(16).toString('hex');
  const [r] = await db.query(
    `INSERT INTO print_jobs (printer_id, order_id, branch_id, job_token, status, content_text)
     VALUES (?, NULL, ?, ?, 'pending', ?)`,
    [printer.id, printer.branch_id, token, content]
  );
  if (printer.provider === 'printnode') {
    const res = await dispatchPrintNodeJob(r.insertId, printer, content);
    return { ...res, job_id: r.insertId };
  }
  return { ok: true, job_id: r.insertId, job_token: token, provider: printer.provider };
}

module.exports = {
  formatKitchenTicket,
  queueOrderPrintJobs,
  sendTestPrint,
  dispatchPrintNodeJob,
};
