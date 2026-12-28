import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso, formatSalary } from '../lib/text.mjs';

export async function fetchGreenhouse(c, { titleMatch }) {
  const data = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(c.slug)}/jobs?content=true&pay_transparency=true`);
  // pay_input_ranges only arrive with pay_transparency=true. Several ranges (zones) span min to max.
  return (data.jobs || []).filter((j) => titleMatch(j.title)).map((j) => {
    const offices = (j.offices || []).map((o) => o.name).filter(Boolean);
    const location = [j.location?.name, ...offices].filter(Boolean).join('; ');
    const description = stripHtml(j.content);
    const ranges = (j.pay_input_ranges || []).filter((r) => Number(r.max_cents) > 0 && r.currency_type);
    const cur = ranges[0]?.currency_type;
    const same = ranges.filter((r) => r.currency_type === cur);
    const pay = same.length ? { min: Math.min(...same.map((r) => Number(r.min_cents) || Number(r.max_cents))) / 100, max: Math.max(...same.map((r) => Number(r.max_cents))) / 100, currency: cur } : null;
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title,
      location,
      description,
      url: j.absolute_url,
      // The embed URL serves the form itself; the board URL redirects to custom career sites.
      applyUrl: `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(c.slug)}&token=${j.id}`,
      postedAt: toIso(j.first_published || j.updated_at),
      salary: pay ? formatSalary(pay) : null,
      ...(pay ? { payMin: pay.min, payMax: pay.max, payCurrency: pay.currency } : {}),
    };
  });
}
