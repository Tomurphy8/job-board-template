// companies.json entries: the supported ATS names, a shape check and a stable key.
// Pure functions, covered by tests/adapters.test.mjs and tests/scan.test.mjs.
import { hashId } from './text.mjs';

export const ATS_NAMES = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'recruitee', 'personio', 'workday', 'teamtailor', 'pinpoint', 'bamboohr', 'hibob', 'rippling', 'gem', 'breezy', 'rss'];

// Slugs and Workday parts go into URLs, so they are limited to plain characters.
const PART_RE = /^[A-Za-z0-9._-]{1,100}$/;
// A custom careers domain. Public DNS names only: no IPs, ports, paths or local names.
const HOST_RE = /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i;

// Problems with one entry, as strings. Empty means the shape is valid.
export function validateShape(c) {
  const errs = [];
  if (!c || typeof c !== 'object') return ['not an object'];
  if (!c.name || typeof c.name !== 'string') errs.push('name');
  if (!ATS_NAMES.includes(c.ats)) errs.push(`ats "${c.ats}"`);
  if (c.ats === 'rss') {
    let ok = false;
    try { const u = new URL(c.url); ok = u.protocol === 'https:' && !u.username && !u.password && HOST_RE.test(u.hostname); } catch { /* bad URL */ }
    if (!ok) errs.push('rss needs an https url on a public host');
  } else if (c.ats === 'workday') {
    if (![c.tenant, c.wd, c.site].every((v) => typeof v === 'string' && PART_RE.test(v))) errs.push('workday needs tenant, wd, site');
  } else if (typeof c.slug !== 'string' || !PART_RE.test(c.slug)) errs.push('slug');
  if (c.sector !== undefined && typeof c.sector !== 'string') errs.push('sector must be text');
  if (c.tier !== undefined && ![1, 2].includes(c.tier)) errs.push('tier must be 1 or 2');
  if (c.region && c.region !== 'eu') errs.push(`region "${c.region}"`);
  if (c.host !== undefined && !(typeof c.host === 'string' && HOST_RE.test(c.host) && !/(^|\.)localhost$|\.(local|internal)$/i.test(c.host))) errs.push(`host "${c.host}"`);
  return errs;
}

// Stable key per board. A feed URL is hashed, so the key never carries the URL itself.
export const companyKey = (c) => (c.ats === 'rss'
  ? `rss:${hashId(String(c.url || ''))}`
  : `${c.ats}:${String(c.slug || c.tenant || '').toLowerCase()}${c.site ? `:${c.site}` : ''}`);
