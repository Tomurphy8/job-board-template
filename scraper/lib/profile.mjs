// The person-specific settings. Everything about the job seeker lives in profile.json at the repo root.
// This module loads it, fills defaults, checks it, and builds the matchers the scraper uses.
// Pure functions apart from loadProfile. Covered by tests/profile.test.mjs.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---- Text helpers -----------------------------------------------------------
// Lower case, "&" as "and", punctuation as spaces. "Office Manager (Part-Time)" -> "office manager part time".
export function normText(s = '') {
  return ` ${String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9+#]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
}
const words = (s) => normText(s).trim().split(' ').filter(Boolean);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One phrase as a regex over normText output. Each word may take a plural "s" or "es".
// Words of a phrase may have up to `gap` other words between them ("teacher of year 3" matches "teacher").
export function phraseRe(phrase, { gap = 0 } = {}) {
  const ws = words(phrase);
  if (!ws.length) return null;
  const join = gap ? `(?: [a-z0-9+#]+){0,${gap}} ` : ' ';
  return new RegExp(` ${ws.map((w) => `${escapeRe(w)}(?:e?s)?`).join(join)} `);
}
export function anyPhrase(list = [], opts) {
  const res = list.map((p) => phraseRe(p, opts)).filter(Boolean);
  return (text) => {
    const t = normText(text);
    return res.some((re) => re.test(t));
  };
}
export function countPhrases(list = [], text = '') {
  const t = normText(text);
  return list.filter((p) => phraseRe(p)?.test(t));
}

// ---- Defaults ---------------------------------------------------------------
const DEFAULTS = {
  version: 1,
  boardTitle: 'Job board',
  roles: [],
  adjacentTitles: [],
  titleExclude: ['intern', 'internship', 'apprentice', 'apprenticeship', 'work experience', 'volunteer'],
  seniority: { prefer: [], avoid: [] },
  keywords: { mustHave: [], nice: [], exclude: ['commission only', '100% commission', 'self employed', 'mlm'] },
  languages: ['English'],
  homeCountry: 'United Kingdom',
  locations: [],
  remote: { accept: true, priority: 2, regions: ['united kingdom', 'uk', 'england', 'scotland', 'wales', 'northern ireland', 'emea', 'europe', 'worldwide', 'anywhere', 'global'] },
  hybrid: true,
  otherLocations: 'drop',
  travel: 'some',
  drives: true,
  hours: 'either',
  temporary: 'ok',
  pay: { currency: 'GBP', floor: 0, highPay: 0, dropBelowFloor: false },
  sectors: [],
  companyTiers: { 1: [], 2: [] },
  sources: { aggregators: true, adzuna: true, reed: true, teachingVacancies: false, nhsJobs: false, maxAgeDays: 45 },
  ratings: { glassdoor: true, repvue: false },
  workdaySearches: [],
};

const asList = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : v ? [String(v).trim()] : []);
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

// Fills defaults and coerces types. Never throws; problems go to `warnings`.
export function normaliseProfile(raw = {}) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const warnings = [];
  const roles = (Array.isArray(p.roles) ? p.roles : []).map((r) => (typeof r === 'string' ? { title: r } : r)).filter((r) => r && r.title).map((r) => ({
    title: String(r.title).trim(),
    synonyms: asList(r.synonyms),
  }));
  if (!roles.length) warnings.push('profile.roles is empty: no role can match');
  const locations = (Array.isArray(p.locations) ? p.locations : []).filter((l) => l && l.name).map((l, i) => ({
    name: String(l.name).trim(),
    match: asList(l.match).length ? asList(l.match) : [String(l.name).trim()],
    priority: Number.isFinite(Number(l.priority)) ? Math.max(1, Math.round(Number(l.priority))) : i + 1,
  }));
  const remoteIn = p.remote === false ? { accept: false } : p.remote === true ? {} : p.remote || {};
  const remote = {
    accept: remoteIn.accept !== false,
    only: remoteIn.only === true,
    priority: Number.isFinite(Number(remoteIn.priority)) ? Math.max(1, Math.round(Number(remoteIn.priority))) : DEFAULTS.remote.priority,
    regions: asList(remoteIn.regions).length ? asList(remoteIn.regions).map((s) => s.toLowerCase()) : DEFAULTS.remote.regions,
  };
  if (!locations.length && !remote.accept) warnings.push('no locations and remote is off: no role can match');
  const payIn = p.pay || {};
  const pay = {
    currency: /^[A-Z]{3}$/.test(String(payIn.currency || '').toUpperCase()) ? String(payIn.currency).toUpperCase() : DEFAULTS.pay.currency,
    floor: Math.max(0, Number(payIn.floor) || 0),
    highPay: Math.max(0, Number(payIn.highPay) || 0),
    dropBelowFloor: payIn.dropBelowFloor === true,
  };
  if (pay.highPay && pay.floor && pay.highPay < pay.floor) warnings.push('pay.highPay is below pay.floor');
  const sectors = (Array.isArray(p.sectors) ? p.sectors : []).filter((s) => s && s.name).map((s) => ({
    name: String(s.name).trim(),
    match: asList(s.match).length ? asList(s.match) : [String(s.name).trim()],
    points: Math.max(0, Math.min(15, Number.isFinite(Number(s.points)) ? Number(s.points) : 10)),
    extraTitles: asList(s.extraTitles),
  }));
  const kw = p.keywords || {};
  const sen = p.seniority || {};
  const tiers = p.companyTiers || {};
  const sources = { ...DEFAULTS.sources, ...(p.sources || {}) };
  sources.maxAgeDays = Math.max(7, Number(sources.maxAgeDays) || DEFAULTS.sources.maxAgeDays);
  return {
    profile: {
      version: 1,
      boardTitle: String(p.boardTitle || DEFAULTS.boardTitle).slice(0, 60),
      roles,
      adjacentTitles: asList(p.adjacentTitles),
      titleExclude: p.titleExclude === undefined ? DEFAULTS.titleExclude : asList(p.titleExclude),
      seniority: { prefer: asList(sen.prefer), avoid: asList(sen.avoid) },
      keywords: {
        mustHave: asList(kw.mustHave),
        nice: asList(kw.nice),
        exclude: kw.exclude === undefined ? DEFAULTS.keywords.exclude : asList(kw.exclude),
      },
      languages: asList(p.languages).length ? asList(p.languages).map((s) => s.toLowerCase()) : ['english'],
      homeCountry: String(p.homeCountry || DEFAULTS.homeCountry),
      locations,
      remote,
      hybrid: p.hybrid !== false,
      otherLocations: pick(p.otherLocations, ['drop', 'low'], DEFAULTS.otherLocations),
      travel: pick(p.travel, ['none', 'some', 'lots'], DEFAULTS.travel),
      drives: p.drives !== false,
      hours: pick(p.hours, ['full-time', 'part-time', 'either'], DEFAULTS.hours),
      temporary: pick(p.temporary, ['ok', 'no'], DEFAULTS.temporary),
      pay,
      sectors,
      companyTiers: { 1: asList(tiers[1] ?? tiers['1']), 2: asList(tiers[2] ?? tiers['2']) },
      sources,
      ratings: { glassdoor: p.ratings?.glassdoor !== false, repvue: p.ratings?.repvue === true },
      workdaySearches: asList(p.workdaySearches),
    },
    warnings,
  };
}

