#!/usr/bin/env node
// Finds and verifies job boards for candidate employers, then (with --merge) adds them to companies.json.
// Node 22, no dependencies.
//
// Usage: node scraper/discover-companies.mjs --in=<file> [--merge] [--report=<file>] [--concurrency=12]
//          [--local-only] [--no-sniff] [--no-guess]
//   --in          candidates: a JSON array of { name, domain, sector } or a text file of
//                 "Name|domain|Sector" lines (sector is free text, for example "Healthcare").
//                 Lines starting with # are skipped.
//   --merge       append verified boards to companies.json (skips names and boards already there)
//   --local-only  keep a board only when it lists a role in a location profile.json accepts today
// "matching" in the output counts roles whose title and location fit profile.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverBoard, normName } from './lib/discover.mjs';
import { pool } from './lib/http.mjs';
import { loadProfile, ROOT } from './lib/profile.mjs';
import { relevanceFor } from './verify-companies.mjs';
import { companyKey } from './run.mjs';

const FILE = path.join(ROOT, 'companies.json');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/, '').split('='); return [k, v.length ? v.join('=') : true]; }));

export function parseCandidates(text) {
  const t = text.trim();
  if (t.startsWith('[')) return JSON.parse(t);
  return t.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [name, domain, sector] = l.split('|').map((s) => s?.trim());
    return { name, domain: domain || undefined, ...(sector ? { sector } : {}) };
  }).filter((c) => c.name);
}

async function main() {
  if (!args.in) { console.error('usage: node scraper/discover-companies.mjs --in=<file> [--merge]'); process.exit(2); }
  const { profile } = loadProfile();
  const relevance = relevanceFor(profile);
  let cands = parseCandidates(fs.readFileSync(path.resolve(String(args.in)), 'utf8'));

  const companies = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];
  const haveNames = new Set(companies.map((c) => normName(c.name)));
  const haveBoards = new Set(companies.map(companyKey));
  const seen = new Set();
  cands = cands.filter((c) => {
    const n = normName(c.name);
    if (!n || haveNames.has(n) || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
  console.error(`candidates to check: ${cands.length}`);

  let done = 0;
  const results = await pool(cands, Number(args.concurrency) || 12, async (c) => {
    const r = await discoverBoard(c, { sniff: !args['no-sniff'], guess: !args['no-guess'], relevance });
    done++;
    if (!args.quiet) process.stderr.write(`${String(done).padStart(4)}/${cands.length} ${r.ok ? 'ok  ' : 'miss'} ${c.name}${r.ok ? ` ${r.entry.ats}:${r.entry.slug} jobs=${r.jobs} local=${r.localJobs} matching=${r.matching} via=${r.via}` : r.unsupported?.length ? ` (unsupported ATS: ${r.unsupported.join(', ')})` : ''}\n`);
    return { cand: c, ...r };
  });
  const rows = results.map((r) => (r.ok ? r.value : { cand: null, ok: false, error: String(r.error) }));

  const found = rows.filter((r) => r.ok);
  const kept = [];
  const dropped = [];
  for (const r of found) {
    const key = companyKey(r.entry);
    if (haveBoards.has(key)) { dropped.push({ ...r, why: 'board already listed' }); continue; }
    if (args['local-only'] && !r.localJobs) { dropped.push({ ...r, why: 'no roles in your locations today' }); continue; }
    if (!r.jobs && !r.named) { dropped.push({ ...r, why: 'empty board without a name check' }); continue; }
    haveBoards.add(key);
    kept.push(r);
  }
  const unsupported = {};
  for (const r of rows.filter((x) => !x.ok)) for (const u of r.unsupported || []) unsupported[u] = (unsupported[u] || 0) + 1;

  const byAts = {};
  for (const r of kept) byAts[r.entry.ats] = (byAts[r.entry.ats] || 0) + 1;
  console.log(`\nchecked ${rows.length}  found ${found.length}  kept ${kept.length}  dropped ${dropped.length}`);
  console.log('kept by ATS:', byAts);
  console.log('kept with a matching role today:', kept.filter((r) => r.matching > 0).length);
  if (Object.keys(unsupported).length) console.log('misses on an unsupported ATS:', unsupported);

  if (args.report) {
    fs.writeFileSync(path.resolve(String(args.report)), JSON.stringify({
      checkedAt: new Date().toISOString(),
      kept: kept.map((r) => ({ ...r.entry, jobs: r.jobs, localJobs: r.localJobs, matching: r.matching, via: r.via, board: r.board })),
      dropped: dropped.map((r) => ({ ...r.entry, why: r.why, jobs: r.jobs, localJobs: r.localJobs })),
      missed: rows.filter((r) => !r.ok).map((r) => ({ name: r.cand?.name, domain: r.cand?.domain, unsupported: r.unsupported })),
    }, null, 2));
  }
  if (args.merge && kept.length) {
    const next = [...companies, ...kept.map((r) => r.entry)].sort((a, b) => a.name.localeCompare(b.name));
    fs.writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`merged: companies.json now has ${next.length} entries (+${kept.length})`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e); process.exit(1); });
