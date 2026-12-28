// Job list helpers: normalising, age, filters and sorting. Pure functions: no DOM, no storage.
// Location and sector names come from data/jobs.json ("board"), which the scan builds from profile.json.
import { companyRating, quotaAttainment, hasRatings } from './ratings.mjs';

export const MODES = [['onsite', 'In person'], ['hybrid', 'Hybrid'], ['remote', 'Remote']];
export const HOURS = [['full-time', 'Full time'], ['part-time', 'Part time'], ['either', 'Full or part time'], ['unknown', 'Not stated']];
export const SOURCE_TYPES = [['ats', 'Employer sites'], ['public', 'Public sector boards'], ['aggregator', 'Job boards']];
export const ADDED = [[0, 'Any time'], [1, '24 hours'], [3, '3 days'], [7, '7 days']];

export const SORTS = [
  ['score', 'Best fit'],
  ['newest', 'Newest first'],
  ['posted', 'Posted date'],
  ['closing', 'Closing soon'],
  ['pay', 'Highest pay'],
  ['location', 'Location'],
  ['rating', 'Company rating'],
  ['company', 'Company A to Z'],
  ['quota', 'RepVue quota attainment'],
];

export const MIN_RATINGS = [[0, 'Off'], [3.5, '3.5'], [4, '4.0']];

export const DEFAULT_FILTERS = { q: '', locs: [], sectors: [], modes: [], hours: [], sourceTypes: [], min: 0, onlyNew: false, added: 0, salary: false, highPay: false, hideDone: false, statuses: [], sort: 'score', minRating: 0, hasRatings: false };

const DAY = 864e5;

const time = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};

// Fills gaps so a job with missing fields still renders, filters and sorts.
export function normalizeJob(j) {
  const job = j && typeof j === 'object' ? j : {};
  return {
    ...job,
    id: String(job.id ?? ''),
    title: String(job.title || 'Untitled role'),
    company: String(job.company || 'Unknown company'),
    location: String(job.location || ''),
    workMode: MODES.some(([k]) => k === job.workMode) ? job.workMode : 'onsite',
    locName: String(job.locName || 'Elsewhere'),
    locPriority: Number.isFinite(Number(job.locPriority)) ? Number(job.locPriority) : 9,
    hours: HOURS.some(([k]) => k === job.hours) ? job.hours : 'unknown',
    sector: String(job.sector || 'Other'),
    source: String(job.source || 'Unknown source'),
    sourceType: SOURCE_TYPES.some(([k]) => k === job.sourceType) ? job.sourceType : 'ats',
    salary: job.salary ? String(job.salary) : null,
    highPay: job.highPay === true,
    highPayReason: job.highPayReason ? String(job.highPayReason) : null,
    belowFloor: job.belowFloor === true,
    temporary: job.temporary === true,
    payMaxUsd: typeof job.payMaxUsd === 'number' && Number.isFinite(job.payMaxUsd) ? job.payMaxUsd : null,
    postedAt: time(job.postedAt) == null ? null : job.postedAt,
    closesAt: time(job.closesAt) == null ? null : job.closesAt,
    firstSeen: time(job.firstSeen) == null ? null : job.firstSeen,
    keywords: Array.isArray(job.keywords) ? job.keywords : [],
    scoreReasons: Array.isArray(job.scoreReasons) ? job.scoreReasons : [],
    score: Number.isFinite(Number(job.score)) ? Math.max(0, Math.min(100, Math.round(Number(job.score)))) : 0,
  };
}

// When the board first saw the role; the posted date stands in when firstSeen is missing.
export const addedAt = (job) => time(job.firstSeen) ?? time(job.postedAt);

export function ageBucket(job, now = Date.now()) {
  const t = addedAt(job);
  if (t == null) return null;
  const d = now - t;
  if (d < DAY) return 'today';
  if (d < 7 * DAY) return 'week';
  return null;
}

