// Checks for the security review: private keys and pay lines stay out of the public file,
// feed URLs cannot send the scan to other hosts, and the leak scan fails closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { processJob, buildContext, loadCompanies, ATS, ATS_NAMES } from '../scraper/run.mjs';
import { companyKey, validateShape } from '../scraper/lib/companies.mjs';
import { safeFeedUrl } from '../scraper/lib/http.mjs';
import { fetchTeamtailor } from '../scraper/adapters/teamtailor.mjs';
import { fetchBreezy } from '../scraper/adapters/breezy.mjs';
import { publicData, stampUserscript } from '../scripts/build.mjs';
import { scanFile } from '../scripts/leak-scan.mjs';
import { exampleProfile, raw, NOW } from './helpers.mjs';

// ---- 3: board keys ----
test('an RSS board key is a hash, never the feed URL', () => {
  const url = 'https://jobs.example.org/private-feed.rss?token=abc';
  const key = companyKey({ ats: 'rss', url, name: 'Example' });
  assert.match(key, /^rss:[0-9a-f]{14}$/);
  assert.equal(key.includes('example'), false);
  assert.equal(companyKey({ ats: 'greenhouse', slug: 'Acme' }), 'greenhouse:acme');
});

test('the public jobs file drops internal keys and URLs in error text', () => {
  const out = publicData({
    jobs: [{ id: 'a', title: 'Clerk', _companyKey: 'rss:abc' }],
    sourcesFailed: [{ name: 'Feed: Example', key: 'rss:abc', error: 'HTTP 404 https://jobs.example.org/feed.rss?token=abc' }],
  });
  assert.equal('_companyKey' in out.jobs[0], false);
  assert.deepEqual(Object.keys(out.sourcesFailed[0]), ['name', 'error']);
  assert.equal(out.sourcesFailed[0].error.includes('example.org'), false);
});

// ---- 4: pay lines ----
test('a published job carries no pay floor, no high-pay line and no threshold text', () => {
  const ctx = buildContext(exampleProfile());
  const low = processJob(raw({ description: 'Salary £24,000 per annum' }), ctx, NOW);
  const high = processJob(raw({ title: 'Executive Assistant', description: 'Salary: £50,000 - £55,000' }), ctx, NOW);
  for (const job of [low, high]) {
    assert.equal('belowFloor' in job, false);
    assert.equal('highPayReason' in job, false);
    const text = JSON.stringify(job);
    assert.doesNotMatch(text, /floor|over your|line/i);
    assert.equal(text.includes('£30k') || text.includes('£45k') || text.includes('30,000') || text.includes('45,000'), false);
  }
  assert.equal(high.highPay, true);
  assert.ok(high.scoreReasons.includes('High pay'));
});

// ---- 5: feed URLs and companies.json ----
test('feed URLs must be https on the board host', () => {
  const hosts = ['acme.teamtailor.com'];
  assert.equal(safeFeedUrl('https://acme.teamtailor.com/jobs/1-clerk', hosts), 'https://acme.teamtailor.com/jobs/1-clerk');
  assert.equal(safeFeedUrl('http://acme.teamtailor.com/jobs/1', hosts), null);
  assert.equal(safeFeedUrl('https://169.254.169.254/latest/meta-data', hosts), null);
  assert.equal(safeFeedUrl('https://evil.example.com/jobs/1', hosts), null);
  assert.equal(safeFeedUrl('https://acme.teamtailor.com.evil.example.com/', hosts), null);
  assert.equal(safeFeedUrl(['https://user', 'acme.teamtailor.com/'].join('@'), hosts), null);
  assert.equal(safeFeedUrl('https://acme.teamtailor.com:8443/', hosts), null);
  assert.equal(safeFeedUrl('not a url', hosts), null);
});

// Replaces fetch for one test. Records every URL asked for.
async function withFetch(routes, fn) {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    seen.push({ url: String(url), redirect: opts.redirect });
    const r = routes[String(url)];
    if (!r) return new Response('not found', { status: 404 });
    return typeof r === 'function' ? r() : r;
  };
  try { await fn(); } finally { globalThis.fetch = real; }
  return seen;
}

test('Teamtailor: job pages off the board host are never fetched, and redirects are checked', async () => {
  const feed = { title: 'Acme', items: [
    { id: 1, title: 'Office Manager', url: 'https://acme.teamtailor.com/jobs/1-office-manager' },
    { id: 2, title: 'Office Manager', url: 'http://169.254.169.254/latest/meta-data' },
    { id: 3, title: 'Office Manager', url: 'https://evil.example.com/jobs/3' },
  ] };
  let rows;
  const seen = await withFetch({
    'https://acme.teamtailor.com/jobs.json': () => Response.json(feed),
    'https://acme.teamtailor.com/jobs/1-office-manager': () => new Response(null, { status: 302, headers: { location: 'https://internal.example.net/admin' } }),
  }, async () => { rows = await fetchTeamtailor({ slug: 'acme' }, { titleMatch: () => true }); });
  const urls = seen.map((s) => s.url);
  assert.deepEqual(urls, ['https://acme.teamtailor.com/jobs.json', 'https://acme.teamtailor.com/jobs/1-office-manager']);
  assert.equal(seen[1].redirect, 'manual');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].url, 'https://acme.teamtailor.com/jobs/1-office-manager');
});

