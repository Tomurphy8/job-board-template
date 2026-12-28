#!/usr/bin/env node
// Daily scan. Reads profile.json (what to look for) and companies.json (where to look), checks every board,
// keeps the roles that fit, scores them and writes data/jobs.json for the site.
// Usage: node scraper/run.mjs [--explain] [--only=greenhouse,Remotive,Teaching Vacancies] [--no-watchlist]
//   --explain  prints every kept and rejected role with the reason (use it to tune profile.json)
//   --only     runs one ATS, one board name, "aggregators" or "public" (a partial run leaves the history files alone)
// Without profile.json or companies.json the scan uses the .example.json files, so a fresh copy still runs.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pool } from './lib/http.mjs';
import { loadProfile, buildMatchers, searchTerms, countPhrases, ROOT } from './lib/profile.mjs';
import { buildLocationRules, jobSignals, needsOtherLanguage, isNonEnglish } from './lib/location.mjs';
import { payFields } from './lib/pay.mjs';
import { buildSectorRules, OTHER } from './lib/sector.mjs';
import { scoreJob } from './lib/score.mjs';
import { hashId, normCompany, normTitle, snippet, dedash } from './lib/text.mjs';
import { applyHistory, updateLedger, newCounts, updateHealth } from './lib/history.mjs';
import { runWatchlist } from './watchlist.mjs';
import { validateShape, companyKey, ATS_NAMES } from './lib/companies.mjs';
import { fetchGreenhouse } from './adapters/greenhouse.mjs';
import { fetchLever } from './adapters/lever.mjs';
import { fetchAshby } from './adapters/ashby.mjs';
import { fetchWorkable } from './adapters/workable.mjs';
import { fetchSmartRecruiters } from './adapters/smartrecruiters.mjs';
import { fetchRecruitee } from './adapters/recruitee.mjs';
import { fetchPersonio } from './adapters/personio.mjs';
import { fetchWorkday } from './adapters/workday.mjs';
import { fetchTeamtailor } from './adapters/teamtailor.mjs';
import { fetchPinpoint } from './adapters/pinpoint.mjs';
import { fetchBamboohr } from './adapters/bamboohr.mjs';
import { fetchHibob } from './adapters/hibob.mjs';
import { fetchRippling } from './adapters/rippling.mjs';
import { fetchGem } from './adapters/gem.mjs';
import { fetchBreezy } from './adapters/breezy.mjs';
import { fetchRss } from './adapters/rss.mjs';
import { AGGREGATORS } from './adapters/aggregators.mjs';
import { PUBLIC_UK } from './adapters/public-uk.mjs';

const OUT = join(ROOT, 'data', 'jobs.json');
const LEDGER = join(ROOT, 'data', 'seen.json');
const HEALTH = join(ROOT, 'data', 'board-health.json');
const CONCURRENCY = 10;

export const ATS = {
  greenhouse: { label: 'Greenhouse', fetch: fetchGreenhouse },
  lever: { label: 'Lever', fetch: fetchLever },
  ashby: { label: 'Ashby', fetch: fetchAshby },
  workable: { label: 'Workable', fetch: fetchWorkable },
  smartrecruiters: { label: 'SmartRecruiters', fetch: fetchSmartRecruiters },
  recruitee: { label: 'Recruitee', fetch: fetchRecruitee },
  personio: { label: 'Personio', fetch: fetchPersonio },
  workday: { label: 'Workday', fetch: fetchWorkday },
  teamtailor: { label: 'Teamtailor', fetch: fetchTeamtailor },
  pinpoint: { label: 'Pinpoint', fetch: fetchPinpoint },
  bamboohr: { label: 'BambooHR', fetch: fetchBamboohr },
  hibob: { label: 'HiBob', fetch: fetchHibob },
  rippling: { label: 'Rippling', fetch: fetchRippling },
  gem: { label: 'Gem', fetch: fetchGem },
  breezy: { label: 'Breezy', fetch: fetchBreezy },
  rss: { label: 'Feed', fetch: fetchRss },
};

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}

export { companyKey, ATS_NAMES };

