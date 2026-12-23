const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const { normalizePhone } = require('../utils/phone');
const notificationService = require('../services/notificationService');
const { getSiteSettings } = require('../services/settingsService');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_replace_in_production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

const otpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Please wait before trying again.' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many failed login attempts. Please wait 15 minutes and try again.' },
});

// Track last admin alert per IP (1-hour cooldown so repeat hits don't flood owner inbox/SMS)
const registerAlertCooldown = new Map();

async function alertAdminOnSignupSpike(req) {
  try {
    const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const now = Date.now();
    const lastSent = registerAlertCooldown.get(ip) || 0;
    if (now - lastSent < 60 * 60 * 1000) return;
    registerAlertCooldown.set(ip, now);

    // Prune stale entries so map stays tiny
    if (registerAlertCooldown.size > 500) {
      for (const [k, ts] of registerAlertCooldown.entries()) {
        if (now - ts > 60 * 60 * 1000) registerAlertCooldown.delete(k);
      }
    }

    const site = await getSiteSettings();
    const brand = site.brand_name || 'FoodApp';
    const attemptedEmail = String(req.body?.email || '').trim().toLowerCase() || '(none)';
    const msg = `[${brand} Security Alert] IP ${ip} hit the signup limit (10 accounts / 5 hours). Latest attempted email: ${attemptedEmail}. Time: ${new Date().toLocaleString()}`;
    console.warn(msg);

    if (site.owner_alert_email) {
      await notificationService.sendEmail(
        site.owner_alert_email,
        `[${brand}] Security Alert: Suspicious Account Signups from ${ip}`,
        msg
      );
    }
    if (site.owner_alert_phone) {
      await notificationService.sendSms(site.owner_alert_phone, msg);
    }
  } catch (err) {
    console.error('[Register Alert Error]', err.message);
  }
}

const registerLimiter = rateLimit({
  windowMs: 5 * 60 * 60 * 1000, // 5 hours
  max: 10, // max 10 accounts per IP per 5 hours
  standardHeaders: true,
  legacyHeaders: false,
  handler(req, res) {
    alertAdminOnSignupSpike(req);
    res.status(429).json({
      error: 'Too many accounts created from this network. Please try again in a few hours.',
    });
  },
});

function setAuthCookie(res, token) {
  res.cookie('foodapp_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

// Send 6-digit SMS OTP for signup / cash checkout / profile verification
router.post('/otp/send', otpSendLimiter, async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    if (!phone) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit phone number.' });
    }
    const purpose = ['register', 'checkout', 'verify'].includes(req.body.purpose) ? req.body.purpose : 'verify';

    const [[recent]] = await db.query(
      'SELECT COUNT(*) AS count FROM phone_otps WHERE phone = ? AND created_at >= (NOW() - INTERVAL 15 MINUTE)',
      [phone]
    );
    if (recent.count >= 4) {
      return res.status(429).json({ error: 'Too many verification codes sent. Please wait a few minutes.' });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const codeHash = await bcrypt.hash(code, 10);
    await db.query(
      'INSERT INTO phone_otps (phone, code_hash, purpose, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))',
      [phone, codeHash, purpose]
    );

    await notificationService.sendSms(phone, `Your verification code is: ${code} (valid for 10 minutes)`);
    const smsConfigured = Boolean(
      process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER
    );
    res.json({ ok: true, phone, sms_configured: smsConfigured });
  } catch (err) {
    next(err);
  }
});

// Verify 6-digit SMS OTP and return short-lived verification JWT
router.post('/otp/verify', optionalAuth, async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const code = String(req.body.code || '').trim();
    if (!phone || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Valid phone number and 6-digit code are required.' });
    }

    const [[row]] = await db.query(
      'SELECT * FROM phone_otps WHERE phone = ? AND verified_at IS NULL AND expires_at >= NOW() ORDER BY id DESC LIMIT 1',
      [phone]
    );
    if (!row || row.attempts >= 5) {
      return res.status(400).json({ error: 'Code expired or too many attempts. Request a new code.' });
    }

    await db.query('UPDATE phone_otps SET attempts = attempts + 1 WHERE id = ?', [row.id]);
    const match = await bcrypt.compare(code, row.code_hash);
    if (!match) {
      return res.status(400).json({ error: 'Invalid verification code' });
    }

    await db.query('UPDATE phone_otps SET verified_at = NOW() WHERE id = ?', [row.id]);
    if (req.user) {
      await db.query('UPDATE users SET phone = ?, phone_verified_at = NOW() WHERE id = ?', [phone, req.user.id]);
    }

    const phoneVerifyToken = jwt.sign({ phone, type: 'phone_verified' }, JWT_SECRET, { expiresIn: '30m' });
    res.json({ ok: true, phone, phone_verify_token: phoneVerifyToken });
  } catch (err) {
    next(err);
  }
});

