import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

export async function fetchSmartRecruiters(c, { titleMatch }) {
  const slug = encodeURIComponent(c.slug);
  const all = [];
  for (let offset = 0; offset < 3000; offset += 100) {
    const data = await getJson(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100&offset=${offset}`);
    all.push(...(data.content || []));
    if (!data.content?.length || offset + 100 >= (data.totalFound || 0)) break;
  }
  const out = [];
  for (const j of all.filter((p) => titleMatch(p.name))) {
    let d = {};
    try { d = await getJson(`https://api.smartrecruiters.com/v1/companies/${slug}/postings/${j.id}`); } catch { /* detail optional */ }
    const loc = d.location || j.location || {};
    const sections = d.jobAd?.sections || {};
    const description = stripHtml(['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation'].map((k) => sections[k]?.text || '').join(' '));
    const url = d.postingUrl || `https://jobs.smartrecruiters.com/${c.slug}/${j.id}`;
    out.push({
      externalId: `${c.slug}:${j.id}`,
      title: j.name,
      location: [loc.fullLocation || [loc.city, loc.region, loc.country].filter(Boolean).join(', '), loc.country === 'gb' ? 'United Kingdom' : ''].filter(Boolean).join('; '),
      remote: loc.remote === true ? true : null,
      workplace: loc.hybrid ? 'hybrid' : '',
      description,
      url,
      applyUrl: d.applyUrl || url,
      postedAt: toIso(j.releasedDate),
      salary: null,
      company: j.company?.name,
    });
  }
  return out;
}
