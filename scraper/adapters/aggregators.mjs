// Job boards with public APIs. Each returns raw jobs with a company name attached.
// ctx: { titleMatch, env, terms (profile search terms), places (profile location names, best first), profile }
// A function returns null when it is switched off or its keys are missing (skipped, not failed).
import { getJson, getText } from '../lib/http.mjs';
import { stripHtml, toIso, formatSalary } from '../lib/text.mjs';
import { regionsToLocation } from '../lib/location.mjs';

const uniqBy = (arr, key) => [...new Map(arr.map((x) => [key(x), x])).values()];

// Run several queries against one board; fail only when every query fails.
async function gather(urls, pick, opts) {
  const rows = [];
  let okCount = 0;
  let lastErr;
  for (const u of urls) {
    try {
      rows.push(...(pick(await getJson(u, opts)) || []));
      okCount++;
    } catch (e) { lastErr = e; }
  }
  if (!okCount && lastErr) throw lastErr;
  return rows;
}

// ---- Remote job boards (only when profile.remote.accept is true) -----------------
async function remotive({ titleMatch, terms }) {
  const urls = terms.slice(0, 4).map((q) => `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(q)}&limit=200`);
  const rows = await gather(urls, (d) => d.jobs);
  return uniqBy(rows, (j) => j.id).filter((j) => titleMatch(j.title)).map((j) => ({
    externalId: String(j.id),
    title: j.title,
    company: j.company_name,
    location: regionsToLocation(j.candidate_required_location),
    remote: true,
    employmentType: j.job_type || '',
    description: stripHtml(j.description),
    tags: j.tags,
    url: j.url,
    applyUrl: j.url,
    postedAt: toIso(j.publication_date),
    salary: formatSalary({ text: j.salary }),
  }));
}

async function remoteok({ titleMatch }) {
  const d = await getJson('https://remoteok.com/api');
  return (Array.isArray(d) ? d : []).filter((j) => j.id && j.position && titleMatch(j.position)).map((j) => ({
    externalId: String(j.id),
    title: j.position,
    company: j.company,
    location: regionsToLocation(j.location || 'Worldwide'),
    remote: true,
    description: stripHtml(j.description),
    tags: j.tags,
    url: j.url,
    applyUrl: j.apply_url || j.url,
    postedAt: toIso(j.date),
    salary: formatSalary({ min: j.salary_min, max: j.salary_max, currency: 'USD', period: 'year' }),
  }));
}

async function himalayas({ titleMatch, terms }) {
  const rows = [];
  for (const q of terms.slice(0, 3)) {
    for (let page = 1; page <= 3; page++) {
      const d = await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&page=${page}`);
      rows.push(...(d.jobs || []));
      if ((d.jobs || []).length < 20) break;
    }
  }
  return uniqBy(rows, (j) => j.guid || j.applicationLink).filter((j) => titleMatch(j.title)).map((j) => ({
    externalId: String(j.guid || j.applicationLink),
    title: j.title,
    company: j.companyName,
    location: regionsToLocation(j.locationRestrictions?.length ? j.locationRestrictions : 'Worldwide'),
    remote: true,
    employmentType: j.employmentType || '',
    description: stripHtml(j.description || j.excerpt),
    tags: j.categories,
    url: j.guid || j.applicationLink,
    applyUrl: j.applicationLink || j.guid,
    postedAt: toIso(j.pubDate),
    salary: formatSalary({ min: j.minSalary, max: j.maxSalary, currency: j.currency, period: j.salaryPeriod }),
  }));
}

async function jobicy({ titleMatch, terms }) {
  const urls = terms.slice(0, 4).map((q) => `https://jobicy.com/api/v2/remote-jobs?count=100&tag=${encodeURIComponent(q)}`);
  const rows = await gather(urls, (d) => d.jobs);
  return uniqBy(rows, (j) => j.id).filter((j) => titleMatch(j.jobTitle)).map((j) => ({
    externalId: String(j.id),
    title: stripHtml(j.jobTitle),
    company: stripHtml(j.companyName),
    location: regionsToLocation(j.jobGeo),
    remote: true,
    employmentType: Array.isArray(j.jobType) ? j.jobType.join(' ') : j.jobType || '',
    description: stripHtml(j.jobDescription || j.jobExcerpt),
    tags: j.jobIndustry,
    url: j.url,
    applyUrl: j.url,
    postedAt: toIso(j.pubDate),
    salary: formatSalary({ min: j.annualSalaryMin, max: j.annualSalaryMax, currency: j.salaryCurrency, period: 'year' }),
  }));
}

// We Work Remotely: one RSS feed of every category. Titles read "Company: Role".
async function weworkremotely({ titleMatch }) {
  const xml = await getText('https://weworkremotely.com/remote-jobs.rss');
  const tag = (s, n) => (s.match(new RegExp(`<${n}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${n}>`)) || [])[1]?.trim() || '';
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const raw = stripHtml(tag(m[1], 'title'));
    const cut = raw.indexOf(': ');
    return {
      title: cut > 0 ? raw.slice(cut + 2) : raw,
      company: cut > 0 ? raw.slice(0, cut) : '',
      region: [tag(m[1], 'region'), tag(m[1], 'country')].filter(Boolean).join(', '),
      link: tag(m[1], 'link') || tag(m[1], 'guid'),
      description: stripHtml(tag(m[1], 'description')),
      postedAt: toIso(tag(m[1], 'pubDate')),
    };
  }).filter((j) => j.link && j.company && titleMatch(j.title)).map((j) => ({
    externalId: j.link.split('/').pop(),
    title: j.title,
    company: j.company,
    location: regionsToLocation(j.region || 'Worldwide'),
    remote: true,
    description: j.description,
    url: j.link,
    applyUrl: j.link,
    postedAt: j.postedAt,
    salary: null,
  }));
}