router.post('/register', registerLimiter, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = normalizePhone(req.body.phone);
    const password = String(req.body.password || '');
    const site = await getSiteSettings();
    const requireVerify = site.require_phone_verify_on_signup !== '0';

    if (!name || !email || password.length < 8) {
      return res.status(400).json({ error: 'Name, email, and password (8+ chars) are required' });
    }

    let phoneVerifiedAt = null;
    if (requireVerify) {
      if (!phone) {
        return res.status(400).json({ error: 'A valid 10-digit phone number is required.' });
      }
      const verifyToken = String(req.body.phone_verify_token || '');
      if (!verifyToken) {
        return res.status(400).json({ error: 'Please verify your phone number via SMS code first.' });
      }
      let payload;
      try {
        payload = jwt.verify(verifyToken, JWT_SECRET);
      } catch {
        return res.status(400).json({ error: 'Phone verification expired. Please verify again.' });
      }
      if (payload.type !== 'phone_verified' || payload.phone !== phone) {
        return res.status(400).json({ error: 'Phone verification does not match this phone number.' });
      }

      const [[existingPhone]] = await db.query(
        'SELECT id FROM users WHERE phone = ? AND phone_verified_at IS NOT NULL LIMIT 1',
        [phone]
      );
      if (existingPhone) {
        return res.status(409).json({ error: 'This phone number is already linked to another account' });
      }
      phoneVerifiedAt = new Date();
    }

    const [[customerRole]] = await db.query("SELECT id FROM roles WHERE name = 'customer' LIMIT 1");
    if (!customerRole) return res.status(500).json({ error: 'Customer role missing' });

    const passwordHash = await bcrypt.hash(password, 12);
    const [result] = await db.query(
      'INSERT INTO users (role_id, name, email, phone, phone_verified_at, password_hash, preferred_language, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)',
      [customerRole.id, name, email, phone, phoneVerifiedAt, passwordHash, req.lang || 'en']
    );

    const token = jwt.sign({ sub: result.insertId, role: 'customer' }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
    setAuthCookie(res, token);
    res.status(201).json({
      user: { id: result.insertId, name, email, phone, phone_verified_at: phoneVerifiedAt, role: 'customer' },
      token,
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Email already registered' });
    next(err);
  }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    // Hidden .env God Admin login (never stored in users table, invisible to restaurant staff)
    const superEmail = String(process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
    const superPass = String(process.env.SUPER_ADMIN_PASSWORD || '');
    if (superEmail && superPass && email === superEmail) {
      const a = Buffer.from(password, 'utf8');
      const b = Buffer.from(superPass, 'utf8');
      const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
      if (!ok) return res.status(401).json({ error: 'Invalid email or password' });
      const token = jwt.sign({ sub: 'super_admin', role: 'admin', god: true }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
      setAuthCookie(res, token);
      return res.json({
        user: {
          id: 0,
          name: String(process.env.SUPER_ADMIN_NAME || 'System Owner').trim(),
          email: superEmail,
          role: 'admin',
          branch_id: null,
          is_god_admin: true,
        },
        token,
      });
    }

    const [rows] = await db.query(
      `SELECT u.id, u.name, u.email, u.password_hash, u.branch_id, u.is_active, r.name AS role_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.email = ? LIMIT 1`,
      [email]
    );
    if (!rows.length || !rows[0].is_active) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign({ sub: user.id, role: user.role_name }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
    setAuthCookie(res, token);
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role_name, branch_id: user.branch_id },
      token,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (_req, res) => {
  res.clearCookie('foodapp_token');
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

module.exports = router;