// ctx: { now, cutoff, status (tracker status or undefined), note }
export function matchesFilters(job, f, ctx = {}) {
  const now = ctx.now ?? Date.now();
  if (f.locs?.length && !f.locs.includes(job.locName)) return false;
  if (f.sectors?.length && !f.sectors.includes(job.sector)) return false;
  if (f.modes?.length && !f.modes.includes(job.workMode)) return false;
  if (f.hours?.length && !f.hours.includes(job.hours)) return false;
  if (f.hasRatings && !hasRatings(job)) return false;
  if (f.minRating && !(companyRating(job) >= f.minRating)) return false;
  if (f.sourceTypes?.length && !f.sourceTypes.includes(job.sourceType)) return false;
  if (job.score < (f.min || 0)) return false;
  if (f.onlyNew && !isNewSince(job, ctx.cutoff ?? 0)) return false;
  if (f.added) {
    const t = addedAt(job);
    if (t == null || now - t > f.added * DAY) return false;
  }
  if (f.salary && !job.salary) return false;
  if (f.highPay && !job.highPay) return false;
  if (f.hideDone && ['applied', 'rejected'].includes(ctx.status)) return false;
  if (f.statuses?.length && !f.statuses.includes(ctx.status || 'none')) return false;
  const q = String(f.q || '').trim().toLowerCase();
  if (q && !`${job.title} ${job.company} ${job.location} ${job.sector} ${job.keywords.join(' ')} ${ctx.note || ''}`.toLowerCase().includes(q)) return false;
  return true;
}

export const isNewSince = (job, cutoff) => {
  const t = addedAt(job);
  return t != null && t > cutoff;
};

// Descending, with unknown values last.
const desc = (a, b) => (a === b ? 0 : (b ?? -Infinity) > (a ?? -Infinity) ? 1 : -1);
// Ascending, with unknown values last.
const asc = (a, b) => (a === b ? 0 : (a ?? Infinity) < (b ?? Infinity) ? -1 : 1);

export function sortJobs(list, sort = 'score') {
  const byScore = (a, b) => b.score - a.score;
  const cmp = {
    score: byScore,
    newest: (a, b) => desc(addedAt(a), addedAt(b)) || byScore(a, b),
    posted: (a, b) => desc(time(a.postedAt), time(b.postedAt)) || byScore(a, b),
    closing: (a, b) => asc(time(a.closesAt), time(b.closesAt)) || byScore(a, b),
    company: (a, b) => a.company.localeCompare(b.company, 'en-GB', { sensitivity: 'base' }) || byScore(a, b),
    // Posted maximum in USD terms, so roles in different currencies compare.
    pay: (a, b) => desc(a.payMaxUsd, b.payMaxUsd) || byScore(a, b),
    // Your locations in priority order, then remote, then elsewhere.
    location: (a, b) => a.locPriority - b.locPriority || byScore(a, b),
    // Glassdoor rating, else the RepVue rating (both out of 5); companies with neither go last.
    rating: (a, b) => desc(companyRating(a), companyRating(b)) || byScore(a, b),
    quota: (a, b) => desc(quotaAttainment(a), quotaAttainment(b)) || byScore(a, b),
  }[sort] || byScore;
  return [...list].sort(cmp);
}

// New roles since the last visit and the best few by fit.
export function sinceLastVisit(jobs, cutoff, n = 3) {
  const fresh = jobs.filter((j) => isNewSince(j, cutoff));
  return { count: fresh.length, top: sortJobs(fresh, 'score').slice(0, n) };
}

// Brings saved filters from older versions up to the current shape.
export function migrateFilters(saved) {
  const f = { ...DEFAULT_FILTERS };
  if (!saved || typeof saved !== 'object') return f;
  for (const k of Object.keys(DEFAULT_FILTERS)) {
    if (saved[k] === undefined) continue;
    if (Array.isArray(DEFAULT_FILTERS[k])) f[k] = Array.isArray(saved[k]) ? saved[k] : [];
    else if (typeof saved[k] === typeof DEFAULT_FILTERS[k]) f[k] = saved[k];
  }
  if (!SORTS.some(([id]) => id === f.sort)) f.sort = 'score';
  if (!ADDED.some(([d]) => d === f.added)) f.added = 0;
  if (!MIN_RATINGS.some(([r]) => r === f.minRating)) f.minRating = 0;
  return f;
}

// Sort options for this board: the RepVue sort only when the profile turns RepVue on.
export const sortsFor = (board = {}) => SORTS.filter(([id]) => id !== 'quota' || board?.ratings?.repvue);

// Watchlist rows: changed pages first, then errors, then the rest by name.
export function sortWatchlist(items = []) {
  const rank = { changed: 0, new: 1, error: 2, unchanged: 3 };
  return [...items].sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4) || String(a.name).localeCompare(String(b.name)));
}

// Employers on the watchlist that have live roles on the board right now.
export function watchlistLiveRoles(items = [], jobs = []) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\b(ltd|limited|inc|plc|trust|the)\b/g, '').replace(/[^a-z0-9]/g, '');
  const counts = new Map();
  for (const j of jobs) counts.set(norm(j.company), (counts.get(norm(j.company)) || 0) + 1);
  return Object.fromEntries(items.map((w) => [w.url, counts.get(norm(w.name)) || 0]));
}
