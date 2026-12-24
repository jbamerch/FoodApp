/**
 * Reliability & Automation Worker (Phase 1 & Phase 4):
 * - Every 30s: auto-unpause expired branch pauses, missed-order SMS & Twilio Voice escalation,
 *              and kitchen tablet offline heartbeat watchdog with optional auto-pause.
 * - Daily 4:00 AM: reset Quick-86 sold_out_today flags on items.
 * - Hourly: email nightly Z-Report when z_report_enabled = '1' and current hour matches z_report_hour.
 */
const cron = require('node-cron');
const db = require('../config/db');
const sse = require('./sseService');
const { getSiteSettings } = require('./settingsService');
const { invalidateBranchCache } = require('./branchContext');
const { sendSms, makeVoiceCall, sendEmail } = require('./notificationService');
const { evaluateOpenStatus } = require('./storeAvailability');

let checkRunning = false;

async function runEscalationAndHeartbeatCheck() {
  if (checkRunning) return;
  checkRunning = true;
  try {
    const site = await getSiteSettings();
    const smsSecs = parseInt(site.escalation_sms_seconds || '60', 10);
    const voiceSecs = parseInt(site.escalation_voice_seconds || '120', 10);

    // 1. Auto-unpause branches whose pause_until timer expired
    const [expired] = await db.query(
      'SELECT id, name FROM branches WHERE ordering_paused = 1 AND pause_until IS NOT NULL AND pause_until <= NOW()'
    );
    if (expired.length) {
      for (const b of expired) {
        await db.query(
          'UPDATE branches SET ordering_paused = 0, pause_until = NULL, pause_reason = NULL WHERE id = ?',
          [b.id]
        );
        sse.broadcast('branch.updated', { id: b.id, ordering_paused: false, pause_reason: null });
      }
      invalidateBranchCache();
    }

    // 2. Missed-order SMS escalation
    if (smsSecs > 0) {
      const [pendingSms] = await db.query(
        `SELECT o.id, o.order_number, o.token, o.total, o.customer_name, b.name AS branch_name, b.alert_phone
         FROM orders o
         JOIN branches b ON b.id = o.branch_id
         WHERE o.status = 'pending'
           AND o.sms_escalated_at IS NULL
           AND TIMESTAMPDIFF(SECOND, o.created_at, NOW()) >= ?
         LIMIT 20`,
        [smsSecs]
      );
      for (const o of pendingSms) {
        const phone = o.alert_phone || site.owner_alert_phone;
        if (phone) {
          await sendSms(
            phone,
            `URGENT: Unaccepted order ${o.order_number} (#${o.token}) for $${Number(o.total).toFixed(2)} at ${o.branch_name}! Check tablet now.`
          );
        }
        await db.query('UPDATE orders SET sms_escalated_at = NOW() WHERE id = ?', [o.id]);
      }
    }

    // 3. Missed-order Twilio Voice escalation
    if (voiceSecs > 0) {
      const [pendingVoice] = await db.query(
        `SELECT o.id, o.order_number, o.token, o.total, b.name AS branch_name, b.alert_phone, b.phone AS branch_phone
         FROM orders o
         JOIN branches b ON b.id = o.branch_id
         WHERE o.status = 'pending'
           AND o.voice_escalated_at IS NULL
           AND TIMESTAMPDIFF(SECOND, o.created_at, NOW()) >= ?
         LIMIT 10`,
        [voiceSecs]
      );
      const baseUrl = process.env.APP_URL || '';
      for (const o of pendingVoice) {
        const phone = o.alert_phone || site.owner_alert_phone || o.branch_phone;
        if (phone) {
          const twimlUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/api/twilio/voice-order/${o.id}` : '';
          await makeVoiceCall(phone, {
            twimlUrl,
            message: `Attention! You have an unaccepted pickup order at ${o.branch_name}. Token number ${o.token} for $${Number(o.total).toFixed(2)}. Please check your kitchen tablet immediately.`,
          });
        }
        await db.query('UPDATE orders SET voice_escalated_at = NOW() WHERE id = ?', [o.id]);
      }
    }

    // 4. Kitchen Tablet Heartbeat Offline Watchdog
    const [branches] = await db.query(
      'SELECT * FROM branches WHERE is_active = 1 AND pickup_enabled = 1 AND last_tablet_heartbeat_at IS NOT NULL'
    );
    const now = new Date();
    for (const b of branches) {
      const { isOpenNow } = evaluateOpenStatus(b, now);
      if (!isOpenNow) continue;

      const thresholdMins = Math.max(1, Number(b.tablet_offline_threshold_mins || 3));
      const ageMs = now.getTime() - new Date(b.last_tablet_heartbeat_at).getTime();
      if (ageMs <= thresholdMins * 60 * 1000) continue;

      const lastAlerted = b.tablet_offline_alerted_at ? new Date(b.tablet_offline_alerted_at) : null;
      const shouldAlert = !lastAlerted || (now.getTime() - lastAlerted.getTime()) > 30 * 60 * 1000;
      if (!shouldAlert) continue;

      const autoPause = Boolean(Number(b.auto_pause_on_tablet_offline));
      if (autoPause && !Number(b.ordering_paused)) {
        await db.query(
          "UPDATE branches SET ordering_paused = 1, pause_reason = 'Kitchen tablet offline', tablet_offline_alerted_at = NOW() WHERE id = ?",
          [b.id]
        );
        invalidateBranchCache();
        sse.broadcast('branch.updated', { id: b.id, ordering_paused: true, pause_reason: 'Kitchen tablet offline' });
      } else {
        await db.query('UPDATE branches SET tablet_offline_alerted_at = NOW() WHERE id = ?', [b.id]);
      }

      const msg = `ALERT: Kitchen tablet at ${b.name} has been offline for over ${thresholdMins} minutes.${autoPause ? ' Online ordering has been AUTO-PAUSED.' : ''}`;
      const alertPhone = b.alert_phone || site.owner_alert_phone;
      const alertEmail = b.alert_email || site.owner_alert_email;
      if (alertPhone) await sendSms(alertPhone, msg);
      if (alertEmail) await sendEmail(alertEmail, `Tablet Offline Alert: ${b.name}`, msg);

      // Notify any customers whose orders are currently waiting (pending) at this offline branch
      const [waitingOrders] = await db.query(
        `SELECT id, order_number, token, customer_phone, customer_email
         FROM orders
         WHERE branch_id = ? AND status = 'pending' AND created_at >= DATE_SUB(NOW(), INTERVAL 2 HOUR)`,
        [b.id]
      );
      const callPhone = b.phone || site.footer_phone || '';
      for (const wo of waitingOrders) {
        sse.broadcast('order.updated', {
          id: wo.id,
          order_number: wo.order_number,
          branch_id: b.id,
          status: 'pending',
          kitchen_comm_error: true,
        });
        const custMsg = `Important from ${b.name}: We are experiencing a temporary kitchen communication issue for your order ${wo.order_number} (#${wo.token}). Please call us${callPhone ? ` at ${callPhone}` : ''} to confirm your order.`;
        if (wo.customer_phone) await sendSms(wo.customer_phone, custMsg);
        if (wo.customer_email) await sendEmail(wo.customer_email, `Please Call to Confirm Order ${wo.order_number}`, custMsg);
      }
    }
  } catch (err) {
    // Gracefully skip if migrations haven't completed yet
    if (!/Unknown column|doesn't exist/i.test(String(err.message || ''))) {
      console.error('[ReliabilityWorker] check error:', err.message);
    }
  } finally {
    checkRunning = false;
  }
}

async function sendDailyUnavailableReminder() {
  try {
    const [unavailCats] = await db.query(
      `SELECT c.id, COALESCE(ct.name, c.slug) AS name, c.unavailable_since
       FROM item_categories c
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
       WHERE c.is_active = 1 AND c.unavailable_today = 1
       ORDER BY name ASC`
    );
    const [unavailItems] = await db.query(
      `SELECT i.id, COALESCE(it.name, i.slug) AS name, COALESCE(ct.name, c.slug) AS category_name, i.sold_out_since
       FROM items i
       JOIN item_categories c ON c.id = i.category_id AND c.is_active = 1
       LEFT JOIN item_translations it ON it.item_id = i.id AND it.language_code = 'en'
       LEFT JOIN item_category_translations ct ON ct.category_id = c.id AND ct.language_code = 'en'
       WHERE i.is_active = 1 AND i.sold_out_today = 1
       ORDER BY category_name ASC, name ASC`
    );

    if (!unavailCats.length && !unavailItems.length) return;

    const site = await getSiteSettings();
    const recipients = new Set();
    if (site.owner_alert_email) recipients.add(site.owner_alert_email);
    const [branches] = await db.query('SELECT alert_email FROM branches WHERE is_active = 1 AND alert_email IS NOT NULL AND alert_email != ""');
    for (const b of branches) recipients.add(b.alert_email);
    if (!recipients.size && site.footer_email) recipients.add(site.footer_email);
    if (!recipients.size) return;

    const lines = [
      `Daily Menu Availability Reminder — ${site.brand_name || 'Your Restaurant'}`,
      '',
      'The following categories/items are still marked UNAVAILABLE on your menu. Please mark them back available in Order Receiver (86 / Unavailable) once back in stock:',
      '',
    ];
    if (unavailCats.length) {
      lines.push('UNAVAILABLE CATEGORIES:');
      unavailCats.forEach((c) => lines.push(`  • ${c.name}`));
      lines.push('');
    }
    if (unavailItems.length) {
      lines.push('UNAVAILABLE ITEMS:');
      unavailItems.forEach((i) => lines.push(`  • ${i.name} (${i.category_name})`));
      lines.push('');
    }
    lines.push('You will receive this daily reminder until all items/categories are marked available again.');

    const subject = `Reminder: ${unavailCats.length + unavailItems.length} Menu Item(s)/Category Still Marked Unavailable`;
    const body = lines.join('\n');
    for (const email of recipients) {
      await sendEmail(email, subject, body);
    }
  } catch (err) {
    if (!/Unknown column|doesn't exist/i.test(String(err.message || ''))) {
      console.error('[ReliabilityWorker] sendDailyUnavailableReminder error:', err.message);
    }
  }
}

async function generateZReport(dateStr = null, branchId = null) {
  const day = dateStr || new Date().toISOString().slice(0, 10);
  const params = [day];
  let where = "WHERE DATE(o.created_at) = ? AND o.status NOT IN ('canceled', 'rejected')";
  if (branchId) {
    where += ' AND o.branch_id = ?';
    params.push(Number(branchId));
  }

  const [[summary]] = await db.query(
    `SELECT COUNT(*) AS orders_count,
            COALESCE(SUM(subtotal), 0) AS subtotal,
            COALESCE(SUM(discount_total), 0) AS coupon_discounts,
            COALESCE(SUM(loyalty_discount), 0) AS loyalty_discounts,
            COALESCE(SUM(tax_total), 0) AS tax_total,
            COALESCE(SUM(tip_amount), 0) AS tip_total,
            COALESCE(SUM(total), 0) AS grand_total
     FROM orders o ${where}`,
    params
  );

  const [byPayment] = await db.query(
    `SELECT o.payment_method, COUNT(*) AS orders_count, COALESCE(SUM(o.total), 0) AS total, COALESCE(SUM(o.tip_amount), 0) AS tips
     FROM orders o ${where}
     GROUP BY o.payment_method ORDER BY total DESC`,
    params
  );

  const [[canceled]] = await db.query(
    `SELECT COUNT(*) AS canceled_count FROM orders o WHERE DATE(o.created_at) = ? AND o.status IN ('canceled', 'rejected') ${branchId ? 'AND o.branch_id = ?' : ''}`,
    branchId ? [day, Number(branchId)] : [day]
  );

  return {
    date: day,
    branch_id: branchId,
    summary: {
      orders_count: Number(summary.orders_count || 0),
      canceled_count: Number(canceled.canceled_count || 0),
      subtotal: Number(summary.subtotal || 0),
      coupon_discounts: Number(summary.coupon_discounts || 0),
      loyalty_discounts: Number(summary.loyalty_discounts || 0),
      tax_total: Number(summary.tax_total || 0),
      tip_total: Number(summary.tip_total || 0),
      grand_total: Number(summary.grand_total || 0),
    },
    by_payment: byPayment.map((p) => ({
      payment_method: p.payment_method,
      orders_count: Number(p.orders_count || 0),
      total: Number(p.total || 0),
      tips: Number(p.tips || 0),
    })),
  };
}

function formatZReportText(report, label = 'All Branches') {
  const s = report.summary;
  const lines = [
    `END-OF-DAY Z-REPORT — ${label}`,
    `Date: ${report.date}`,
    '----------------------------------------',
    `Completed/Active Orders: ${s.orders_count}`,
    `Canceled/Rejected:       ${s.canceled_count}`,
    `Gross Subtotal:          $${s.subtotal.toFixed(2)}`,
    `Coupon Discounts:       -$${s.coupon_discounts.toFixed(2)}`,
    `Loyalty Discounts:      -$${s.loyalty_discounts.toFixed(2)}`,
    `Tax Collected:           $${s.tax_total.toFixed(2)}`,
    `Tips Collected:          $${s.tip_total.toFixed(2)}`,
    `GRAND TOTAL:             $${s.grand_total.toFixed(2)}`,
    '----------------------------------------',
    'BY PAYMENT METHOD:',
    ...report.by_payment.map((p) => `  ${String(p.payment_method).toUpperCase()}: ${p.orders_count} orders — $${p.total.toFixed(2)} (tips $${p.tips.toFixed(2)})`),
  ];
  return lines.join('\n');
}

async function sendNightlyZReports(dateStr = null) {
  const site = await getSiteSettings();
  const report = await generateZReport(dateStr, null);
  const text = formatZReportText(report, site.brand_name || 'FoodApp');
  const recipients = new Set();
  if (site.owner_alert_email) recipients.add(site.owner_alert_email);
  const [branches] = await db.query('SELECT alert_email FROM branches WHERE is_active = 1 AND alert_email IS NOT NULL AND alert_email != ""');
  for (const b of branches) recipients.add(b.alert_email);
  if (!recipients.size && site.footer_email) recipients.add(site.footer_email);

  for (const email of recipients) {
    await sendEmail(email, `Z-Report (${report.date}) — ${site.brand_name || 'FoodApp'}`, text);
  }
  return { report, recipients: [...recipients], text };
}

async function runSmartAutoBusyCheck() {
  try {
    const site = await getSiteSettings();
    if (site.auto_busy_enabled !== '1') return;

    const t1 = Math.max(1, parseInt(site.auto_busy_threshold_1 || '5', 10));
    const e1 = Math.max(0, parseInt(site.auto_busy_extra_1 || '10', 10));
    const t2 = Math.max(t1 + 1, parseInt(site.auto_busy_threshold_2 || '10', 10));
    const e2 = Math.max(e1, parseInt(site.auto_busy_extra_2 || '20', 10));

    const [branches] = await db.query('SELECT id, busy_extra_minutes FROM branches WHERE is_active = 1');
    const [counts] = await db.query(
      `SELECT branch_id, COUNT(*) AS cnt
       FROM orders
       WHERE status IN ('pending', 'accepted', 'preparing')
       GROUP BY branch_id`
    );
    const countMap = new Map(counts.map((r) => [Number(r.branch_id), Number(r.cnt || 0)]));

    let changed = false;
    for (const b of branches) {
      const activeCnt = countMap.get(Number(b.id)) || 0;
      const targetExtra = activeCnt >= t2 ? e2 : activeCnt >= t1 ? e1 : 0;
      if (Number(b.busy_extra_minutes || 0) !== targetExtra) {
        await db.query('UPDATE branches SET busy_extra_minutes = ? WHERE id = ?', [targetExtra, b.id]);
        sse.broadcast('branch.updated', { id: b.id, busy_extra_minutes: targetExtra, auto_busy: true });
        changed = true;
      }
    }
    if (changed) invalidateBranchCache();
  } catch (err) {
    if (!/Unknown column|doesn't exist/i.test(String(err.message || ''))) {
      console.error('[ReliabilityWorker] Auto-busy error:', err.message);
    }
  }
}

async function runPostPickupReviewNudges() {
  try {
    const site = await getSiteSettings();
    if (site.review_nudge_enabled !== '1') return;
    const reviewUrl = String(site.google_review_url || '').trim();
    if (!reviewUrl) return;
    const delayMins = Math.max(5, parseInt(site.review_nudge_delay_mins || '60', 10));
    const brand = site.brand_name || 'Our Restaurant';

    const [orders] = await db.query(
      `SELECT id, order_number, customer_name, customer_email
       FROM orders
       WHERE status = 'completed'
         AND review_nudge_sent_at IS NULL
         AND customer_email IS NOT NULL AND customer_email != ''
         AND COALESCE(completed_at, updated_at) <= DATE_SUB(NOW(), INTERVAL ? MINUTE)
         AND COALESCE(completed_at, updated_at) >= DATE_SUB(NOW(), INTERVAL 24 HOUR)
       LIMIT 20`,
      [delayMins]
    );

    for (const o of orders) {
      const firstName = String(o.customer_name || 'Friend').split(/\s+/)[0];
      const msg = [
        `Hi ${firstName},`,
        '',
        `Thank you for ordering from ${brand}! We hope you loved your meal.`,
        '',
        `If you have 30 seconds, a quick Google review helps our local kitchen tremendously:`,
        reviewUrl,
        '',
        `We appreciate your support and look forward to serving you again soon!`,
        `— ${brand}`,
      ].join('\n');
      await sendEmail(o.customer_email, `How was your meal from ${brand}? ⭐`, msg);
      await db.query('UPDATE orders SET review_nudge_sent_at = NOW() WHERE id = ?', [o.id]);
    }
  } catch (err) {
    if (!/Unknown column|doesn't exist/i.test(String(err.message || ''))) {
      console.error('[ReliabilityWorker] Review nudge error:', err.message);
    }
  }
}

function startReliabilityWorker() {
  // Every 30 seconds: escalations, auto-unpause, heartbeat watchdog
  setInterval(runEscalationAndHeartbeatCheck, 30 * 1000);
  // Every 60 seconds: Smart Auto-Busy Mode ETA adjustment
  setInterval(runSmartAutoBusyCheck, 60 * 1000);
  // Every 5 minutes: Post-Pickup Google Review Nudges
  setInterval(runPostPickupReviewNudges, 5 * 60 * 1000);
  // Hourly check for Daily Unavailable Reminder Email + Nightly Z-Report
  cron.schedule('0 * * * *', async () => {
    try {
      const site = await getSiteSettings();
      const nowHour = new Date().getHours();
      const reminderHour = parseInt(site.unavailable_daily_reminder_hour || '9', 10);
      if (nowHour === reminderHour) {
        await sendDailyUnavailableReminder();
      }
      if (site.z_report_enabled === '1') {
        const targetHour = parseInt(site.z_report_hour || '23', 10);
        if (nowHour === targetHour) {
          await sendNightlyZReports();
        }
      }
    } catch (err) {
      console.error('[ReliabilityWorker] Hourly cron error:', err.message);
    }
  });
  console.log('[ReliabilityWorker] Escalation, heartbeat, auto-busy, review nudge, unavailable reminder & Z-report schedulers started.');
}

module.exports = {
  startReliabilityWorker,
  runEscalationAndHeartbeatCheck,
  runSmartAutoBusyCheck,
  runPostPickupReviewNudges,
  sendDailyUnavailableReminder,
  generateZReport,
  formatZReportText,
  sendNightlyZReports,
};
