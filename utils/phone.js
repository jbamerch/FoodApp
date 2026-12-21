/**
 * Normalize phone numbers into E.164 format (defaulting 10-digit North American numbers to +1).
 */
function normalizePhone(raw) {
  const str = String(raw || '').trim();
  if (!str) return null;
  const hasPlus = str.startsWith('+');
  const digits = str.replace(/\D/g, '');
  if (!digits) return null;

  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (hasPlus && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  if (digits.length >= 11 && digits.length <= 15) return `+${digits}`;
  return null;
}

module.exports = { normalizePhone };
