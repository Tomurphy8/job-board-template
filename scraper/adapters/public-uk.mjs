// UK public-sector job boards with public feeds. Both are off by default; switch them on in profile.sources.
//
// Teaching Vacancies (Department for Education): https://teaching-vacancies.service.gov.uk/api/v1/jobs.json
//   Open Government Licence. The API terms add one rule: you must not charge a fee for contacting, interviewing
//   or hiring anyone who answers a listing you reused. A personal job board charges nothing.
// NHS Jobs (NHS Business Services Authority): https://www.jobs.nhs.uk/api/v1/search_xml
//   The site's acceptable use terms allow downloads of extracts for personal, non-commercial use only and forbid
//   republishing. Use it for a private board for one person, never for a shared or public site.
// Parsers are pure functions, covered by tests/adapters.test.mjs.
import { getJson, getText } from '../lib/http.mjs';
import { stripHtml, toIso, decodeEntities } from '../lib/text.mjs';

// ---- Teaching Vacancies -------------------------------------------------------
const TV_API = 'https://teaching-vacancies.service.gov.uk/api/v1/jobs.json';
const TV_MAX_PAGES = 120;

export function parseTeachingVacancy(j) {
  const a = j?.jobLocation?.address || {};
  const org = j?.hiringOrganization || {};
  const sal = j?.baseSalary?.value || {};
  const salaryText = typeof sal.value === 'string' ? sal.value.replace(/[,\s]+$/, '') : sal.value != null ? String(sal.value) : '';
  return {
    externalId: String(j.url || `${org.identifier}:${j.title}`).split('/').pop(),
    title: String(j.title || '').trim(),
    company: org.name || '',
    location: [a.addressLocality, a.addressRegion, a.postalCode, a.addressCountry === 'GB' ? 'United Kingdom' : a.addressCountry].filter(Boolean).join(', '),
    employmentType: Array.isArray(j.employmentType) ? j.employmentType.join(' ') : j.employmentType || '',
    description: stripHtml(j.description || ''),
    url: j.url,
    applyUrl: j.url,
    postedAt: toIso(j.datePosted),
    closesAt: toIso(j.validThrough),
    salary: salaryText ? `${salaryText}${/year/i.test(sal.unitText || '') && !/year|annum|fte/i.test(salaryText) ? ' a year' : ''}` : null,
    companySector: 'Education',
    tags: [j.occupationalCategory, j.industry].filter(Boolean),
  };
}

async function teachingVacancies({ titleMatch, profile }) {
  if (!profile.sources.teachingVacancies) return null;
  const out = [];
  for (let page = 1; page <= TV_MAX_PAGES; page++) {
    const d = await getJson(`${TV_API}?page=${page}`);
    for (const j of d.data || []) if (titleMatch(j.title)) out.push(parseTeachingVacancy(j));
    if (!d.links?.next) break;
  }
  return out;
}

// ---- NHS Jobs -----------------------------------------------------------------
const NHS_API = 'https://www.jobs.nhs.uk/api/v1/search_xml';
const NHS_MAX_PAGES = 5;
const tag = (xml, name) => {
  const m = String(xml).match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim() : '';
};

// "£25760.00 to £27476.00" -> "£25,760 to £27,476 a year"; "£12.37 to £13.11" -> "£12.37 to £13.11 an hour".
// NHS Jobs gives no unit, so a figure under £200 is read as an hourly rate.
export function nhsSalary(s = '') {
  const nums = [...String(s).matchAll(/£\s?([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1].replace(/,/g, '')));
  if (!nums.length) return s || null;
  const hourly = /hour|hr\b/i.test(s) || nums[0] < 200;
  const f = (n) => (hourly ? `£${n.toFixed(2)}` : `£${Math.round(n).toLocaleString('en-GB')}`);
  const range = nums.length > 1 && nums[0] !== nums[1] ? `${f(nums[0])} to ${f(nums[1])}` : f(nums[0]);
  return hourly ? `${range} an hour` : nums[0] >= 5000 ? `${range} a year` : range;
}

export function parseNhsXml(xml = '') {
  const jobs = [...String(xml).matchAll(/<vacancyDetails>([\s\S]*?)<\/vacancyDetails>/g)].map(([, b]) => ({
    externalId: tag(b, 'reference') || tag(b, 'id'),
    title: tag(b, 'title'),
    company: tag(b, 'employer'),
    location: [...b.matchAll(/<location>([\s\S]*?)<\/location>/g)].map((m) => decodeEntities(m[1]).trim()).filter(Boolean).map((l) => `${l}, United Kingdom`).join('; '),
    employmentType: tag(b, 'type'),
    description: stripHtml(tag(b, 'description')),
    url: tag(b, 'url'),
    applyUrl: tag(b, 'url'),
    postedAt: toIso(tag(b, 'postDate').replace(/(\.\d{3})\d+$/, '$1')),
    closesAt: toIso(tag(b, 'closeDate')),
    salary: nhsSalary(tag(b, 'salary')),
    companySector: 'Healthcare',
  }));
  return { jobs, totalPages: Number(tag(xml, 'totalPages')) || 1 };
}

async function nhsJobs({ titleMatch, terms, places, profile }) {
  if (!profile.sources.nhsJobs) return null;
  const out = new Map();
  const wheres = places.length ? places.slice(0, 3) : [''];
  for (const q of terms.slice(0, 5)) {
    for (const where of wheres) {
      for (let page = 1; page <= NHS_MAX_PAGES; page++) {
        const qs = new URLSearchParams({ keyword: q, page: String(page) });
        if (where) { qs.set('location', where); qs.set('distance', '20'); }
        const { jobs, totalPages } = parseNhsXml(await getText(`${NHS_API}?${qs}`));
        for (const j of jobs) if (j.externalId && titleMatch(j.title)) out.set(j.externalId, j);
        if (page >= totalPages) break;
      }
    }
  }
  return [...out.values()];
}

export const PUBLIC_UK = [
  { name: 'Teaching Vacancies', run: teachingVacancies },
  { name: 'NHS Jobs', run: nhsJobs },
];
