import { createHash } from 'node:crypto';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...', pound: '£', euro: '€' };

export function decodeEntities(s = '') {
  return String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

export function stripHtml(html = '') {
  // Greenhouse double-encodes its HTML, so decode first, then strip.
  let s = decodeEntities(String(html));
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h\d|br)>/gi, '. ')
    .replace(/<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/\s*\.\s*(\.\s*)+/g, '. ').replace(/\s+/g, ' ').trim();
}

// Em and en dashes never ship: normalise them to plain hyphens.
export const dedash = (s) => (s == null ? s : String(s).replace(/\s*[\u2014\u2013]\s*/g, ' - '));

export function snippet(text = '', max = 600) {
  const t = dedash(text).replace(/^(\.\s*)+/, '').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${cut.slice(0, sp > max * 0.6 ? sp : cut.length).replace(/[,.;:\s]+$/, '')}…`;
}

export const hashId = (...parts) => createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 14);

const COMPANY_NOISE = /\b(ltd|limited|inc|llc|plc|gmbh|ag|sa|bv|corp|corporation|co|group|holdings|technologies|technology|hq)\b\.?/g;
export function normCompany(name = '') {
  return String(name).toLowerCase().replace(/&/g, 'and').replace(/\.(com|io|ai|co)\b/g, '').replace(COMPANY_NOISE, '').replace(/[^a-z0-9]+/g, '');
}

export function normTitle(title = '') {
  return String(title).toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function toIso(v) {
  if (v == null || v === '') return null;
  let d;
  if (typeof v === 'number') d = new Date(v < 1e12 ? v * 1000 : v);
  else if (/^\d{2}\/\d{2}\/\d{4}$/.test(v)) {
    const [dd, mm, yy] = v.split('/');
    d = new Date(Date.UTC(+yy, +mm - 1, +dd));
  } else d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Workday reports "Posted 3 Days Ago" style strings.
export function relativeToIso(s, now = Date.now()) {
  if (!s) return null;
  const t = s.toLowerCase();
  if (/today/.test(t)) return new Date(now).toISOString();
  if (/yesterday/.test(t)) return new Date(now - 864e5).toISOString();
  const m = t.match(/(\d+)\+?\s*days?/);
  return m ? new Date(now - Number(m[1]) * 864e5).toISOString() : null;
}

export function formatSalary({ min, max, currency, period, text } = {}) {
  if (text) return dedash(String(text)).trim() || null;
  if (!min && !max) return null;
  const sym = { GBP: '£', EUR: '€', USD: '$' }[String(currency || '').toUpperCase()] ?? (currency ? `${currency} ` : '');
  const f = (n) => (n >= 1000 ? `${sym}${Math.round(n / 1000)}k` : `${sym}${n}`);
  const range = min && max && min !== max ? `${f(min)} to ${f(max)}` : f(min || max);
  const per = period ? ` ${String(period).toLowerCase().replace(/^per_?/, 'per ').replace(/^(year|annual|yearly)$/, 'per year')}` : '';
  return `${range}${per}`.trim();
}

// ---- Pay ------------------------------------------------------------------
// Annual pay ranges posted in advert text ("$300,000 - $400,000", "$300K to $370K", "£150,000 - £200,000",
// "USD 250,000"). Returns { min, max, currency } in the posted currency, or null.
// Hourly, weekly and monthly figures, ranges that top out under 10,000 and values over 2,000,000 are ignored.
// With `context: true` (the default for advert text) a figure counts only near a pay word ("salary", "OTE",
// "compensation"), never next to a deal word ("ACV", "raised", "quota"), and never in millions. Structured
// salary strings from an ATS pass `context: false`.
const PAY_MIN = 10_000;
const PAY_CAP = 2_000_000;
const CODES = 'USD|GBP|EUR|CAD|AUD|SGD|CHF|NZD|HKD|AED';
const PREFIX_CUR = { $: 'USD', 'US$': 'USD', 'USD$': 'USD', '£': 'GBP', '€': 'EUR', 'CA$': 'CAD', C$: 'CAD', 'A$': 'AUD', 'AU$': 'AUD', 'S$': 'SGD', 'HK$': 'HKD', 'NZ$': 'NZD' };
const MONEY_RE = new RegExp(String.raw`(?<pre>(?:US|USD|CA|C|AU|A|S|HK|NZ)?\$|£|€|\b(?:${CODES})\s?)?(?<num>\d{1,3}(?:[,.]\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d+)?)(?:\s?(?<suf>[kK]|[mM](?:illion)?)\b)?(?:\s?(?<post>${CODES})\b)?`, 'g');
const RANGE_SEP_RE = /^\s*(?:-|\u2013|\u2014|to|and)\s*$/i;
const PERIOD_AFTER_RE = /^[\s.,]*(?:(?:USD|GBP|EUR)\s*)?(?:(?:\/|per|an|a)\s*(?:hour|hr|h|week|wk|month|mo|day)\b|hourly|monthly|weekly|daily)/i;
const PERIOD_BEFORE_RE = /\b(hourly|monthly|weekly|daily|per (hour|month|week|day))\b[^.$£€]{0,30}$/i;
const PAY_CTX_RE = /\b(salary|salaries|base|compensation|comp|pay|paid|ote|on[- ]target|earnings|remuneration|package|range|annual|annually|per (year|annum)|total cash|tcc)\b/i;
// A deal word straight after the figure ("€900k ARR", "$1.5M+ annual expansion quota") marks a target, not pay.
const DEAL_AFTER_RE = /^\s*\+?\s*(?:[a-z]+\s+){0,2}?(acv|arr|tcv|quotas?|deals?|deal sizes?|pipeline|revenue|bookings|funding|valuation|book of business|in (funding|revenue|sales|arr|tcv))\b/i;
const DEAL_CTX_RE = /\b(acv|arr|deals?|deal sizes?|contracts?|quotas?|raised|funding|valuation|revenue|series [a-f]|invest(ed|ment|ors?)|budgets?|spend|book of business|aum|tvl|volume|grants?)\b[^.]{0,40}$/i;

const multOf = (suf) => {
  const x = String(suf || '').toLowerCase();
  return x === 'k' ? 1e3 : x.startsWith('m') ? 1e6 : 1;
};
function amount(m) {
  let raw = m.groups.num;
  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) raw = raw.replace(/\./g, ''); // 120.000 (European thousands)
  else raw = raw.replace(/,/g, '');
  return Number(raw) * multOf(m.groups.suf);
}
const curOf = (m) => {
  const pre = String(m.groups.pre || '').trim();
  return m.groups.post || PREFIX_CUR[pre] || (pre && new RegExp(`^(${CODES})$`).test(pre) ? pre : null);
};

export function parsePayRange(text = '', { context = true } = {}) {
  const s = String(text || '');
  if (!s) return null;
  const toks = [...s.matchAll(MONEY_RE)].map((m) => ({ m, start: m.index, end: m.index + m[0].length, v: amount(m), cur: curOf(m), suf: m.groups.suf }));
  const found = [];
  for (let i = 0; i < toks.length; i++) {
    const a = toks[i];
    const b = toks[i + 1];
    let min = a.v;
    let max = a.v;
    let cur = a.cur;
    let end = a.end;
    const sufs = [a.suf];
    if (b && RANGE_SEP_RE.test(s.slice(a.end, b.start))) {
      cur = a.cur || b.cur;
      min = a.v;
      max = b.v;
      // "$300 - $400K" and "$300K - 370K": a bare side borrows the other side's multiplier.
      if (!a.suf && b.suf && min < 1000) min *= multOf(b.suf);
      if (!b.suf && a.suf && max < 1000) max *= multOf(a.suf);
      end = b.end;
      sufs.push(b.suf);
      i++;
    }
    if (!cur) continue;
    if (min > max) [min, max] = [max, min];
    if (max < PAY_MIN || max > PAY_CAP) continue;
    if (PERIOD_AFTER_RE.test(s.slice(end, end + 30)) || PERIOD_BEFORE_RE.test(s.slice(Math.max(0, a.start - 60), a.start))) continue;
    if (context) {
      if (sufs.some((x) => /^m/i.test(x || ''))) continue;
      if (DEAL_AFTER_RE.test(s.slice(end, end + 40))) continue;
      const before = s.slice(Math.max(0, a.start - 150), a.start);
      const after = s.slice(end, end + 50);
      if (!PAY_CTX_RE.test(before) && !PAY_CTX_RE.test(after)) continue;
      if (DEAL_CTX_RE.test(s.slice(Math.max(0, a.start - 50), a.start))) continue;
    }
    found.push({ min, max, cur });
  }
  if (!found.length) return null;
  // Several ranges (zones, base and OTE): the currency of the highest figure, spanning all its ranges.
  const top = found.reduce((x, y) => (y.max > x.max ? y : x));
  const same = found.filter((f) => f.cur === top.cur);
  return { min: Math.min(...same.map((f) => f.min)), max: Math.max(...same.map((f) => f.max)), currency: top.cur };
}
