const fs = require('fs');
const path = require('path');

const LOCALES_DIR = path.join(__dirname, '..', 'locales');
const cache = {};

function loadLocale(code) {
  const safeCode = /^[a-z]{2,5}$/i.test(code || '') ? code.toLowerCase() : 'en';
  if (cache[safeCode]) return cache[safeCode];

  const filePath = path.join(LOCALES_DIR, `${safeCode}.json`);
  if (fs.existsSync(filePath)) {
    cache[safeCode] = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return cache[safeCode];
  }
  return loadLocale('en');
}

function getAvailableLocales() {
  return [
    { code: 'en', name: 'English', dir: 'ltr' },
    { code: 'hi', name: 'हिन्दी', dir: 'ltr' },
    { code: 'pa', name: 'ਪੰਜਾਬੀ', dir: 'ltr' },
  ];
}

function t(dict, key, fallback = '') {
  return key.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), dict) ?? fallback ?? key;
}

module.exports = { loadLocale, getAvailableLocales, t };