test('Breezy: job pages off the board host are never fetched', async () => {
  const list = [
    { id: 'a', name: 'Office Manager', url: 'https://acme.breezy.hr/p/a-office-manager' },
    { id: 'b', name: 'Office Manager', url: 'https://127.0.0.1/p/b' },
  ];
  const seen = await withFetch({
    'https://acme.breezy.hr/json': () => Response.json(list),
    'https://acme.breezy.hr/p/a-office-manager': () => new Response('<div class="description"><p>Hi</p></div></div>'),
  }, async () => { await fetchBreezy({ slug: 'acme' }, { titleMatch: () => true }); });
  assert.equal(seen.some((s) => s.url.includes('127.0.0.1')), false);
});

test('companies.json: bad hosts, slugs and feed URLs are skipped before any fetch', async () => {
  assert.ok(validateShape({ name: 'A', ats: 'teamtailor', slug: 'a', host: '127.0.0.1' }).length);
  assert.ok(validateShape({ name: 'B', ats: 'greenhouse', slug: '../b' }).length);
  assert.ok(validateShape({ name: 'C', ats: 'rss', url: 'https://localhost/feed' }).length);
  assert.ok(validateShape({ name: 'D', ats: 'workday', tenant: 'd', wd: 'wd3', site: 'x/../y' }).length);
  const root = mkdtempSync(join(tmpdir(), 'jb-'));
  writeFileSync(join(root, 'companies.json'), JSON.stringify([
    { name: 'Good', ats: 'greenhouse', slug: 'good' },
    { name: 'Bad host', ats: 'teamtailor', slug: 'x', host: 'metadata.internal' },
    { name: 'Bad slug', ats: 'lever', slug: 'a/b' },
  ]));
  const { companies, invalid } = await loadCompanies(root);
  assert.deepEqual(companies.map((c) => c.name), ['Good']);
  assert.deepEqual(invalid.map((c) => c.name), ['Bad host', 'Bad slug']);
  assert.deepEqual(Object.keys(ATS).sort(), [...ATS_NAMES].sort());
});

// ---- 1: userscript host stamp ----
test('a deployed userscript syncs only on its own https host; a local one only on localhost', () => {
  const src = "// @match        https://__SITE_HOST__/*\n// @match        http://localhost/*\n// @include      http://127.0.0.1:*/*\nconst SITE_HOST = '__SITE_HOST__';";
  const deployed = stampUserscript(src, 'board.example.com');
  assert.match(deployed, /const SITE_HOST = 'board\.example\.com'/);
  assert.doesNotMatch(deployed, /localhost|127\.0\.0\.1/);
  const local = stampUserscript(src, 'localhost');
  assert.doesNotMatch(local, /https:\/\/localhost/);
  assert.match(local, /http:\/\/localhost/);
});

// ---- 6: leak scan fails closed ----
test('the leak scan flags documents, reports binaries and fails on unreadable files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'leak-'));
  writeFileSync(join(dir, 'cv.pdf'), '%PDF-1.4');
  writeFileSync(join(dir, 'img.bin'), Buffer.from([1, 0, 2]));
  assert.equal(scanFile(join(dir, 'cv.pdf'), 'cv/cv.pdf').hits[0].label, 'document file (CV?)');
  assert.equal(scanFile(join(dir, 'My CV.docx'), 'My CV.docx').hits.length, 1);
  assert.equal(scanFile(join(dir, 'img.bin'), 'img.bin').skipped, 'binary');
  assert.ok(scanFile(join(dir, 'missing.txt'), 'missing.txt').error);
});

test('publicData drops private pay fields, including carried-forward ones', async () => {
  const { publicData } = await import('../scripts/build.mjs');
  const out = publicData({ jobs: [{ id: 'a', title: 'Role', _companyKey: 'k', highPayReason: '£90k over your £60k line', belowFloor: true, scoreReasons: ['Title match', 'Under your pay floor'] }] });
  const j = out.jobs[0];
  assert.equal(j._companyKey, undefined);
  assert.equal(j.highPayReason, undefined);
  assert.equal(j.belowFloor, undefined);
  assert.deepEqual(j.scoreReasons, ['Title match']);
});

test('deletedFiles reports staged and unstaged deletions', async () => {
  const { execFileSync } = await import('node:child_process');
  const { deletedFiles } = await import('../scripts/leak-scan.mjs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'leak-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  g('init', '-q'); g('config', 'user.email', 'a@example.com'); g('config', 'user.name', 'A');
  writeFileSync(join(dir, 'staged.txt'), 'x'); writeFileSync(join(dir, 'unstaged.txt'), 'y');
  g('add', '.'); g('commit', '-q', '-m', 'init');
  g('rm', '-q', '--cached', 'staged.txt');
  execFileSync('rm', [join(dir, 'unstaged.txt')]);
  const d = deletedFiles(dir);
  assert.ok(d.has('staged.txt'));
  assert.ok(d.has('unstaged.txt'));
});
