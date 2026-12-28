import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

// BambooHR trial boards carry BambooHR's own sample postings; drop the whole board when they show up.
const DEMO_RE = /we want to set people free to do meaningful work|people love our software--and it turns out that people love working here too/i;

const place = (l = {}) => [l.city, l.state, l.province, l.country || l.addressCountry].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');

export async function fetchBamboohr(c, { titleMatch }) {
  const host = c.host || `${c.slug}.bamboohr.com`;
  // Unknown subdomains answer 200 with BambooHR's marketing page, so insist on the JSON shape.
  const list = await getJson(`https://${host}/careers/list`);
  if (!Array.isArray(list?.result)) throw new Error('not a BambooHR board');
  const matched = list.result.filter((j) => titleMatch(j.jobOpeningName));
  const out = [];
  for (const j of matched) {
    let detail = null;
    try { detail = (await getJson(`https://${host}/careers/${j.id}/detail`))?.result?.jobOpening || null; } catch { /* list row is enough to drop or keep */ }
    const description = stripHtml(detail?.description || '');
    if (DEMO_RE.test(description)) return [];
    const loc = place(detail?.location || j.location || {}) || place(j.atsLocation || {});
    const isRemote = j.isRemote === true || String(j.locationType) === '2' || /remote/i.test(detail?.locationType || '');
    out.push({
      externalId: `${c.slug}:${j.id}`,
      title: j.jobOpeningName,
      location: [loc, isRemote ? 'Remote' : ''].filter(Boolean).join('; '),
      remote: isRemote || null,
      workplace: isRemote ? 'remote' : '',
      description,
      url: detail?.jobOpeningShareUrl || `https://${host}/careers/${j.id}`,
      applyUrl: `https://${host}/careers/${j.id}`,
      postedAt: toIso(detail?.datePosted || detail?.jobOpeningCreatedDate || null),
      salary: detail?.compensation || null,
      company: list?.meta?.companyName || undefined,
    });
  }
  return out;
}
