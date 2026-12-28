import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso, formatSalary } from '../lib/text.mjs';

export async function fetchRecruitee(c, { titleMatch }) {
  const data = await getJson(`https://${encodeURIComponent(c.slug)}.recruitee.com/api/offers`);
  return (data.offers || []).filter((j) => j.status !== 'closed' && titleMatch(j.title)).map((j) => {
    const locs = [j.location, ...(j.locations || []).map((l) => [l.city, l.country].filter(Boolean).join(', ')), j.country].filter(Boolean);
    const s = j.salary || {};
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location: [...new Set(locs)].join('; '),
      remote: j.remote === true ? true : null,
      workplace: j.hybrid ? 'hybrid' : j.remote ? 'remote' : '',
      employmentType: j.employment_type_code || '',
      description: stripHtml(`${j.description || ''} ${j.requirements || ''}`),
      url: j.careers_url,
      applyUrl: j.careers_apply_url || j.careers_url,
      postedAt: toIso(j.published_at || j.created_at),
      salary: formatSalary({ min: Number(s.min) || 0, max: Number(s.max) || 0, currency: s.currency, period: s.period }),
      company: j.company_name,
    };
  });
}
