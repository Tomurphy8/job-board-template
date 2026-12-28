// Employer ratings (Glassdoor, and RepVue for sales roles) per company, from the curated file data/company-ratings.json.
// The build attaches them to each job; the site reads job.ratings. Pure functions: no DOM, no storage, no network.

const LEGAL = /\b(inc|incorporated|ltd|limited|llc|plc|gmbh|ag|sa|bv|corp|corporation|co)\b\.?/g;

// "Stripe, Inc." and "stripe" give the same key. Parentheses stay, so "DRW (Cumberland)" needs an alias.
export function normCompany(name = '') {
  return String(name).toLowerCase().replace(/&/g, 'and').replace(LEGAL, '').replace(/[^a-z0-9]+/g, '');
}
const withoutParens = (name = '') => String(name).replace(/\s*\([^()]*\)\s*/g, ' ').trim();

export function indexRatings(file) {
  const map = new Map();
  for (const c of Array.isArray(file?.companies) ? file.companies : []) {
    if (!c || !c.name) continue;
    for (const n of [c.name, ...(Array.isArray(c.aliases) ? c.aliases : [])]) {
      const k = normCompany(n);
      if (k && !map.has(k)) map.set(k, c);
    }
  }
  return map;
}

export function findRatings(index, company) {
  if (!index || !company) return null;
  return index.get(normCompany(company)) || index.get(normCompany(withoutParens(company))) || null;
}

