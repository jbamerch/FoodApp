/**
 * Unified notification service (Email / SMS / Twilio Programmable Voice).
 * Logs every notification in `notification_logs` and sends via Twilio REST when env keys exist.
 */
const db = require('../config/db');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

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

async function makeVoiceCall(to, { message = '', twimlUrl = '' } = {}) {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  let status = 'logged';

  if (sid && token && from && to) {
    try {
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const params = new URLSearchParams({ To: to, From: from });
      if (twimlUrl) {
        params.append('Url', twimlUrl);
      } else {
        const twiml = `<Response><Say voice="alice" loop="2">${escapeXml(message)}</Say></Response>`;
        params.append('Twiml', twiml);
      }
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params,
      });
      status = res.ok ? 'sent' : 'failed';
    } catch {
      status = 'failed';
    }
  } else {
    console.log('[VOICE CALL LOG]', to, message || twimlUrl);
  }

  await db.query(
    'INSERT INTO notification_logs (channel, recipient, subject, body, status) VALUES (?, ?, ?, ?, ?)',
    ['voice', String(to || 'unknown'), 'Automated Voice Alert', String(message || twimlUrl), status]
  ).catch(() => {});
  return status;
}

async function sendEmail(to, subject, body) {
  let status = 'logged';
  if (process.env.EMAIL_WEBHOOK_URL && to) {
    try {
      const res = await fetch(process.env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, subject, body }),
      });
      status = res.ok ? 'sent' : 'failed';
    } catch {
      status = 'failed';
    }
  } else {
    console.log('[EMAIL LOG]', to, subject);
  }

  await db.query(
    'INSERT INTO notification_logs (channel, recipient, subject, body, status) VALUES (?, ?, ?, ?, ?)',
    ['email', String(to || 'unknown'), String(subject || ''), String(body), status]
  ).catch(() => {});
  return status;
}

module.exports = { sendSms, makeVoiceCall, sendEmail, escapeXml };
