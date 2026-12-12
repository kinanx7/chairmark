export function normalizeDigits(value) {
  return value.replace(/[٠-٩۰-۹০-৯०-९]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹০১২৩৪৫৬৭৮९०१२३४५६७८९'.indexOf(digit) % 10));
}

export function normalizePhone(value) {
  const digits = normalizeDigits(value.trim()).replace(/[\s()-]/g, '');
  const local = digits.replace(/^(?:\+966|00966|966|0)/, '');
  if (!/^5\d{8}$/.test(local)) throw new Error('Enter a Saudi mobile number, such as 50 123 4567.');
  return `+966${local}`;
}

export function chairIsPaused(chair, now = Date.now()) {
  return Boolean(chair.suspendedAt || (chair.trialUntil && chair.trialUntil <= now && !(chair.paidUntil > now)));
}

export function chairLink(code, base = window.location.href) {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('chair', code);
  return url.href;
}

export function parseChairCode(value) {
  try {
    const url = new URL(value);
    const currentPath = location.pathname.replace(/\/(?:index\.html)?$/, '');
    const code = url.searchParams.get('chair');
    return url.origin === location.origin && url.pathname.replace(/\/(?:index\.html)?$/, '') === currentPath &&
      code && /^[a-zA-Z0-9_-]{12,80}$/.test(code) ? code : null;
  } catch { return null; }
}

export const formatDate = (timestamp, locale) => new Intl.DateTimeFormat(locale, {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
}).format(timestamp);

export const formatRiyals = (halalas, locale) => new Intl.NumberFormat(locale, {
  style: 'currency', currency: 'SAR', minimumFractionDigits: 0,
}).format(halalas / 100);

export const callableMessage = (error) => error.message.replace(/ \[\d{3}\]$/, '');

export const isUnavailableChairLink = (error) => ['functions/not-found', 'functions/invalid-argument'].includes(error.code);
