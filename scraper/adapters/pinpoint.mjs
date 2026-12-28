import { getJson } from '../lib/http.mjs';
import { stripHtml, formatSalary } from '../lib/text.mjs';

// Pinpoint ships demo boards seeded with hipster-ipsum copy; a board carrying it is not a real feed.
const DEMO_RE = /\b(lumbersexual|wayfarers|kinfolk|schlitz|banh mi|poutine|thundercats|cold-pressed|pok pok|selvage|godard|shoreditch helvetica)\b/i;

export async function fetchPinpoint(c, { titleMatch }) {
  const host = c.host || `${c.slug}.pinpointhq.com`;
  const data = await getJson(`https://${host}/postings.json`);
  const rows = Array.isArray(data?.data) ? data.data : [];
  if (rows.some((j) => DEMO_RE.test(`${j.description || ''} ${j.benefits || ''}`))) return [];
  return rows.filter((j) => titleMatch(j.title)).map((j) => {
    const l = j.location || {};
    const location = [l.name, l.city, l.province].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    const wp = String(j.workplace_type || '').toLowerCase();
    const url = j.url || `https://${host}/en/postings/${j.id}`;
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location: [location, wp === 'remote' ? 'Remote' : ''].filter(Boolean).join('; '),
      remote: wp === 'remote' ? true : null,
      workplace: wp,
      description: stripHtml([j.description, j.key_responsibilities, j.skills_knowledge_expertise].filter(Boolean).join(' ')),
      url,
      applyUrl: `${url.replace(/\/$/, '')}/apply`,
      postedAt: null,
      salary: formatSalary({
        min: Number(j.compensation_minimum) || 0,
        max: Number(j.compensation_maximum) || 0,
        currency: j.compensation_currency,
        period: j.compensation_frequency,
        text: j.compensation_visible && !j.compensation_minimum ? j.compensation : undefined,
      }),
    };
  });
}
