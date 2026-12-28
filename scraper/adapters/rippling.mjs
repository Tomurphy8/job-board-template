import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso, formatSalary } from '../lib/text.mjs';

// Rippling Recruiting boards (ats.rippling.com/{slug}/jobs). The list carries title and location;
// matched titles get one detail call for the description and pay range.
const API = 'https://api.rippling.com/platform/api/ats/v1/board';

export async function fetchRippling(c, { titleMatch }) {
  const slug = encodeURIComponent(c.slug);
  const list = await getJson(`${API}/${slug}/jobs`);
  if (!Array.isArray(list)) throw new Error('not a Rippling board');
  const out = [];
  for (const j of list.filter((x) => x.uuid && titleMatch(x.name))) {
    let d = {};
    try { d = await getJson(`${API}/${slug}/jobs/${j.uuid}`); } catch { /* list row only */ }
    const locs = [...new Set([...(d.workLocations || []), j.workLocation?.label].filter(Boolean))];
    const desc = d.description && typeof d.description === 'object' ? Object.values(d.description).join(' ') : d.description || '';
    const pay = (d.payRangeDetails || [])[0];
    out.push({
      externalId: `${c.slug}:${j.uuid}`,
      title: d.name || j.name,
      location: locs.join('; '),
      remote: locs.some((l) => /remote/i.test(l)) || null,
      description: stripHtml(desc),
      url: j.url || d.url,
      applyUrl: `${(j.url || d.url).replace(/\/$/, '')}/apply`,
      postedAt: toIso(d.createdOn),
      salary: pay ? formatSalary({ min: pay.rangeStart, max: pay.rangeEnd, currency: pay.currency, period: pay.frequency }) : null,
      company: d.companyName || undefined,
    });
  }
  return out;
}
