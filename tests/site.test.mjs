import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeJob, matchesFilters, sortJobs, sortsFor, migrateFilters, DEFAULT_FILTERS, sinceLastVisit } from '../site/js/board.mjs';
import { fillLetter, DEFAULT_TEMPLATE, hasNotes, buildAnswers, compNote, encodeKit, decodeKit, applyHref, roleLabel, wordCount } from '../site/js/letter.mjs';
import { attachRatings, companyRating } from '../site/js/ratings.mjs';
import { buildDigest } from '../scripts/telegram-digest.mjs';
import { NOW, DAY } from './helpers.mjs';

const job = (o) => normalizeJob({ id: o.title, company: 'Acme', score: 50, firstSeen: new Date(NOW - DAY).toISOString(), ...o });
const F = (o = {}) => ({ ...DEFAULT_FILTERS, ...o });

test('a job with missing fields still normalises with safe values', () => {
  const j = normalizeJob({});
  assert.equal(j.title, 'Untitled role');
  assert.equal(j.hours, 'unknown');
  assert.equal(j.locPriority, 9);
  assert.equal(j.sourceType, 'ats');
  assert.equal(normalizeJob({ score: 140 }).score, 100);
});

test('filters: location, sector, hours, pay, high pay and search', () => {
  const a = job({ title: 'Clerk', locName: 'Leeds', sector: 'Healthcare', hours: 'part-time', salary: '£25k', highPay: false });
  const b = job({ title: 'Receptionist', locName: 'Bradford', sector: 'Other', hours: 'full-time', highPay: true });
  const keep = (f) => [a, b].filter((j) => matchesFilters(j, F(f), { now: NOW })).map((j) => j.title);
  assert.deepEqual(keep({ locs: ['Leeds'] }), ['Clerk']);
  assert.deepEqual(keep({ sectors: ['Other'] }), ['Receptionist']);
  assert.deepEqual(keep({ hours: ['part-time'] }), ['Clerk']);
  assert.deepEqual(keep({ salary: true }), ['Clerk']);
  assert.deepEqual(keep({ highPay: true }), ['Receptionist']);
  assert.deepEqual(keep({ q: 'recep' }), ['Receptionist']);
  assert.deepEqual(keep({ hideDone: true }), ['Clerk', 'Receptionist']);
  assert.equal(matchesFilters(a, F({ hideDone: true }), { status: 'applied' }), false);
});

test('sorts: fit, location priority, pay and closing date', () => {
  const list = [
    job({ title: 'A', score: 60, locPriority: 2, payMaxUsd: 40000, closesAt: '2027-01-20T00:00:00Z' }),
    job({ title: 'B', score: 80, locPriority: 1, payMaxUsd: null, closesAt: '2027-01-05T00:00:00Z' }),
    job({ title: 'C', score: 70, locPriority: 9, payMaxUsd: 50000 }),
  ];
  const order = (s) => sortJobs(list, s).map((j) => j.title).join('');
  assert.equal(order('score'), 'BCA');
  assert.equal(order('location'), 'BAC');
  assert.equal(order('pay'), 'CAB');
  assert.equal(order('closing'), 'BAC');
});

test('the RepVue sort shows only when the profile turns RepVue on', () => {
  assert.equal(sortsFor({ ratings: { repvue: false } }).some(([id]) => id === 'quota'), false);
  assert.equal(sortsFor({ ratings: { repvue: true } }).some(([id]) => id === 'quota'), true);
});

test('saved filters from an older version upgrade cleanly', () => {
  const f = migrateFilters({ locs: ['Leeds'], sort: 'momentum', verticals: ['DeFi'], added: 5, hours: 'bad' });
  assert.deepEqual(f.locs, ['Leeds']);
  assert.equal(f.sort, 'score');
  assert.equal(f.added, 0);
  assert.deepEqual(f.hours, []);
  assert.equal('verticals' in f, false);
});

test('since last visit: count and best new roles', () => {
  const list = [job({ title: 'old', firstSeen: new Date(NOW - 9 * DAY).toISOString() }), job({ title: 'new', score: 90 })];
  const r = sinceLastVisit(list, NOW - 2 * DAY);
  assert.equal(r.count, 1);
  assert.equal(r.top[0].title, 'new');
});

test('letters: the template fills in the role, employer and name; notes are flagged', () => {
  const text = fillLetter('Dear team, I am applying for the {title} role at {company}. {name}', { title: 'Medical Secretary (Band 3) - Leeds', company: 'Example Trust' }, { firstName: 'Alex', lastName: 'Example' });
  assert.equal(text, 'Dear team, I am applying for the Medical Secretary role at Example Trust. Alex Example');
  assert.equal(hasNotes(fillLetter(DEFAULT_TEMPLATE, {}, {})), true);
  assert.equal(hasNotes(text), false);
  assert.equal(fillLetter('A \u2014 B', {}, {}), 'A - B');
  assert.equal(roleLabel('Office Manager | Leeds'), 'Office Manager');
  assert.ok(wordCount(DEFAULT_TEMPLATE) > 30);
});

test('ready answers come from the profile and never invent a value', () => {
  const a = buildAnswers({ salary: '£30k', belowFloor: false }, { rightToWork: 'British citizen' });
  assert.equal(a.find((x) => x.id === 'rtw').text, 'British citizen');
  assert.equal(a.find((x) => x.id === 'notice').missing, true);
  assert.match(compNote({}), /Ask for the pay range/);
  assert.match(compNote({ salary: '£20k', belowFloor: true }), /under the floor/);
});

test('apply kit: round trip through the URL fragment', () => {
  const kit = { coverLetter: 'Hello £ world', title: 'Clerk' };
  assert.deepEqual(decodeKit(encodeKit(kit)), kit);
  const href = applyHref('https://jobs.example.com/1#old', kit);
  assert.ok(href.startsWith('https://jobs.example.com/1#tjbkit='));
});

test('ratings: switched-off sources lose values and links', () => {
  const file = { companies: [{ name: 'Acme', glassdoor: { rating: 4.1, reviews: 120, url: 'https://www.glassdoor.co.uk/x', source: 'https://www.glassdoor.co.uk/x', type: 'page', checked: '2026-12-01' } }] };
  const [on] = attachRatings([{ company: 'Acme' }], file, { glassdoor: true, repvue: false });
  assert.equal(companyRating(on), 4.1);
  assert.equal(on.ratings.links.repvue, null);
  const [off] = attachRatings([{ company: 'Acme' }], file, { glassdoor: false, repvue: false });
  assert.equal(companyRating(off), null);
  assert.equal(off.ratings.links.glassdoor, null);
});

test('digest: high pay first, HTML escaped, quiet when nothing is new', () => {
  const generatedAt = new Date(NOW).toISOString();
  const jobs = [
    { title: 'Clerk <A&B>', company: 'Acme', location: 'Leeds', url: 'https://x.example.com/1', score: 70, firstSeen: generatedAt, highPay: true, payMaxUsd: 60000 },
    { title: 'Old', company: 'Beta', location: 'Leeds', url: 'https://x.example.com/2', score: 90, firstSeen: new Date(NOW - 5 * DAY).toISOString() },
  ];
  const text = buildDigest({ generatedAt, jobs }, { now: NOW, siteHost: 'board.example.com' });
  assert.match(text, /^<b>High pay: 1 new role<\/b>/);
  assert.match(text, /Clerk &lt;A&amp;B&gt;/);
  assert.equal(text.includes('Old'), false);
  assert.match(text, /https:\/\/board\.example\.com\//);
  assert.equal(buildDigest({ generatedAt, jobs: [jobs[1]] }, { now: NOW }), null);
});
