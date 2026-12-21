/**
 * Unified notification service (Email / SMS / Push).
 * Logs every notification in `notification_logs` and sends via Twilio REST when env keys exist.
 */
const db = require('../config/db');

async function sendSms(to, body) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  let status = 'logged';

  if (sid && token && from && to) {
    try {
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const params = new URLSearchParams({ To: to, From: from, Body: body });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params,
      });
      status = res.ok ? 'sent' : 'failed';
    } catch {
      status = 'failed';
    }
  } else {
    console.log('[SMS LOG]', to, body);
  }

  await db.query(
    'INSERT INTO notification_logs (channel, recipient, body, status) VALUES (?, ?, ?, ?)',
    ['sms', String(to || 'unknown'), String(body), status]
  ).catch(() => {});
  return status;
}

async function sendEmail(to, subject, body) {
  // SMTP transport can be plugged in here via SMTP_HOST/USER/PASS when configured.
  await db.query(
    'INSERT INTO notification_logs (channel, recipient, subject, body, status) VALUES (?, ?, ?, ?, ?)',
    ['email', String(to || 'unknown'), String(subject || ''), String(body), 'logged']
  ).catch(() => {});
  return 'logged';
}

module.exports = { sendSms, sendEmail };