// companies.json when present, else companies.example.json. Entries that fail the shape check are skipped
// and listed in `invalid`, so a bad host or slug never reaches a fetch.
export async function loadCompanies(root = ROOT) {
  const full = join(root, 'companies.json');
  const file = existsSync(full) ? full : join(root, 'companies.example.json');
  const raw = await readJson(file, []);
  const list = Array.isArray(raw) ? raw : raw?.companies || [];
  const valid = [];
  const invalid = [];
  const seen = new Set();
  for (const c0 of list) {
    const c = c0 && typeof c0 === 'object' ? { ...c0, ats: String(c0.ats || '').toLowerCase() } : c0;
    const errs = validateShape(c);
    if (errs.length || !ATS[c.ats]) { invalid.push({ name: c?.name || '(no name)', errors: errs }); continue; }
    const key = companyKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push(c);
  }
  return { companies: valid, invalid, file };
}

// Some boards send UTF-8 bytes decoded as Latin-1; repair or drop the debris.
function cleanText(s) {
  let t = String(s || '');
  if (/[Â-ô][\u0080-¿]/.test(t)) {
    const fixed = Buffer.from(t, 'latin1').toString('utf8');
    t = fixed.includes('�') ? t.replace(/[Â-ô][\u0080-¿]*/g, '') : fixed;
  }
  return t.replace(/[\u0080-\u009f�]/g, '').replace(/\s+/g, ' ').trim();
}

// Everything the filters need, built once from the profile.
export function buildContext(profile) {
  const matchers = buildMatchers(profile);
  const tier1 = new Set(profile.companyTiers[1].map(normCompany));
  const tier2 = new Set(profile.companyTiers[2].map(normCompany));
  return {
    profile,
    ...matchers,
    classifyLocation: buildLocationRules(profile),
    sectors: buildSectorRules(profile),
    terms: searchTerms(profile),
    places: profile.locations.slice().sort((a, b) => a.priority - b.priority).map((l) => l.name),
    tierOf: (raw, company) => (Number(raw.companyTier) === 1 || tier1.has(normCompany(company)) ? 1 : Number(raw.companyTier) === 2 || tier2.has(normCompany(company)) ? 2 : 0),
  };
}

const AGENCY_RE = /\b(recruit\w*|staffing|headhunt\w*|search partners|executive search|personnel|resourcing|talent solutions)\b/i;

// One raw row to a job, or null with a reason (pushed to ctx.rejects when given).
export function processJob(raw, ctx, now = Date.now(), sectorOf = () => null) {
  const { profile } = ctx;
  const reject = (reason) => {
    ctx.rejects?.push(`${reason.padEnd(10)} | ${String(raw.source).slice(0, 18).padEnd(18)} | ${String(raw.title).slice(0, 60).padEnd(60)} | ${String(raw.company).slice(0, 22).padEnd(22)} | ${String(raw.location).slice(0, 50)}`);
    return null;
  };
  const title = dedash(cleanText(raw.title));
  const company = dedash(cleanText(raw.company));
  if (!title || !company || !raw.url) return reject('incomplete');
  if (raw.sourceType === 'aggregator' && AGENCY_RE.test(company)) return reject('agency');
  const description = String(raw.description || '');
  const sector = ctx.sectors.tagSector({ companySector: raw.companySector || (raw.sourceType === 'aggregator' ? null : sectorOf(company)), company, description, tags: raw.tags });
  const pay = payFields(raw, description, profile.pay);
  const titleTier = ctx.titleTier(title, sector);
  if (!titleTier) return reject('title');
  if (titleTier === 'adjacent' && !pay.highPay) return reject('title');
  if (needsOtherLanguage(title, description, profile.languages)) return reject('language');
  if (isNonEnglish(description)) return reject('nonEnglish');
  const text = `${title} ${description}`;
  if (countPhrases(profile.keywords.exclude, text).length) return reject('excluded');
  if (profile.keywords.mustHave.length && !countPhrases(profile.keywords.mustHave, text).length) return reject('mustHave');
  const loc = ctx.classifyLocation({ location: raw.location, remote: raw.remote, workplace: raw.workplace, description, title });
  if (!loc) return reject('location');
  if (pay.belowFloor && profile.pay.dropBelowFloor) return reject('pay');
  const age = raw.postedAt ? (now - Date.parse(raw.postedAt)) / 864e5 : 0;
  if (raw.sourceType === 'aggregator' && age > profile.sources.maxAgeDays) return reject('stale');
  if (raw.closesAt && Date.parse(raw.closesAt) < now) return reject('closed');

  const signals = jobSignals({ title, description, employmentType: raw.employmentType });
  const tier = ctx.tierOf(raw, company);
  const scored = scoreJob({
    titleTier, loc, sector, sectorPoints: ctx.sectors.pointsOf(sector), description, title, postedAt: raw.postedAt, pay, signals, tier,
    aggregator: raw.sourceType === 'aggregator', preferred: ctx.preferred(title),
  }, profile, { now });
  return {
    id: hashId(raw.source, raw.externalId),
    title,
    company,
    ...(raw.companyDomain ? { companyDomain: raw.companyDomain } : {}),
    location: dedash(String(raw.location || '').replace(/\s+/g, ' ').trim()) || (loc.workMode === 'remote' ? 'Remote' : ''),
    workMode: loc.workMode,
    locName: loc.name,
    locPriority: loc.priority,
    remoteScope: loc.remoteScope,
    sector,
    titleTier,
    tier,
    hours: signals.hours,
    temporary: signals.temporary,
    travelHeavy: signals.travelHeavy,
    needsDriving: signals.needsDriving,
    url: raw.url,
    applyUrl: raw.applyUrl || raw.url,
    ats: raw.ats,
    source: raw.source,
    sourceType: raw.sourceType,
    postedAt: raw.postedAt || null,
    closesAt: raw.closesAt || null,
    firstSeen: null,
    salary: pay.salary ? dedash(pay.salary) : null,
    payMax: pay.payMax,
    payCurrency: pay.payCurrency,
    payMaxUsd: pay.payMaxUsd,
    // The pay floor and the high-pay line stay private: only the neutral flag is published.
    highPay: pay.highPay,
    descriptionSnippet: snippet(description, 600),
    keywords: scored.keywords,
    score: scored.score,
    scoreReasons: scored.scoreReasons,
    _key: `${normCompany(company)}|${normTitle(title)}`,
    _companyKey: raw._companyKey,
  };
}

