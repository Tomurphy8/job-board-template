import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

// The v3 POST search rate-limits hard (429 with a long retry-after), so use the public widget feed:
// one GET per account with descriptions, locations and apply URLs.
export async function fetchWorkable(c, { titleMatch }) {
  const slug = encodeURIComponent(c.slug);
  const data = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`);
  return (data.jobs || []).filter((j) => titleMatch(j.title)).map((j) => {
    const locs = (j.locations?.length ? j.locations : [{ city: j.city, region: j.state, country: j.country }])
      .filter((l) => l && !l.hidden)
      .map((l) => [l.city, l.region, l.country].filter(Boolean).join(', '));
    const url = j.shortlink || j.url || `https://apply.workable.com/${c.slug}/j/${j.shortcode}/`;
    return {
      externalId: `${c.slug}:${j.shortcode}`,
      title: j.title,
      location: [...locs, j.telecommuting ? 'Remote' : ''].filter(Boolean).join('; '),
      remote: j.telecommuting === true ? true : null,
      workplace: j.telecommuting ? 'remote' : '',
      employmentType: j.employment_type || '',
      description: stripHtml(`${j.description || ''} ${j.requirements || ''}`),
      url,
      applyUrl: j.application_url || `${url.replace(/\/$/, '')}/apply`,
      postedAt: toIso(j.published_on || j.created_at),
      salary: null,
      company: data.name || undefined,
    };
  });
}