// profile.json when present, else profile.example.json (so tests and a fresh clone still run).
export function loadProfile({ root = ROOT, file = process.env.PROFILE_FILE } = {}) {
  const candidates = file ? [file] : [join(root, 'profile.json'), join(root, 'profile.example.json')];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const { profile, warnings } = normaliseProfile(raw);
    return { profile, warnings, path, isExample: /profile\.example\.json$/.test(path) };
  }
  throw new Error('No profile.json or profile.example.json found');
}

// ---- Matchers built from a profile ------------------------------------------
// Search terms for boards that need a query (Workday, keyed job boards): role titles first, then synonyms.
export function searchTerms(profile, max = 8) {
  const terms = profile.workdaySearches.length ? profile.workdaySearches : profile.roles.flatMap((r) => [r.title, ...r.synonyms]);
  return [...new Set(terms.map((t) => t.toLowerCase()))].slice(0, max);
}

export function buildMatchers(profile) {
  const primary = profile.roles.map((r) => r.title);
  const synonyms = profile.roles.flatMap((r) => r.synonyms);
  const isPrimary = anyPhrase(primary, { gap: 2 });
  const isSynonym = anyPhrase(synonyms, { gap: 2 });
  const isAdjacent = anyPhrase(profile.adjacentTitles, { gap: 2 });
  const excluded = anyPhrase([...profile.titleExclude, ...profile.seniority.avoid]);
  const preferred = anyPhrase(profile.seniority.prefer);
  const sectorTitles = profile.sectors.map((s) => ({ name: s.name, test: anyPhrase(s.extraTitles, { gap: 2 }) }));
  const futureCohort = (t) => /\b20\d\d\s*(graduates?|intake|cohort)\b|\bclass of 20\d\d\b/i.test(t);

  // Title tier: primary | synonym | sector (an extra title for one sector) | adjacent (kept only with high pay) | null.
  function titleTier(title = '', sector = null) {
    const t = String(title).replace(/\s+/g, ' ').trim();
    if (!t || futureCohort(t) || excluded(t)) return null;
    if (isPrimary(t)) return 'primary';
    if (isSynonym(t)) return 'synonym';
    const st = sectorTitles.find((s) => s.test(t));
    if (st && (sector === null || sector === st.name)) return 'sector';
    if (isAdjacent(t)) return 'adjacent';
    return null;
  }
  // Wide match used by adapters before any detail fetch: anything a later step might keep.
  const titleMatch = (title) => titleTier(title) !== null;
  return { titleTier, titleMatch, preferred, excluded };
}
