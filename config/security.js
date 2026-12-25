const crypto = require('crypto');
const fs = require('fs');

const DEV_JWT_PLACEHOLDER = 'dev_only_replace_in_production';

function resolveJwtSecret() {
  const raw = String(process.env.JWT_SECRET || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (!raw || raw === DEV_JWT_PLACEHOLDER || raw.length < 32) {
    if (isProd) {
      console.error(
        '[FATAL SECURITY ERROR] JWT_SECRET must be set to a strong random value (at least 32 characters) in production. Refusing to start.'
      );
      process.exit(1);
    }
    if (!resolveJwtSecret._warned) {
      resolveJwtSecret._warned = true;
      console.warn(
        '[Security Warning] Using weak/default JWT_SECRET in non-production mode. Set a 32+ char JWT_SECRET in .env before deploying.'
      );
    }
    return raw || DEV_JWT_PLACEHOLDER;
  }
  return raw;
}

const JWT_SECRET = resolveJwtSecret();

/**
 * Verify Twilio webhook X-Twilio-Signature using Twilio's official HMAC-SHA1 spec.
 * Zero external dependencies. Fails closed if TWILIO_AUTH_TOKEN is missing.
 */
function verifyTwilioSignature(req) {
  const authToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const providedSig = String(req.headers['x-twilio-signature'] || '').trim();
  if (!authToken || !providedSig) return false;

  const baseUrl = process.env.APP_URL
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${req.protocol}://${req.get('host')}`;
  const fullUrl = `${baseUrl}${req.originalUrl}`;

  // Twilio concatenates the full URL with sorted POST body key+value pairs
  let data = fullUrl;
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    const keys = Object.keys(req.body).sort();
    for (const k of keys) {
      data += k + String(req.body[k] ?? '');
    }
  }

  const expected = crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Verify an uploaded image file's actual magic bytes (JPEG, PNG, or WebP).
 */
function verifyImageMagicBytes(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    fs.closeSync(fd);
    if (bytesRead < 12) return false;

    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    ) return true;
    // WebP: RIFF....WEBP
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Sanitize CMS HTML to prevent Stored XSS while preserving safe formatting
 * and Google Maps embed iframes.
 */
function sanitizeCmsHtml(rawHtml) {
  let html = String(rawHtml || '');
  // 1. Strip dangerous paired tags and their inner contents completely
  html = html.replace(/<\s*(script|style|object|embed|applet|form|svg|math|template|noscript)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  // 2. Strip any stray/unclosed dangerous tags
  html = html.replace(/<\s*\/?\s*(script|style|object|embed|applet|form|input|button|select|textarea|meta|link|base|svg|math|template)\b[^>]*>/gi, '');
  // 3. Only allow <iframe> if src is an https://www.google.com/maps/embed URL
  const safeIframes = [];
  html = html.replace(/<\s*iframe\b([^>]*)>[\s\S]*?<\s*\/\s*iframe\s*>/gi, (match, attrs) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const src = (srcMatch && (srcMatch[1] || srcMatch[2] || srcMatch[3]) || '').trim();
    if (/^https:\/\/(www\.)?google\.com\/maps\/embed/i.test(src)) {
      const idx = safeIframes.length;
      safeIframes.push(`<iframe src="${src.replace(/"/g, '&quot;')}" width="100%" height="360" style="border:0;" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>`);
      return `__SAFE_GMAP_IFRAME_${idx}__`;
    }
    return '';
  });
  html = html.replace(/<\s*\/?\s*iframe\b[^>]*>/gi, '');
  // 4. Strip inline event handlers (onclick, onerror, onload, etc.)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // 5. Neutralize javascript:, vbscript:, and data:text/html URLs in href/src/action/poster
  html = html.replace(
    /\b(href|src|action|poster)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*)/gi,
    '$1="#"'
  );
  // 6. Strip expression() / url(javascript:) in style attributes
  html = html.replace(/\bstyle\s*=\s*("[^"]*"|'[^']*')/gi, (match, val) => {
    if (/expression\s*\(|javascript\s*:|behavior\s*:|@import/i.test(val)) return '';
    return match;
  });
  // Restore verified Google Maps embed iframes
  safeIframes.forEach((tag, idx) => {
    html = html.replace(`__SAFE_GMAP_IFRAME_${idx}__`, tag);
  });
  return html;
}

module.exports = {
  JWT_SECRET,
  verifyTwilioSignature,
  verifyImageMagicBytes,
  sanitizeCmsHtml,
};