// Company boards and public boards are primary listings; job-board copies rank below them.
const RANK = { ats: 3, public: 3, aggregator: 1 };

// Dedupe on company + title: a primary listing beats a job-board copy; then the higher score wins.
export function dedupe(processed) {
  const byKey = new Map();
  for (const j of processed) {
    const cur = byKey.get(j._key);
    if (!cur) { byKey.set(j._key, j); continue; }
    const better = RANK[j.sourceType] > RANK[cur.sourceType] || (RANK[j.sourceType] === RANK[cur.sourceType] && j.score > cur.score);
    if (better) byKey.set(j._key, j);
  }
  return byKey;
}

// Board settings the site reads: the title, filter labels and which ratings to show.
export function boardMeta(profile) {
  const locs = profile.locations.slice().sort((a, b) => a.priority - b.priority).map((l) => ({ name: l.name, priority: l.priority }));
  if (profile.remote.accept) locs.push({ name: 'Remote', priority: profile.remote.priority });
  if (profile.otherLocations === 'low') locs.push({ name: 'Elsewhere', priority: 9 });
  // The site is unlisted, not locked, so this holds only what the filters need: no pay floor, no contact details.
  return {
    title: profile.boardTitle,
    sectors: [...profile.sectors.map((s) => s.name), OTHER],
    locations: locs.sort((a, b) => a.priority - b.priority),
    ratings: profile.ratings,
  };
}

const args = process.argv.slice(2);
const EXPLAIN = args.includes('--explain');
const NO_WATCH = args.includes('--no-watchlist');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).toLowerCase().split(',').filter(Boolean);
const wanted = (...names) => !ONLY.length || names.some((n) => ONLY.includes(String(n).toLowerCase()));

