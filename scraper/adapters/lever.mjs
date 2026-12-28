import { getJson } from '../lib/http.mjs';
import { toIso, formatSalary, stripHtml } from '../lib/text.mjs';

async function list(slug, region) {
  const hosts = region === 'eu' ? ['api.eu.lever.co'] : region === 'us' ? ['api.lever.co'] : ['api.lever.co', 'api.eu.lever.co'];
  let lastErr;
  for (const h of hosts) {
    try {
      return await getJson(`https://${h}/v0/postings/${encodeURIComponent(slug)}?mode=json`);
    } catch (e) {
      lastErr = e;
      if (e.status !== 404) throw e;
    }
  }
  throw lastErr;
}

export async function fetchLever(c, { titleMatch }) {
  const data = await list(c.slug, c.region);
  return (data || []).filter((j) => titleMatch(j.text)).map((j) => {
    const cats = j.categories || {};
    const locs = [cats.location, ...(cats.allLocations || []), j.country].filter(Boolean);
    const lists = (j.lists || []).map((l) => `${l.text}. ${stripHtml(l.content)}`).join(' ');
    const sr = j.salaryRange;
    const yearly = sr && Number(sr.max) > 0 && sr.currency && /year|annual/i.test(sr.interval || '');
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.text,
      location: [...new Set(locs)].join('; '),
      workplace: j.workplaceType,
      employmentType: cats.commitment || '',
      description: `${j.descriptionPlain || ''} ${lists} ${j.additionalPlain || ''}`.replace(/\s+/g, ' ').trim(),
      url: j.hostedUrl,
      applyUrl: j.applyUrl || `${j.hostedUrl}/apply`,
      postedAt: toIso(j.createdAt),
      salary: sr ? formatSalary({ min: sr.min, max: sr.max, currency: sr.currency, period: sr.interval }) : null,
      ...(yearly ? { payMin: Number(sr.min) || Number(sr.max), payMax: Number(sr.max), payCurrency: sr.currency } : {}),
    };
  });
}
