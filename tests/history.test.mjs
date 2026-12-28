import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRetryAfter, backoffMs, HttpError } from '../scraper/lib/http.mjs';
import { applyHistory, updateLedger, newCounts, updateHealth } from '../scraper/lib/history.mjs';
import { extractBoards, sameCompany, slugGuesses } from '../scraper/lib/discover.mjs';
import { pageText, textHash, checkWatchlist } from '../scraper/watchlist.mjs';
import { NOW, DAY } from './helpers.mjs';

const keyOf = (j) => `${j.company}|${j.title}`.toLowerCase();

test('http: Retry-After as seconds or a date, capped backoff', () => {
  assert.equal(parseRetryAfter('5'), 5000);
  assert.equal(parseRetryAfter(new Date(NOW + 3000).toUTCString(), NOW), 3000);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(backoffMs(0, { status: 429, retryAfterMs: 4000 }), 4250);
  assert.equal(backoffMs(0, { status: 429, retryAfterMs: 600_000 }), 30_000);
  assert.equal(backoffMs(0, { status: 429 }, () => 0), 2000);
  assert.equal(backoffMs(2, { status: 429 }, () => 0), 8000);
  assert.equal(backoffMs(0, { status: 503 }, () => 0), 800);
});

test('http: error messages never carry API keys', () => {
  const e = new HttpError(401, 'https://api.adzuna.com/v1/api/jobs/gb/search/1?app_id=abc&app_key=secret123&what=admin');
  assert.ok(!e.message.includes('secret123') && !e.message.includes('abc&'), e.message);
  assert.match(e.message, /app_key=\*\*\*/);
});

test('history: firstSeen survives by id, by key and through the ledger', () => {
  const previousJobs = [{ id: 'a', company: 'Acme', title: 'Clerk', firstSeen: '2026-12-01T06:00:00.000Z', lastSeen: '2026-12-19' }];
  const ledger = { 'beta|receptionist': { firstSeen: '2026-11-01T06:00:00.000Z', lastSeen: '2026-12-10' } };
  const jobs = applyHistory([
    { id: 'a', company: 'Acme', title: 'Clerk' },
    { id: 'x', company: 'Acme', title: 'Clerk' },
    { id: 'b', company: 'Beta', title: 'Receptionist' },
    { id: 'c', company: 'Gamma', title: 'Clerk' },
  ], { previousJobs, ledger, now: NOW, keyOf });
  assert.equal(jobs[0].firstSeen, '2026-12-01T06:00:00.000Z');
  assert.equal(jobs[1].firstSeen, '2026-12-01T06:00:00.000Z');
  assert.equal(jobs[2].firstSeen, '2026-11-01T06:00:00.000Z');
  assert.equal(jobs[3].firstSeen, new Date(NOW).toISOString());
  assert.deepEqual(jobs.map((j) => j.isNew24h), [false, false, false, true]);
  assert.ok(jobs.every((j) => j.lastSeen === '2026-12-20'));
});

test('history: carried jobs keep their last real sighting', () => {
  const previousJobs = [{ id: 'a', company: 'Acme', title: 'Clerk', firstSeen: '2026-12-01T06:00:00.000Z', lastSeen: '2026-12-18' }];
  const [j] = applyHistory([{ id: 'a', company: 'Acme', title: 'Clerk', _carried: true }], { previousJobs, now: NOW, keyOf });
  assert.equal(j.lastSeen, '2026-12-18');
});

test('history: new counts and ledger pruning', () => {
  const jobs = [
    { company: 'A', title: 'Clerk', firstSeen: new Date(NOW - 2 * 3600e3).toISOString(), lastSeen: '2026-12-20' },
    { company: 'B', title: 'Clerk', firstSeen: new Date(NOW - 3 * DAY).toISOString(), lastSeen: '2026-12-20' },
    { company: 'C', title: 'Clerk', firstSeen: new Date(NOW - 30 * DAY).toISOString(), lastSeen: '2026-12-20' },
  ];
  assert.deepEqual(newCounts(jobs, NOW), { newToday: 1, new7d: 2 });
  const ledger = updateLedger({ 'old|clerk': { firstSeen: '2026-01-01T00:00:00.000Z', lastSeen: '2026-02-01' } }, jobs, { now: NOW, keyOf });
  assert.equal(ledger['old|clerk'], undefined);
  assert.equal(Object.keys(ledger).length, 3);
});

