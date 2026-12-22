/**
 * Unified notification service (Universal SMTP Email / SMS / Twilio Programmable Voice).
 * Supports Hostinger, Gmail, Brevo, Amazon SES, or any SMTP server via .env OR /admin/settings.
 * Logs every notification in `notification_logs`.
 */
const db = require('../config/db');
const { getSiteSettings } = require('./settingsService');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildHtmlEmail({ brandName, subject, body, accentColor = '#EA580C' }) {
  const safeBody = escapeHtml(body).replace(/\n/g, '<br/>');
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#FAF7F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181B;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #EAE4DA;border-radius:16px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid #EAE4DA;background:#1C1917;color:#FFFFFF;">
      <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">${escapeHtml(brandName || 'Our Kitchen')}</div>
      <div style="font-size:12px;color:#FDBA74;margin-top:2px;">${escapeHtml(subject || '')}</div>
    </div>
    <div style="padding:24px;font-size:14.5px;line-height:1.65;color:#27272A;">
      ${safeBody}
    </div>
    <div style="padding:14px 24px;border-top:1px solid #EAE4DA;background:#FAF7F2;font-size:11.5px;color:#78716C;text-align:center;">
      Sent by ${escapeHtml(brandName || 'Our Kitchen')} · Powered by <span style="color:${escapeHtml(accentColor)};font-weight:600;">Pickup Ordering</span>
    </div>
  </div>
</body>
</html>`;
}

async function resolveSmtpConfig() {
  const site = await getSiteSettings();
  const envHost = String(process.env.SMTP_HOST || '').trim();
  const envUser = String(process.env.SMTP_USER || '').trim();
  const envPass = String(process.env.SMTP_PASS || '').trim();

  if (envHost && envUser && envPass) {
    const port = Number(process.env.SMTP_PORT || 465);
    const secure = process.env.SMTP_SECURE !== undefined
      ? (process.env.SMTP_SECURE === '1' || process.env.SMTP_SECURE === 'true')
      : port === 465;
    const fromEmail = process.env.SMTP_FROM || envUser;
    const fromName = site.smtp_from_name || site.brand_name || 'Our Kitchen';
    return {
      enabled: true,
      host: envHost,
      port,
      secure,
      user: envUser,
      pass: envPass,
      from: fromEmail.includes('<') ? fromEmail : `"${fromName.replace(/"/g, '')}" <${fromEmail}>`,
      brandName: site.brand_name || 'Our Kitchen',
      accentColor: site.sf_color_primary || '#EA580C',
    };
  }

  if (site.smtp_enabled === '1' && site.smtp_host && site.smtp_user && site.smtp_pass) {
    const port = Number(site.smtp_port || 465);
    const secure = site.smtp_secure !== '0';
    const fromEmail = site.smtp_from_email || site.smtp_user;
    const fromName = site.smtp_from_name || site.brand_name || 'Our Kitchen';
    return {
      enabled: true,
      host: site.smtp_host,
      port,
      secure,
      user: site.smtp_user,
      pass: site.smtp_pass,
      from: `"${fromName.replace(/"/g, '')}" <${fromEmail}>`,
      brandName: site.brand_name || 'Our Kitchen',
      accentColor: site.sf_color_primary || '#EA580C',
    };
  }

  return { enabled: false, brandName: site.brand_name || 'Our Kitchen', accentColor: site.sf_color_primary || '#EA580C' };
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

async function sendEmailInternal(to, subject, body, { html = null } = {}) {
  let status = 'logged';
  let errorMsg = null;

  const smtp = await resolveSmtpConfig();
  if (smtp.enabled && to) {
    try {
      const nodemailer = require('nodemailer');
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
      });
      await transporter.sendMail({
        from: smtp.from,
        to: String(to).trim(),
        subject: String(subject || ''),
        text: String(body || ''),
        html: html || buildHtmlEmail({ brandName: smtp.brandName, subject, body, accentColor: smtp.accentColor }),
      });
      status = 'sent';
    } catch (err) {
      status = 'failed';
      errorMsg = err.message;
      console.error('[SMTP Email Error]', err.message);
    }
  } else if (process.env.EMAIL_WEBHOOK_URL && to) {
    try {
      const res = await fetch(process.env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, subject, body }),
      });
      status = res.ok ? 'sent' : 'failed';
      if (!res.ok) errorMsg = `Webhook HTTP ${res.status}`;
    } catch (err) {
      status = 'failed';
      errorMsg = err.message;
    }
  } else {
    console.log('[EMAIL LOG]', to, subject);
  }

  const logBody = errorMsg ? `${body}\n[Error: ${errorMsg}]` : String(body);
  await db.query(
    'INSERT INTO notification_logs (channel, recipient, subject, body, status) VALUES (?, ?, ?, ?, ?)',
    ['email', String(to || 'unknown'), String(subject || ''), logBody, status]
  ).catch(() => {});

  return { status, error: errorMsg };
}

async function sendEmail(to, subject, body, opts) {
  const { status } = await sendEmailInternal(to, subject, body, opts);
  return status;
}

async function sendTestEmail(to) {
  const smtp = await resolveSmtpConfig();
  if (!smtp.enabled && !process.env.EMAIL_WEBHOOK_URL) {
    return {
      ok: false,
      status: 'not_configured',
      error: 'SMTP is not enabled or missing Host/Username/Password. Save your SMTP settings first (or set SMTP_* in .env).',
    };
  }
  const { status, error } = await sendEmailInternal(
    to,
    `Test Email — ${smtp.brandName}`,
    `Success! Your ${smtp.brandName} email integration is working properly via ${smtp.host || 'Email Webhook'}.\n\nOrder confirmations, offline alerts, and nightly Z-Reports will be delivered using this configuration.`
  );
  return { ok: status === 'sent', status, error };
}

module.exports = { sendSms, makeVoiceCall, sendEmail, sendTestEmail, escapeXml };
