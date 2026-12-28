#!/usr/bin/env node
// Static build: copies site/ and data/jobs.json into public/, stamps the deployed host into the userscript,
// and fails on any em-dash or on contact details in the site code.
import { cp, mkdir, rm, readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enrichJobs } from './lib/enrich.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public');

const host = (process.env.SITE_HOST
  || process.env.VERCEL_PROJECT_PRODUCTION_URL
  || process.env.VERCEL_URL
  || 'localhost').replace(/^https?:\/\//, '').replace(/\/.*$/, '');

await rm(OUT, { recursive: true, force: true });
await mkdir(join(OUT, 'data'), { recursive: true });
await cp(join(ROOT, 'site'), OUT, { recursive: true });

const jobsSrc = join(ROOT, 'data', 'jobs.json');
try {
  await stat(jobsSrc);
  const enriched = await enrichJobs(JSON.parse(await readFile(jobsSrc, 'utf8')), ROOT);
  await writeFile(join(OUT, 'data', 'jobs.json'), JSON.stringify(enriched));
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
  const empty = { generatedAt: new Date().toISOString(), board: { title: 'Job board', sectors: [], locations: [], ratings: {} }, sourcesOk: [], sourcesFailed: [], stats: { total: 0, newToday: 0, bySource: {}, bySector: {} }, watchlist: [], jobs: [] };
  await writeFile(join(OUT, 'data', 'jobs.json'), JSON.stringify(empty));
  console.warn('data/jobs.json missing: shipped an empty list (run node scraper/run.mjs first)');
}

const us = join(OUT, 'autofill.user.js');
let stamped = (await readFile(us, 'utf8')).replaceAll('__SITE_HOST__', host);
if (host === 'localhost') {
  // No deployed host: drop the https site match and update URLs rather than ship a placeholder.
  stamped = stamped.split('\n').filter((l) => !/https:\/\/localhost\//.test(l)).join('\n');
}
await writeFile(us, stamped);

async function files(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await files(p)));
    else out.push(p);
  }
  return out;
}
const shipped = await files(OUT);

// Guard: no em-dashes in shipped text files.
const bad = [];
for (const p of shipped) if (/\.(html|css|js|mjs|txt|json|svg)$/.test(p) && (await readFile(p, 'utf8')).includes('\u2014')) bad.push(relative(OUT, p));
if (bad.length) {
  console.error(`Em-dash found in: ${bad.join(', ')}`);
  process.exit(1);
}

// Guard: no email addresses or phone numbers in the site code. data/ carries employer text, so it is skipped.
const EMAIL_RE = /[A-Za-z0-9._%+-]+@(?!example\.(com|org)\b)[A-Za-z0-9-]+\.[A-Za-z.]{2,}/;
const PHONE_RE = /(?<![\w.])\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}\b|\b07\d{3}\s?\d{6}\b/;
const pii = [];
for (const p of shipped) {
  if (!/\.(html|js|mjs|css)$/.test(p) || relative(OUT, p).startsWith('data')) continue;
  const src = await readFile(p, 'utf8');
  if (EMAIL_RE.test(src) || PHONE_RE.test(src)) pii.push(relative(OUT, p));
}
if (pii.length) {
  console.error(`Contact details found in: ${pii.join(', ')}`);
  process.exit(1);
}
console.log(`built public/ for ${host}`);