test('health: since stays fixed, recovered boards drop out, 404 is hard', () => {
  const h1 = updateHealth({}, { ok: [], failed: [{ key: 'greenhouse:x', name: 'X', error: 'HTTP 404 https://boards-api.greenhouse.io/x' }, { key: 'workday:y', name: 'Y', error: 'HTTP 429 https://y' }] }, NOW);
  assert.equal(h1['greenhouse:x'].hard, true);
  assert.equal(h1['workday:y'].hard, false);
  assert.equal(h1['greenhouse:x'].lastError, 'HTTP 404');
  const h2 = updateHealth(h1, { ok: ['workday:y'], failed: [{ key: 'greenhouse:x', name: 'X', error: 'HTTP 404' }] }, NOW + 5 * DAY);
  assert.equal(h2['greenhouse:x'].since, '2026-12-20');
  assert.equal(h2['workday:y'], undefined);
});

test('health: boards removed from companies.json drop out', () => {
  const prev = { 'workday:gone': { name: 'Gone', since: '2026-12-01', hard: false, lastError: 'HTTP 429' } };
  assert.deepEqual(updateHealth(prev, { ok: [], failed: [], known: new Set(['greenhouse:x']) }, NOW), {});
  assert.ok(updateHealth(prev, { ok: [], failed: [] }, NOW)['workday:gone']);
});

test('discover: reads ATS boards from careers-page HTML', () => {
  const html = `<a href="https://boards.greenhouse.io/acme/jobs/1">x</a><script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>
    <a href="https://jobs.eu.lever.co/beta">b</a><a href="https://jobs.ashbyhq.com/Gamma">g</a>
    <iframe src="https://acme.wd3.myworkdayjobs.com/en-US/External"></iframe><a href="https://dixa.careers.hibob.com/">d</a>
    <div id="rr-job-board" data-job-board-id="bombora-inc"></div><a href="https://cdn.teamtailor.com/x">cdn</a>`;
  const got = extractBoards(html).map((b) => `${b.ats}:${b.slug}${b.region ? `:${b.region}` : ''}${b.site ? `:${b.wd}/${b.site}` : ''}`).sort();
  assert.deepEqual(got, ['ashby:Gamma', 'greenhouse:acme', 'hibob:dixa', 'lever:beta:eu', 'rippling:bombora-inc', 'workday:acme:wd3/External']);
});

test('discover: name checks reject slug collisions', () => {
  assert.ok(sameCompany({ name: 'Tide', domain: 'tide.co' }, { board: 'Careers at Tide' }));
  assert.ok(sameCompany({ name: 'Wayve', domain: 'wayve.ai' }, { board: 'Something', website: 'https://wayve.ai/' }));
  assert.equal(sameCompany({ name: 'Remote', domain: 'remote.com' }, { board: 'General Assembly Remote Jobs' }), false);
  assert.equal(sameCompany({ name: 'Clarity AI', domain: 'clarity.ai' }, { board: 'Clarity Travel' }), false);
  assert.deepEqual(slugGuesses({ name: 'Clarity AI', domain: 'clarity.ai' }).slice(0, 3), ['clarityai', 'clarity-ai', 'clarity']);
});

test('watchlist: hash ignores scripts and relative dates, flags real text changes', async () => {
  const a = pageText('<html><script>var t=1</script><h1>Vacancies</h1><p>Posted 3 days ago</p><p>School Administrator</p></html>');
  const b = pageText('<html><script>var t=2</script><h1>Vacancies</h1><p>Posted 5 days ago</p><p>School Administrator</p></html>');
  assert.equal(textHash(a), textHash(b));
  assert.notEqual(textHash(a), textHash(pageText('<h1>Vacancies</h1><p>School Administrator</p><p>Teaching Assistant</p>')));
  const { items, state } = await checkWatchlist([], {});
  assert.deepEqual(items, []);
  assert.deepEqual(state, {});
});
