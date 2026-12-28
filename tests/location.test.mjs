import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocationRules, jobSignals, needsOtherLanguage } from '../scraper/lib/location.mjs';
import { exampleProfile } from './helpers.mjs';

const at = (location, o = {}) => buildLocationRules(exampleProfile(o.profile))({ location, description: '', title: 'Office Manager', ...o });

test('named locations win by priority; the same name abroad is dropped', () => {
  assert.equal(at('Manchester, United Kingdom').name, 'Manchester');
  assert.equal(at('Salford Quays').name, 'Manchester');
  assert.equal(at('Bolton, England').name, 'North West');
  assert.equal(at('Manchester, NH'), null);
  assert.equal(at('London, Ontario'), null);
  assert.equal(at('London, UK'), null);
});

test('remote: accepted regions and the home country pass; US-only adverts do not', () => {
  assert.equal(at('Remote - UK').workMode, 'remote');
  assert.equal(at('Remote, EMEA').remoteScope, 'named');
  assert.equal(at('Remote', { description: 'You must be authorized to work in the US. 401(k) match.' }), null);
  assert.equal(at('Remote').remoteScope, 'unspecified');
  assert.equal(at('Remote (Egypt)', { remote: true }), null);
  assert.equal(at('Remote (Australia, United Kingdom)', { remote: true }).remoteScope, 'named');
  assert.equal(at('Remote - UK', { profile: { remote: { accept: false } } }), null);
});

test('other locations can be kept at low priority', () => {
  const r = at('Leeds, UK', { profile: { otherLocations: 'low' } });
  assert.equal(r.name, 'Elsewhere');
  assert.equal(r.priority, 9);
});

test('remote only drops in-person roles', () => {
  assert.equal(at('Manchester', { profile: { remote: { accept: true, only: true } } }), null);
  assert.equal(at('Remote, United Kingdom', { profile: { remote: { accept: true, only: true } } }).workMode, 'remote');
});

test('job signals: hours, temporary, travel and driving', () => {
  assert.equal(jobSignals({ title: 'Receptionist (Part-Time)' }).hours, 'part-time');
  assert.equal(jobSignals({ title: 'Receptionist', employmentType: 'FULL_TIME' }).hours, 'full-time');
  assert.equal(jobSignals({ title: 'Receptionist' }).hours, 'unknown');
  assert.equal(jobSignals({ title: 'Receptionist (16.5 hours, Mon-Wed)' }).hours, 'part-time');
  assert.equal(jobSignals({ title: 'Receptionist 37.5 hours' }).hours, 'unknown');
  assert.equal(jobSignals({ title: 'Administrator', description: 'This is a 6 month fixed term contract.' }).temporary, true);
  assert.equal(jobSignals({ title: 'Administrator', description: 'You must hold a full UK driving licence and have access to a car.' }).needsDriving, true);
  assert.equal(jobSignals({ title: 'Coordinator', description: 'Extensive travel across the UK, up to 80% of the time.' }).travelHeavy, true);
});

test('roles that need another language are flagged', () => {
  assert.equal(needsOtherLanguage('Office Manager (German speaking)', ''), true);
  assert.equal(needsOtherLanguage('Office Manager', 'Fluent German is required.'), true);
  assert.equal(needsOtherLanguage('Office Manager', 'Fluent German is required.', ['english', 'german']), false);
  assert.equal(needsOtherLanguage('Office Manager', 'Plain English matters here.'), false);
});
