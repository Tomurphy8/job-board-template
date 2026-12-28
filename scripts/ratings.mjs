#!/usr/bin/env node
// Optional monthly refresh helper for data/company-ratings.json. RepVue, Glassdoor and the other rating sites ban
// automated access, so this script never fetches them: it lists what is due, prints search links, and writes the
// values you read.
//
//   node scripts/ratings.mjs due [--days=31] [--top=60]   companies to check (missing or older than --days)
//   node scripts/ratings.mjs set "Example Ltd" glassdoor.rating=3.9 glassdoor.reviews=181 glassdoor.source=https://... [--type=page] [--alias="Example"]
//   node scripts/ratings.mjs check                         validates the file (exit code 1 on problems)
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indexRatings, findRatings, searchLinks, validateRatings } from '../site/js/ratings.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'company-ratings.json');
const DAY = 864e5;

// The companies worth rating: the top N by live roles plus every company with a high-pay role.
// Job-board rows are left out, as in the build (their company names collide).
export function ratingTargets(jobs = [], top = 60) {
  const count = new Map();
  const highPay = new Set();
  for (const j of jobs) {
    if (!j?.company || j.sourceType === 'aggregator') continue;
    count.set(j.company, (count.get(j.company) || 0) + 1);
    if (j.highPay) highPay.add(j.company);
  }
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const names = new Set([...ranked.slice(0, top).map(([n]) => n), ...highPay]);
  return [...names].map((name) => ({ name, roles: count.get(name), highPay: highPay.has(name) }));
}

export function dueTargets(file, jobs, { days = 31, top = 60, now = Date.now() } = {}) {
  const index = indexRatings(file);
  return ratingTargets(jobs, top).map((t) => {
    const e = findRatings(index, t.name);
    const dates = [e?.repvue?.checked, e?.glassdoor?.checked].filter(Boolean).sort();
    const oldest = dates.length ? Date.parse(`${dates[0]}T00:00:00Z`) : null;
    const status = !e ? 'missing' : !dates.length ? 'no checked date' : now - oldest > days * DAY ? `checked ${dates[0]}` : null;
    return status ? { ...t, status } : null;
  }).filter(Boolean);
}

const NUMERIC = new Set(['score', 'quotaAttainment', 'overall', 'cultureLeadership', 'baseUsd', 'oteUsd', 'rating', 'ceoApproval', 'reviews']);

// Applies "source.key=value" pairs to the named company (creating it when new) and stamps today's date.
export function applySet(file, company, pairs, { type = 'reported', alias = null, today = new Date().toISOString().slice(0, 10) } = {}) {
  const next = { ...file, companies: [...(file.companies || [])] };
  let entry = findRatings(indexRatings(next), company);
  if (!entry) {
    entry = { name: company, note: '' };
    next.companies.push(entry);
  }
  const idx = next.companies.indexOf(entry);
  const e = JSON.parse(JSON.stringify(entry));
  if (alias && !(e.aliases || []).includes(alias)) e.aliases = [...(e.aliases || []), alias];
  for (const pair of pairs) {
    const m = String(pair).match(/^(repvue|glassdoor)\.(\w+)=(.*)$/);
    if (!m) throw new Error(`Not a source.key=value pair: ${pair}`);
    const [, src, key, raw] = m;
    e[src] ||= {};
    if (NUMERIC.has(key)) e[src][key] = raw === '' || raw === 'null' ? null : Number(raw.replace(/[%,]/g, ''));
    else if (['url', 'source'].includes(key)) e[src][key] = raw;
    else throw new Error(`Unknown field ${src}.${key}`);
    e[src].type = type;
    e[src].checked = today;
    e[src].url ||= e[src].source;
    e[src].source ||= e[src].url;
  }
  next.companies[idx] = e;
  next.companies.sort((a, b) => a.name.localeCompare(b.name, 'en-GB', { sensitivity: 'base' }));
  next.updated = today;
  return next;
}

async function main(argv) {
  const [cmd = 'due', ...rest] = argv;
  const flags = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => { const [k, ...v] = a.slice(2).split('='); return [k, v.join('=') || true]; }));
  const args = rest.filter((a) => !a.startsWith('--'));
  let file;
  try { file = JSON.parse(await readFile(FILE, 'utf8')); } catch { file = { updated: null, companies: [] }; }
  if (cmd === 'check') {
    const errs = validateRatings(file);
    for (const e of errs) console.error(e);
    console.log(errs.length ? `${errs.length} problems` : `ok: ${file.companies.length} companies`);
    process.exit(errs.length ? 1 : 0);
  }
  if (cmd === 'due') {
    const jobs = JSON.parse(await readFile(join(ROOT, 'data', 'jobs.json'), 'utf8')).jobs || [];
    const due = dueTargets(file, jobs, { days: Number(flags.days) || 31, top: Number(flags.top) || 60 });
    for (const d of due) {
      const s = searchLinks(d.name);
      console.log(`${d.name} (${d.roles} roles${d.highPay ? ', high pay' : ''}): ${d.status}\n  ${s.repvue}\n  ${s.glassdoor}`);
    }
    console.log(`${due.length} companies due`);
    return;
  }
  if (cmd === 'set') {
    const [company, ...pairs] = args;
    if (!company || !pairs.length) throw new Error('Usage: set "<Company>" source.key=value ...');
    const next = applySet(file, company, pairs, { type: flags.type === 'page' ? 'page' : 'reported', alias: typeof flags.alias === 'string' ? flags.alias : null });
    const errs = validateRatings(next);
    if (errs.length) throw new Error(errs.join('\n'));
    await writeFile(FILE, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`saved ${company}`);
    return;
  }
  throw new Error(`Unknown command ${cmd}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1); });
}
