const { loadLocale, getAvailableLocales, t } = require('../config/i18n');

function i18nMiddleware(req, res, next) {
  const available = getAvailableLocales();
  const validCodes = available.map((l) => l.code);

  const requested = (req.query.lang || req.cookies?.foodapp_lang || req.user?.preferred_language || process.env.DEFAULT_LANGUAGE || 'en').toLowerCase();
  const lang = validCodes.includes(requested) ? requested : 'en';

  if (req.query.lang && validCodes.includes(req.query.lang.toLowerCase())) {
    res.cookie('foodapp_lang', lang, {
      httpOnly: false,
      sameSite: 'lax',
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
  }

  const dict = loadLocale(lang);
  req.lang = lang;
  res.locals.lang = lang;
  res.locals.availableLocales = available;
  res.locals.dict = dict;
  res.locals.t = (key, fallback) => t(dict, key, fallback);
  res.locals.user = req.user || null;
  next();
}

module.exports = i18nMiddleware;
