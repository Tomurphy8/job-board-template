import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso, formatSalary } from '../lib/text.mjs';

// HiBob careers sites ({slug}.careers.hibob.com) are an Angular app backed by one JSON call.
// The API picks the company from the companyIdentifier header, which is the subdomain.
export async function fetchHibob(c, { titleMatch }) {
  const host = c.host || `${c.slug}.careers.hibob.com`;
  const data = await getJson(`https://${host}/api/job-ad`, { headers: { companyidentifier: c.slug } });
  if (!Array.isArray(data?.jobAdDetails)) throw new Error('not a HiBob careers site');
  return data.jobAdDetails.filter((j) => j.id && titleMatch(j.title)).map((j) => {
    const ws = String(j.workspaceTypeId || j.workspaceType || '').toLowerCase();
    const remote = ws.includes('remote');
    const url = `https://${host}/jobs/${j.id}`;
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location: [j.site, j.country, remote ? 'Remote' : ''].filter(Boolean).join(', '),
      remote: remote || null,
      workplace: ws.includes('hybrid') ? 'hybrid' : remote ? 'remote' : ws ? 'onsite' : '',
      description: stripHtml([j.description, j.responsibilities, j.requirements, j.benefits].filter(Boolean).join(' ')),
      url,
      applyUrl: url,
      postedAt: toIso(j.publishedAt),
      salary: formatSalary({
        min: j.payTransparencyMinSalary,
        max: j.payTransparencyMaxSalary,
        currency: j.payTransparencySalaryCurrency,
        period: j.payTransparencySalaryPayPeriod,
      }),
    };
  });
}