// ---- Keyed UK boards (free keys; skipped when the keys are missing) --------------
// Adzuna free tier: 25 calls a minute and about 250 a day, so one run stays under 25 calls.
async function adzuna({ titleMatch, env, terms, places, profile }) {
  const { ADZUNA_APP_ID: id, ADZUNA_APP_KEY: key } = env;
  if (!id || !key || profile.sources.adzuna === false) return null;
  const country = String(env.ADZUNA_COUNTRY || 'gb').toLowerCase();
  const base = (params) => `https://api.adzuna.com/v1/api/jobs/${country}/search/1?app_id=${encodeURIComponent(id)}&app_key=${encodeURIComponent(key)}&results_per_page=50&max_days_old=30&sort_by=date&content-type=application/json&${params}`;
  const urls = [];
  for (const q of terms.slice(0, 6)) for (const where of places.slice(0, 3)) urls.push(base(`title_only=${encodeURIComponent(q)}&where=${encodeURIComponent(where)}&distance=25`));
  if (profile.remote.accept) for (const q of terms.slice(0, 3)) urls.push(base(`title_only=${encodeURIComponent(q)}&what=remote`));
  const rows = await gather(urls.slice(0, 24), (d) => d.results);
  return uniqBy(rows, (j) => j.id).filter((j) => titleMatch(stripHtml(j.title))).map((j) => ({
    externalId: String(j.id),
    title: stripHtml(j.title),
    company: j.company?.display_name,
    location: [j.location?.display_name, ...(j.location?.area || []).slice(0, 2)].filter(Boolean).join(', '),
    employmentType: [j.contract_time, j.contract_type].filter(Boolean).join(' '),
    description: stripHtml(j.description),
    url: j.redirect_url,
    applyUrl: j.redirect_url,
    postedAt: toIso(j.created),
    salary: String(j.salary_is_predicted) === '1' ? null : formatSalary({ min: j.salary_min, max: j.salary_max, currency: 'GBP', period: 'year' }),
  }));
}

// Reed: search results carry a short teaser, so matched titles get one detail call each (capped per run).
const REED_DETAIL_CAP = 150;
async function reed({ titleMatch, env, terms, places, profile }) {
  const key = env.REED_API_KEY;
  if (!key || profile.sources.reed === false) return null;
  const opts = { headers: { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` } };
  const api = 'https://www.reed.co.uk/api/1.0';
  const urls = [];
  for (const q of terms.slice(0, 6)) for (const where of places.slice(0, 3)) urls.push(`${api}/search?keywords=${encodeURIComponent(q)}&locationName=${encodeURIComponent(where)}&distanceFromLocation=20&resultsToTake=100`);
  if (profile.remote.accept) for (const q of terms.slice(0, 3)) urls.push(`${api}/search?keywords=${encodeURIComponent(`${q} remote`)}&resultsToTake=100`);
  const rows = uniqBy(await gather(urls, (d) => d.results, opts), (j) => j.jobId).filter((j) => titleMatch(j.jobTitle));
  const out = [];
  for (const [i, j] of rows.entries()) {
    let d = null;
    if (i < REED_DETAIL_CAP) { try { d = await getJson(`${api}/jobs/${j.jobId}`, opts); } catch { /* teaser only */ } }
    out.push({
      externalId: String(j.jobId),
      title: j.jobTitle,
      company: j.employerName,
      location: `${j.locationName || ''}, United Kingdom`,
      employmentType: [d?.partTime ? 'part-time' : '', d?.fullTime ? 'full-time' : '', d?.contractType || ''].filter(Boolean).join(' '),
      description: stripHtml(d?.jobDescription || j.jobDescription),
      url: j.jobUrl,
      applyUrl: d?.externalUrl || j.jobUrl,
      postedAt: toIso(d?.datePosted || j.date),
      salary: d?.salary ? String(d.salary) : formatSalary({ min: j.minimumSalary, max: j.maximumSalary, currency: j.currency || 'GBP', period: 'year' }),
    });
  }
  return out;
}

// remoteOnly: runs only when the profile accepts remote work.
export const AGGREGATORS = [
  { name: 'Remotive', run: remotive, remoteOnly: true },
  { name: 'RemoteOK', run: remoteok, remoteOnly: true },
  { name: 'Himalayas', run: himalayas, remoteOnly: true },
  { name: 'Jobicy', run: jobicy, remoteOnly: true },
  { name: 'We Work Remotely', run: weworkremotely, remoteOnly: true },
  { name: 'Adzuna', run: adzuna, keyed: true },
  { name: 'Reed', run: reed, keyed: true },
];
