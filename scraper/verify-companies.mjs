#!/usr/bin/env node
// Checks every board in companies.json: does it answer, how many jobs does it list, and how many of
// them fit profile.json (title and location) today. Node 22, no dependencies.
// Usage: node scraper/verify-companies.mjs [--write] [--heal] [--only=<ats>] [--report=<file>] [--quiet]
//   --write   rewrite companies.json: drop dead boards (and apply --heal fixes)
//   --heal    for each dead board, look for the employer's current board on its website and by slug guesses
//   --only    check one ATS only
//   --report  write a JSON report (per-board status, job count, matching roles)
// Rate limits (429), timeouts and 5xx count as soft failures: the entry is reported and kept.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROBES, discoverBoard } from './lib/discover.mjs';
import { pool } from './lib/http.mjs';
import { loadProfile, buildMatchers, searchTerms, ROOT } from './lib/profile.mjs';
import { buildLocationRules } from './lib/location.mjs';
import { ATS, companyKey } from './run.mjs';

const FILE = path.join(ROOT, 'companies.json');
const HEALTH = path.join(ROOT, 'data', 'board-health.json');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));

// Problems with one companies.json entry, as strings. Empty means the shape is valid.
export function validateShape(c) {
  const errs = [];
  if (!c.name || typeof c.name !== 'string') errs.push('name');
  if (!ATS[c.ats]) errs.push(`ats "${c.ats}"`);
  if (c.ats === 'rss') {
    if (!/^https:\/\//.test(c.url || '')) errs.push('rss needs an https url');
  } else if (c.ats === 'workday') {
    if (!(c.tenant && c.wd && c.site)) errs.push('workday needs tenant, wd, site');
  } else if (!c.slug || typeof c.slug !== 'string') errs.push('slug');
  if (c.sector !== undefined && typeof c.sector !== 'string') errs.push('sector must be text');
  if (c.tier !== undefined && ![1, 2].includes(c.tier)) errs.push('tier must be 1 or 2');
  if (c.region && c.region !== 'eu') errs.push(`region "${c.region}"`);
  // host is a custom ATS careers domain (Teamtailor). Public DNS names only: no IPs, ports, paths or localhost.
  if (c.host !== undefined && !(typeof c.host === 'string' && /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(c.host) && !/(^|\.)localhost$|\.(local|internal)$/i.test(c.host))) errs.push(`host "${c.host}"`);
  return errs;
}

// Title and location tests from the profile, so "matching" means what the daily scan keeps.
export function relevanceFor(profile) {
  const { titleMatch } = buildMatchers(profile);
  const classify = buildLocationRules(profile);
  return {
    title: (t = '') => titleMatch(t),
    location: (loc = '') => classify({ location: loc, remote: /remote/i.test(loc) || null }) !== null,
  };
}

const hardFailure = (msg = '') => /HTTP (30\d|404|410)\b|totalFound 0|not a board|not a .* board|demo board|invalid entry|missing|not an RSS/i.test(msg);

async function checkOne(c, { relevance, terms }) {
  const row = { name: c.name, ats: c.ats, key: companyKey(c), ok: false };
  const shape = validateShape(c);
  if (shape.length) return { ...row, error: `invalid entry: ${shape.join(', ')}` };
  try {
    // The probe proves the board is live and gives the total; the scan's own adapter gives the matching roles.
    const probe = PROBES[c.ats] ? await PROBES[c.ats](c) : null;
    const roles = await ATS[c.ats].fetch(c, { titleMatch: relevance.title, searches: terms });
    const matching = roles.filter((j) => relevance.location(j.location || (j.remote ? 'Remote' : '')));
    return { ...row, ok: true, jobs: probe ? (probe.total ?? probe.jobs.length) : roles.length, board: probe?.board, matching: matching.length, examples: matching.slice(0, 4).map((j) => `${j.title} (${j.location || 'no location'})`) };
  } catch (e) {
    return { ...row, error: String(e.message || e).slice(0, 200) };
  }
}

async function main() {
  const { profile } = loadProfile();
  const relevance = relevanceFor(profile);
  const terms = searchTerms(profile);
  const file = fs.existsSync(FILE) ? FILE : path.join(ROOT, 'companies.example.json');
  const companies = JSON.parse(fs.readFileSync(file, 'utf8'));
  const only = typeof args.only === 'string' ? args.only : null;
  const list = companies.filter((c) => !only || c.ats === only);

  const results = (await pool(list, 8, (c) => checkOne(c, { relevance, terms }))).map((r, i) => (r.ok ? r.value : { name: list[i].name, ats: list[i].ats, ok: false, error: String(r.error) }));
  for (const r of results) if (!args.quiet) console.error(`${r.ok ? 'ok  ' : 'FAIL'} ${String(r.ats).padEnd(15)} ${r.name}${r.ok ? ` jobs=${r.jobs} matching=${r.matching}` : ` ${r.error}`}`);

  const ok = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  const withRoles = ok.filter((r) => r.matching > 0);
  console.log(`\nchecked ${results.length}  ok ${ok.length}  failed ${failed.length}  file ${path.relative(ROOT, file)}`);
  console.log(`boards with a matching role today: ${withRoles.length} (${withRoles.reduce((n, r) => n + r.matching, 0)} roles)`);
  for (const r of withRoles) console.log(`  ${r.name} [${r.ats}]: ${r.examples.join('; ')}`);
  const empty = ok.filter((r) => r.jobs === 0);
  if (empty.length) console.log(`\nlive but empty boards (${empty.length}): ${empty.map((r) => r.name).join(', ')}`);
  if (failed.length) { console.log('\nfailed:'); for (const r of failed) console.log(`  ${r.name} (${r.ats}): ${r.error}`); }

  const health = fs.existsSync(HEALTH) ? JSON.parse(fs.readFileSync(HEALTH, 'utf8')) : {};
  const sick = Object.entries(health).sort(([, a], [, b]) => String(a.since).localeCompare(String(b.since)));
  if (sick.length) {
    console.log(`\nboards failing in the daily scan (${sick.length}):`);
    for (const [k, v] of sick) console.log(`  ${v.name} (${k}) since ${v.since}: ${v.lastError}${v.hard ? ' [dead]' : ''}`);
  }

  const dead = failed.filter((r) => hardFailure(r.error));
  const soft = failed.filter((r) => !hardFailure(r.error));
  if (soft.length) console.log(`\nsoft failures kept (${soft.length}): ${soft.map((r) => `${r.name} (${r.error})`).join(', ')}`);

  const fixes = new Map();
  if (args.heal && dead.length) {
    console.log(`\nhealing ${dead.length} dead boards...`);
    const taken = new Set(companies.map(companyKey));
    for (const r of dead) {
      const c = companies.find((x) => companyKey(x) === r.key);
      if (!c || c.ats === 'rss') continue;
      const found = await discoverBoard({ name: c.name, domain: c.domain, sector: c.sector }, { relevance });
      const key = found.ok && companyKey(found.entry);
      if (found.ok && !taken.has(key)) {
        fixes.set(r.key, { ...c, ...found.entry, sector: c.sector });
        taken.add(key);
        console.log(`  fixed ${c.name}: ${r.key} -> ${key} (${found.via}, ${found.jobs} jobs)`);
      } else {
        console.log(`  no live board for ${c.name}${found.unsupported?.length ? ` (careers page uses ${found.unsupported.join(', ')})` : ''}`);
      }
    }
  }

  if (args.report) fs.writeFileSync(path.resolve(String(args.report)), JSON.stringify({ checkedAt: new Date().toISOString(), results, fixes: [...fixes.values()] }, null, 2));
  if (args.write && (dead.length || fixes.size)) {
    const deadKeys = new Set(dead.map((r) => r.key));
    const kept = companies.flatMap((c) => {
      const k = companyKey(c);
      if (fixes.has(k)) return [fixes.get(k)];
      return deadKeys.has(k) ? [] : [c];
    });
    fs.writeFileSync(FILE, `${JSON.stringify(kept, null, 2)}\n`);
    console.log(`\nwrote ${kept.length} entries (fixed ${fixes.size}, removed ${companies.length - kept.length})`);
  }
  process.exitCode = dead.length && !args.write ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