async function main() {
  const started = Date.now();
  const now = started;
  const nowIso = new Date(now).toISOString();
  const { profile, warnings, path: profilePath, isExample } = loadProfile();
  console.log(`profile: ${profilePath.replace(`${ROOT}/`, '')}${isExample ? ' (example: copy it to profile.json and edit it)' : ''}`);
  for (const w of warnings) console.warn(`profile warning: ${w}`);
  const ctx = buildContext(profile);
  if (EXPLAIN) ctx.rejects = [];

  const previous = await readJson(OUT, { jobs: [] });
  const ledger = await readJson(LEDGER, {});
  const prevHealth = await readJson(HEALTH, {});
  const keyOf = (j) => `${normCompany(j.company)}|${normTitle(j.title)}`;

  const { companies: allCompanies, invalid, file } = await loadCompanies();
  console.log(`companies: ${allCompanies.length} from ${file.replace(`${ROOT}/`, '')}`);
  for (const bad of invalid) console.warn(`skipped invalid entry ${bad.name}: ${bad.errors.join(', ')}`);
  const companies = allCompanies.filter((c) => wanted(c.ats, ATS[c.ats].label));
  const env = process.env;
  const adapterCtx = { titleMatch: ctx.titleMatch, searches: ctx.terms, terms: ctx.terms, places: ctx.places, profile, env };
  const useAggregators = profile.sources.aggregators !== false;

  const tasks = [
    ...companies.map((c) => ({
      label: ATS[c.ats].label,
      name: `${ATS[c.ats].label}: ${c.name}`,
      companyKey: companyKey(c),
      run: async () => (await ATS[c.ats].fetch(c, adapterCtx)).map((j) => ({
        ...j,
        company: c.name || j.company,
        companySector: c.sector || j.companySector,
        companyTier: c.tier,
        companyDomain: c.domain ? String(c.domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '') : undefined,
        ats: c.ats,
        source: c.ats === 'rss' ? c.name : ATS[c.ats].label,
        sourceType: 'ats',
        _companyKey: companyKey(c),
      })),
    })),
    ...PUBLIC_UK.filter((p) => wanted(p.name, 'public')).map((p) => ({
      label: p.name,
      name: p.name,
      companyKey: `public:${p.name}`,
      run: async () => {
        const rows = await p.run(adapterCtx);
        if (rows === null) return null; // switched off in profile.sources
        return rows.map((j) => ({ ...j, ats: 'public', source: p.name, sourceType: 'public', _companyKey: `public:${p.name}` }));
      },
    })),
    ...AGGREGATORS.filter((a) => useAggregators && (!a.remoteOnly || profile.remote.accept) && wanted(a.name, 'aggregators')).map((a) => ({
      label: a.name,
      name: a.name,
      companyKey: `agg:${a.name}`,
      run: async () => {
        const rows = await a.run(adapterCtx);
        if (rows === null) return null; // keyed source without credentials
        return rows.map((j) => ({ ...j, ats: 'aggregator', source: a.name, sourceType: 'aggregator', _companyKey: `agg:${a.name}` }));
      },
    })),
  ];

  const watchP = NO_WATCH || ONLY.length ? Promise.resolve(null) : runWatchlist({ now }).catch((e) => { console.error(`watchlist: ${e.message}`); return null; });
  const results = await pool(tasks, CONCURRENCY, (t) => t.run());

  const okLabels = new Set();
  const failed = [];
  const failedKeys = new Set();
  const okKeys = [];
  const rawCount = {};
  const raws = [];
  results.forEach((r, i) => {
    const t = tasks[i];
    if (r.ok) {
      if (r.value === null) return;
      okLabels.add(t.label);
      okKeys.push(t.companyKey);
      rawCount[t.label] = (rawCount[t.label] || 0) + r.value.length;
      raws.push(...r.value);
    } else {
      failed.push({ name: t.name, key: t.companyKey, error: String(r.error?.message || r.error).slice(0, 200) });
      failedKeys.add(t.companyKey);
    }
  });

  // Company sectors: companies.json first, then the sector any primary row of the company got this run.
  const known = new Map(allCompanies.filter((c) => c.sector).map((c) => [normCompany(c.name), c.sector]));
  const seen = new Map();
  for (const r of raws) {
    const k = normCompany(r.company);
    if (known.has(k) || r.sourceType === 'aggregator') continue;
    const s = ctx.sectors.tagSector({ companySector: r.companySector, company: r.company, description: r.description, tags: r.tags });
    if (s !== OTHER && !seen.has(k)) seen.set(k, s);
  }
  const sectorOf = (company) => known.get(normCompany(company)) || seen.get(normCompany(company)) || null;
  const processed = raws.map((r) => processJob(r, ctx, now, sectorOf)).filter(Boolean);
  const byKey = dedupe(processed);
  let jobs = [...byKey.values()];

  // Carry forward jobs from boards that failed this run, if they are still recent.
  const carried = (previous.jobs || []).filter((j) => {
    const fromFailed = j._companyKey ? failedKeys.has(j._companyKey) : false;
    return fromFailed && !byKey.has(keyOf(j)) && now - Date.parse(j.firstSeen) <= profile.sources.maxAgeDays * 864e5;
  });
  jobs.push(...carried.map((j) => ({ ...j, _key: keyOf(j), _carried: true })));

  applyHistory(jobs, { previousJobs: previous.jobs || [], ledger, now, keyOf });
  jobs.sort((a, b) => b.score - a.score || Date.parse(b.postedAt || b.firstSeen) - Date.parse(a.postedAt || a.firstSeen));
  jobs = jobs.map(({ _key, _carried, ...rest }) => rest);

  const bySource = {};
  const bySector = {};
  const byLocation = {};
  for (const j of jobs) {
    bySource[j.source] = (bySource[j.source] || 0) + 1;
    bySector[j.sector] = (bySector[j.sector] || 0) + 1;
    byLocation[j.locName] = (byLocation[j.locName] || 0) + 1;
  }
  const { newToday, new7d } = newCounts(jobs, now);
  const newThisRun = jobs.filter((j) => j.firstSeen === nowIso).length;

  if (!okLabels.size) {
    console.error('No source succeeded; keeping the previous jobs.json.');
    process.exit(1);
  }

  const watchItems = await watchP;
  const watchlist = watchItems ?? previous.watchlist ?? [];

  const out = {
    generatedAt: nowIso,
    board: boardMeta(profile),
    sourcesOk: [...okLabels].sort(),
    sourcesFailed: failed,
    stats: { total: jobs.length, highPay: jobs.filter((j) => j.highPay).length, newToday, new7d, newThisRun, boardsChecked: companies.length, bySource, bySector, byLocation, watchlistChanged: watchlist.filter((w) => w.status === 'changed').length },
    watchlist,
    jobs,
  };
  await mkdir(dirname(OUT), { recursive: true });
  const tmp = `${OUT}.tmp`;
  await writeFile(tmp, `${JSON.stringify(out, null, 1)}\n`);
  await rename(tmp, OUT);
  // A partial run (--only) sees a slice of the boards, so it leaves the ledger and health file alone.
  if (!ONLY.length) {
    await writeFile(LEDGER, `${JSON.stringify(updateLedger(ledger, jobs, { now, keyOf }), null, 0).replace(/\},"/g, '},\n"')}\n`);
    await writeFile(HEALTH, `${JSON.stringify(updateHealth(prevHealth, { ok: okKeys, failed, known: new Set(tasks.map((t) => t.companyKey)) }, now), null, 1)}\n`);
  }

  if (EXPLAIN) {
    console.log('\n--- rejected (reason | source | title | company | location) ---');
    for (const line of ctx.rejects.sort()) console.log(line);
    console.log('\n--- kept (score | source | title | company | area/mode | sector | location) ---');
    for (const j of jobs) console.log(`${String(j.score).padStart(3)} | ${j.source.slice(0, 18).padEnd(18)} | ${j.title.slice(0, 54).padEnd(54)} | ${j.company.slice(0, 22).padEnd(22)} | ${`${j.locName}/${j.workMode}`.slice(0, 22).padEnd(22)} | ${j.sector.slice(0, 16).padEnd(16)} | ${j.location.slice(0, 40)}`);
  }
  console.log(`\nraw matches by source: ${JSON.stringify(rawCount)}`);
  console.log(`kept by source: ${JSON.stringify(bySource)}`);
  console.log(`kept by area: ${JSON.stringify(byLocation)} by sector: ${JSON.stringify(bySector)}`);
  console.log(`high pay: ${out.stats.highPay}`);
  console.log(`failed: ${failed.length}${failed.length ? `\n  ${failed.map((f) => `${f.name}: ${f.error}`).join('\n  ')}` : ''}`);
  console.log(`carried forward: ${carried.length}`);
  console.log(`watchlist: ${watchlist.length} pages, ${out.stats.watchlistChanged} changed`);
  console.log(`wrote ${jobs.length} jobs (${newThisRun} new this run, ${newToday} in 24h, ${new7d} in 7 days) in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
