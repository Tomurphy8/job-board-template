// Shared test helpers: the example profile, a raw job row and a fixed clock.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normaliseProfile, ROOT } from '../scraper/lib/profile.mjs';

export const NOW = Date.parse('2026-12-20T06:00:00Z');
export const DAY = 864e5;
export const exampleRaw = () => JSON.parse(readFileSync(join(ROOT, 'profile.example.json'), 'utf8'));
export const exampleProfile = (patch = {}) => normaliseProfile({ ...exampleRaw(), ...patch }).profile;
export const raw = (o = {}) => ({
  source: 'Greenhouse', sourceType: 'ats', ats: 'greenhouse', externalId: `${o.title || 'x'}|${o.location || ''}`,
  url: 'https://boards.greenhouse.io/acme/jobs/1', company: 'Acme', title: 'Office Manager', location: 'Manchester, United Kingdom',
  postedAt: '2026-12-18T00:00:00Z', description: '', ...o,
});
