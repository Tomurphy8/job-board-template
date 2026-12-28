import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseProfile, phraseRe, buildMatchers, searchTerms, loadProfile, normText } from '../scraper/lib/profile.mjs';
import { exampleRaw, exampleProfile } from './helpers.mjs';

test('the example profile loads with no warnings', () => {
  const { warnings, profile } = normaliseProfile(exampleRaw());
  assert.deepEqual(warnings, []);
  assert.equal(profile.homeCountry, 'United Kingdom');
  assert.equal(profile.pay.currency, 'GBP');
  assert.ok(profile.roles.length >= 1);
});

test('loadProfile falls back to the example file when no profile.json is given', () => {
  const r = loadProfile({ file: 'profile.example.json' });
  assert.equal(r.isExample, true);
  assert.deepEqual(r.warnings, []);
});

test('an empty profile gets safe defaults and a warning', () => {
  const { profile, warnings } = normaliseProfile({});
  assert.ok(warnings.some((w) => /role/i.test(w)));
  assert.equal(profile.remote.accept, true);
  assert.equal(profile.sources.nhsJobs, false);
  assert.equal(profile.sources.teachingVacancies, false);
  assert.ok(profile.sources.maxAgeDays >= 7);
});

test('phrases match plurals, ampersands and a small word gap', () => {
  assert.ok(phraseRe('office manager').test(normText('Office Managers')));
  assert.ok(phraseRe('health and safety').test(normText('Health & Safety lead')));
  assert.ok(phraseRe('office manager', { gap: 2 }).test(normText('Office and Facilities Manager')));
  assert.equal(phraseRe('office manager').test(normText('Office and Facilities Manager')), false);
  assert.equal(phraseRe('nurse').test(normText('Nursery Assistant')), false);
});

test('title tiers: main role, other name, sector role, related role, excluded', () => {
  const m = buildMatchers(exampleProfile());
  assert.equal(m.titleTier('Office Manager'), 'primary');
  assert.equal(m.titleTier('Senior Office Coordinator'), 'synonym');
  assert.equal(m.titleTier('Executive Assistant'), 'adjacent');
  assert.equal(m.titleTier('Volunteer Coordinator', 'Charity'), 'sector');
  assert.equal(m.titleTier('Volunteer Coordinator', 'Other'), null);
  assert.equal(m.titleTier('Office Manager Apprentice'), null);
  assert.equal(m.titleTier('Head of Operations'), null);
  assert.equal(m.titleTier('Software Engineer'), null);
  assert.equal(m.titleMatch('Office Manager'), true);
  assert.equal(m.preferred('Senior Office Manager'), true);
});

test('search terms come from the roles, lower case and without repeats', () => {
  const terms = searchTerms(exampleProfile(), 4);
  assert.equal(terms.length, 4);
  assert.equal(terms[0], 'office manager');
  assert.equal(new Set(terms).size, terms.length);
  assert.deepEqual(searchTerms(exampleProfile({ workdaySearches: ['Admin'] })), ['admin']);
});
