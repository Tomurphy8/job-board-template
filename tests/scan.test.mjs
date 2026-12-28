import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processJob, dedupe, buildContext, boardMeta, loadCompanies, companyKey } from '../scraper/run.mjs';
import { scoreJob } from '../scraper/lib/score.mjs';
import { exampleProfile, raw, NOW, DAY } from './helpers.mjs';

const run = (o, patch) => {
  const ctx = buildContext(exampleProfile(patch));
  ctx.rejects = [];
  const job = processJob(raw(o), ctx, NOW);
  return { job, reason: ctx.rejects[0]?.split('|')[0].trim() };
};

test('processJob keeps fitting roles and drops the rest with a reason', () => {
  assert.ok(run({}).job);
  assert.equal(run({ location: 'Manchester, NH' }).reason, 'location');
  assert.equal(run({ title: 'Head of Operations' }).reason, 'title');
  assert.equal(run({ title: 'Office Manager', description: 'This is a commission only role.' }).reason, 'excluded');
  assert.equal(run({ title: 'Office Manager (German speaking)' }).reason, 'language');
  assert.equal(run({ closesAt: '2026-12-01T00:00:00Z' }).reason, 'closed');
  assert.equal(run({ sourceType: 'aggregator', company: 'Acme Recruitment' }).reason, 'agency');
  assert.equal(run({ sourceType: 'aggregator', postedAt: new Date(NOW - 90 * DAY).toISOString() }).reason, 'stale');
  assert.equal(run({}, { keywords: { mustHave: ['xero'] } }).reason, 'mustHave');
});

test('related roles stay only when they post high pay', () => {
  assert.equal(run({ title: 'Executive Assistant', description: 'Salary: £30,000' }).reason, 'title');
  const { job } = run({ title: 'Executive Assistant', description: 'Salary: £50,000 - £55,000' });
  assert.equal(job.titleTier, 'adjacent');
  assert.equal(job.highPay, true);
  assert.match(job.highPayReason, /£55k, over your £45k line/);
});

test('the pay floor lowers the score, or drops the role when the profile says so', () => {
  const low = run({ description: 'Salary £24,000 per annum' }).job;
  const ok = run({ description: 'Salary £34,000 per annum' }).job;
  assert.ok(low.belowFloor && low.score < ok.score);
  assert.equal(run({ description: 'Salary £24,000 per annum' }, { pay: { currency: 'GBP', floor: 30000, dropBelowFloor: true } }).reason, 'pay');
});

test('a kept job carries the fields the site needs and no private fields', () => {
  const { job } = run({ title: 'Senior Office Coordinator', location: 'Remote - UK', description: 'Salary £32,000 - £36,000. Facilities and suppliers.' });
  for (const k of ['id', 'title', 'company', 'location', 'workMode', 'locName', 'locPriority', 'sector', 'hours', 'score', 'scoreReasons', 'salary', 'payMaxUsd', 'url', 'applyUrl']) assert.ok(k in job, k);
  assert.equal(job.locName, 'Remote');
  assert.deepEqual(job.keywords, ['facilities', 'suppliers']);
  assert.ok(job.score >= 0 && job.score <= 100);
});

test('sector: company sector first, then words in the advert', () => {
  assert.equal(run({ companySector: 'Healthcare' }).job.sector, 'Healthcare');
  assert.equal(run({ description: 'Join our hospital team caring for patients in our clinic.' }).job.sector, 'Healthcare');
  assert.equal(run({ description: 'A busy office.' }).job.sector, 'Other');
});

test('scores rank a closer, fitter role higher', () => {
  const profile = exampleProfile();
  const base = { titleTier: 'primary', loc: { name: 'Manchester', priority: 1 }, sector: 'Other', sectorPoints: 0, description: '', title: 'Office Manager', postedAt: new Date(NOW - DAY).toISOString(), pay: {}, signals: { hours: 'unknown' }, tier: 0 };
  const near = scoreJob(base, profile, { now: NOW }).score;
  const far = scoreJob({ ...base, loc: { name: 'North West', priority: 2 } }, profile, { now: NOW }).score;
  const driving = scoreJob({ ...base, signals: { hours: 'unknown', needsDriving: true } }, exampleProfile({ drives: false }), { now: NOW }).score;
  assert.ok(near > far);
  assert.ok(driving < near);
});

test('dedupe: an employer listing beats a job-board copy, then the higher score wins', () => {
  const a = { _key: 'acme|office manager', sourceType: 'aggregator', score: 90, id: 'a' };
  const b = { _key: 'acme|office manager', sourceType: 'ats', score: 50, id: 'b' };
  const c = { _key: 'acme|office manager', sourceType: 'public', score: 70, id: 'c' };
  assert.equal(dedupe([a, b]).get(a._key).id, 'b');
  assert.equal(dedupe([a, b, c]).get(a._key).id, 'c');
});

test('board meta lists locations by priority and holds no personal details', () => {
  const meta = boardMeta(exampleProfile());
  assert.deepEqual(meta.locations.map((l) => l.name), ['Manchester', 'North West', 'Remote']);
  assert.ok(meta.sectors.includes('Other'));
  assert.equal('pay' in meta, false);
  assert.equal(JSON.stringify(meta).includes('@'), false);
});

test('the example companies file loads, with valid and unique entries', async () => {
  const { companies } = await loadCompanies();
  assert.ok(companies.length >= 5);
  assert.equal(new Set(companies.map(companyKey)).size, companies.length);
});