// Search pages for companies with no profile link in the file.
export function searchLinks(company = '') {
  const name = withoutParens(company) || String(company);
  return {
    repvue: `https://www.google.com/search?q=${encodeURIComponent(`site:repvue.com/companies "${name}"`)}`,
    glassdoor: `https://www.glassdoor.com/Search/results.htm?keyword=${encodeURIComponent(name)}`,
  };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const httpUrl = (u) => (/^https:\/\//.test(String(u || '')) ? String(u) : null);
const pick = (block, keys) => {
  if (!block || typeof block !== 'object') return null;
  const out = { url: httpUrl(block.url), source: httpUrl(block.source) || httpUrl(block.url), type: block.type === 'page' ? 'page' : 'reported', checked: /^\d{4}-\d{2}-\d{2}$/.test(block.checked || '') ? block.checked : null };
  for (const k of keys) out[k] = num(block[k]);
  return out;
};
const REPVUE_KEYS = ['score', 'quotaAttainment', 'overall', 'cultureLeadership', 'baseUsd', 'oteUsd'];
const GLASSDOOR_KEYS = ['rating', 'ceoApproval', 'reviews'];

// The ratings object a job carries. A company not in the file gets search links only.
export function ratingsForCompany(entry, company) {
  const search = searchLinks(company);
  if (!entry) return { matched: false, repvue: null, glassdoor: null, links: search, note: '' };
  const repvue = pick(entry.repvue, REPVUE_KEYS);
  const glassdoor = pick(entry.glassdoor, GLASSDOOR_KEYS);
  return {
    matched: true,
    repvue,
    glassdoor,
    links: { repvue: repvue?.url || search.repvue, glassdoor: glassdoor?.url || search.glassdoor },
    note: String(entry.note || ''),
  };
}

// Attaches ratings by company name. Job-board rows (aggregators) get search links only: their company names
// collide too often. `options` comes from profile.ratings: a source switched off is removed with its link.
export function attachRatings(jobs = [], file = {}, options = {}) {
  const index = indexRatings(file);
  const { glassdoor = true, repvue = true } = options;
  return jobs.map((j) => {
    const r = ratingsForCompany(j.sourceType === 'aggregator' ? null : findRatings(index, j.company), j.company);
    if (!repvue) { r.repvue = null; r.links.repvue = null; }
    if (!glassdoor) { r.glassdoor = null; r.links.glassdoor = null; }
    return { ...j, ratings: r };
  });
}

// Overall company rating out of 5: Glassdoor first, then the RepVue overall rating. Null when neither exists.
export function companyRating(job) {
  const r = job?.ratings;
  return num(r?.glassdoor?.rating) ?? num(r?.repvue?.overall) ?? null;
}
export const quotaAttainment = (job) => num(job?.ratings?.repvue?.quotaAttainment);
export const hasRatings = (job) => {
  const r = job?.ratings;
  return [r?.repvue?.score, r?.repvue?.quotaAttainment, r?.repvue?.overall, r?.glassdoor?.rating].some((v) => num(v) != null);
};

// "1.2K", "7.5K", "940"
export function compactCount(n) {
  if (num(n) == null) return '';
  if (n >= 1000) return `${(Math.round(n / 100) / 10).toString().replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}
const pct = (n) => `${Math.round(n)}%`;
const fmtChecked = (iso) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export function sourceTitle(name, block) {
  if (!block) return name;
  const how = block.type === 'page' ? 'read from the page' : 'from a search result';
  return `${name}, checked ${fmtChecked(block.checked) || 'on an unknown date'}, ${how}`;
}

// The compact line on a job card: [{ text, href, title }]. Empty when there are no values.
export function ratingParts(job) {
  const r = job?.ratings;
  if (!r) return [];
  const parts = [];
  const rv = r.repvue;
  const gd = r.glassdoor;
  if (num(rv?.score) != null) parts.push({ text: `RepVue ${rv.score.toFixed(1)}`, href: r.links.repvue, title: sourceTitle('RepVue Score out of 100', rv) });
  if (num(rv?.quotaAttainment) != null) parts.push({ text: `quota ${pct(rv.quotaAttainment)}`, href: r.links.repvue, title: sourceTitle('Reps at or above quota, RepVue', rv) });
  if (num(gd?.rating) != null) {
    const reviews = num(gd.reviews) != null ? ` (${compactCount(gd.reviews)} reviews)` : '';
    parts.push({ text: `Glassdoor ${gd.rating.toFixed(1)}${reviews}`, href: r.links.glassdoor, title: sourceTitle('Glassdoor rating out of 5', gd) });
  } else if (num(rv?.overall) != null) {
    parts.push({ text: `RepVue rating ${rv.overall.toFixed(1)}`, href: r.links.repvue, title: sourceTitle('RepVue employee rating out of 5', rv) });
  }
  return parts;
}

// Every value for the drawer: [{ label, value, href, title }], RepVue first.
export function ratingRows(job) {
  const r = job?.ratings;
  if (!r) return [];
  const rows = [];
  const money = (n) => `$${Math.round(n / 1000)}K`;
  const add = (label, v, fmt, block, href) => { if (num(v) != null) rows.push({ label, value: fmt(v), href, title: sourceTitle(label, block) }); };
  const rv = r.repvue;
  const gd = r.glassdoor;
  add('RepVue Score', rv?.score, (v) => `${v.toFixed(1)} / 100`, rv, r.links.repvue);
  add('Quota attainment', rv?.quotaAttainment, pct, rv, r.links.repvue);
  add('RepVue rating', rv?.overall, (v) => `${v.toFixed(1)} / 5`, rv, r.links.repvue);
  add('Culture and leadership', rv?.cultureLeadership, (v) => `${v.toFixed(1)} / 5`, rv, r.links.repvue);
  add('Average base', rv?.baseUsd, money, rv, r.links.repvue);
  add('Average OTE', rv?.oteUsd, money, rv, r.links.repvue);
  add('Glassdoor rating', gd?.rating, (v) => `${v.toFixed(1)} / 5`, gd, r.links.glassdoor);
  add('CEO approval', gd?.ceoApproval, pct, gd, r.links.glassdoor);
  add('Glassdoor reviews', gd?.reviews, (v) => v.toLocaleString('en-GB'), gd, r.links.glassdoor);
  return rows;
}

export const latestChecked = (job) => [job?.ratings?.repvue?.checked, job?.ratings?.glassdoor?.checked].filter(Boolean).sort().pop() || null;
export { fmtChecked };

// Problems in the curated file, as strings. An empty list means the file is valid.
export function validateRatings(file) {
  const errs = [];
  if (!file || !Array.isArray(file.companies)) return ['companies must be an array'];
  const seen = new Map();
  const range = (v, lo, hi) => v == null || (typeof v === 'number' && v >= lo && v <= hi);
  for (const c of file.companies) {
    const at = c?.name || '(no name)';
    if (!c?.name) errs.push('entry without a name');
    for (const n of [c?.name, ...(c?.aliases || [])].filter(Boolean)) {
      const k = normCompany(n);
      if (seen.has(k) && seen.get(k) !== c) errs.push(`${at}: name or alias "${n}" also used by ${seen.get(k).name}`);
      seen.set(k, c);
    }
    for (const [src, keys, ranges] of [
      ['repvue', REPVUE_KEYS, { score: [0, 100], quotaAttainment: [0, 100], overall: [0, 5], cultureLeadership: [0, 5], baseUsd: [10000, 1e6], oteUsd: [10000, 2e6] }],
      ['glassdoor', GLASSDOOR_KEYS, { rating: [0, 5], ceoApproval: [0, 100], reviews: [0, 1e6] }],
    ]) {
      const b = c?.[src];
      if (b == null) continue;
      if (!httpUrl(b.url)) errs.push(`${at}: ${src}.url must be an https URL`);
      if (b.source != null && !httpUrl(b.source)) errs.push(`${at}: ${src}.source must be an https URL`);
      if (!['page', 'reported'].includes(b.type)) errs.push(`${at}: ${src}.type must be "page" or "reported"`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.checked || '')) errs.push(`${at}: ${src}.checked must be YYYY-MM-DD`);
      for (const k of keys) if (!range(b[k], ...ranges[k])) errs.push(`${at}: ${src}.${k} out of range`);
      const hasValue = keys.some((k) => b[k] != null);
      if (hasValue && !httpUrl(b.source)) errs.push(`${at}: ${src} has values but no source URL`);
    }
  }
  return errs;
}
