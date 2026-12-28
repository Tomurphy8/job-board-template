// Board discovery: find a company's job board from its website, or by probing ATS APIs with slug guesses.
// Used by scraper/discover-companies.mjs (grow the universe) and verify-companies.mjs --heal (fix dead boards).
import { getJson, getText, postJson } from './http.mjs';

const UA = 'Mozilla/5.0 (compatible; personal-job-board/1.0)';
const PAGE_TIMEOUT_MS = 12_000;

// ---- Names ---------------------------------------------------------------------
const NOISE = /\b(inc|ltd|limited|llc|plc|gmbh|ag|sa|bv|group|technologies|technology|labs|hq|jobs|careers|the|software|holdings|corp|corporation|co)\b/g;
export const normName = (s = '') => String(s).toLowerCase().replace(/&amp;|&/g, 'and').replace(/\(.*?\)/g, '').replace(NOISE, '').replace(/[^a-z0-9]/g, '');
export const domainStem = (d = '') => String(d).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').split('.')[0] || '';

// True when a board's own name (or website) points at the same company. A website, when the board
// has one, decides it; otherwise the names must match or one must start with the other.
const BOARD_PREFIX = /^\s*(careers?|jobs|work|working|join|life|open roles)\s*(at|with|@)?\s+/i;
const GENERIC_TAIL = /^(ai|io|hq|app|apps|labs?|tech|software|security|networks?|systems|cloud|inc|uk|us|eu|global|international|careers?|jobs|team|talent|hiring|external|group|company|platform|official|ltd|limited|pay|payments|bank|health|data|analytics|online|digital|corp|co)+$/;
export function sameCompany({ name, domain }, { board, website }) {
  if (website && domain) {
    const host = String(website).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');
    const dom = String(domain).toLowerCase().replace(/^www\./, '');
    return host === dom || host.endsWith(`.${dom}`) || dom.endsWith(`.${host}`);
  }
  if (!board) return false;
  const a = normName(name);
  const b = normName(String(board).replace(BOARD_PREFIX, ''));
  const stem = domainStem(domain);
  if (!a || !b) return false;
  if (a === b) return true;
  // One name may extend the other only by a generic word ("Hex" and "Hex Technologies", "Tide" and
  // "Tide UK"); "Axle" against "Axle Energy" is a different company.
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short) && GENERIC_TAIL.test(long.slice(short.length))) return true;
  return stem.length >= 4 && b === stem;
}

// Slug guesses, most likely first: "Clarity AI" + clarity.ai -> clarityai, clarity-ai, clarity.
export function slugGuesses({ name, domain, slugs = [] }) {
  const base = String(name).toLowerCase().replace(/\(.*?\)/g, '').replace(/&/g, 'and').replace(/[^a-z0-9 .-]/g, '').trim();
  const words = base.split(/[\s.]+/).filter(Boolean);
  const stem = domainStem(domain);
  const tld = String(domain || '').toLowerCase().split('.').slice(1).join('');
  const out = [...slugs, words.join(''), words.join('-'), stem];
  if (tld && ['io', 'ai', 'co', 'app', 'tech', 'dev'].includes(tld)) out.push(`${stem}${tld}`);
  out.push(`${words.join('')}hq`);
  return [...new Set(out.filter((s) => s && s.length >= 2 && s.length <= 60))];
}

// ---- Relevance ------------------------------------------------------------------
// Callers pass { title(t), location(loc) } built from profile.json, so "matching" means what the scan keeps.
const NO_RELEVANCE = { title: () => false, location: () => false };

// ---- Probes: one per ATS. Each returns { board?, website?, jobs: [{ title, location, text? }] } or throws. ----
const has = (s, re) => re.test(String(s || ''));
const ASHBY_ORG_Q = 'query ApiOrganizationFromHostedJobsPageName($organizationHostedJobsPageName: String!, $searchContext: OrganizationSearchContext) { organization: organizationFromHostedJobsPageName(organizationHostedJobsPageName: $organizationHostedJobsPageName, searchContext: $searchContext) { name publicWebsite } }';

export const PROBES = {
  async greenhouse({ slug }) {
    const meta = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}`);
    const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`);
    if (!Array.isArray(d?.jobs)) throw new Error('no jobs array');
    return { board: meta?.name, jobs: d.jobs.map((j) => ({ title: j.title, location: j.location?.name || '' })) };
  },
  async ashby({ slug }) {
    const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`);
    if (!Array.isArray(d?.jobs)) throw new Error('no jobs array');
    let org = null;
    try {
      org = (await postJson('https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiOrganizationFromHostedJobsPageName', {
        operationName: 'ApiOrganizationFromHostedJobsPageName',
        variables: { organizationHostedJobsPageName: slug, searchContext: 'JobBoard' },
        query: ASHBY_ORG_Q,
      }))?.data?.organization;
    } catch { /* name check falls back to the job text */ }
    return {
      board: org?.name,
      website: org?.publicWebsite,
      jobs: d.jobs.map((j) => ({ title: j.title, location: [j.location, ...(j.secondaryLocations || []).map((s) => s.location), j.isRemote ? 'Remote' : ''].filter(Boolean).join(' / ') })),
    };
  },
  async lever({ slug, region }) {
    const hosts = region === 'eu' ? ['api.eu.lever.co'] : ['api.lever.co', 'api.eu.lever.co'];
    let lastErr;
    for (const h of hosts) {
      try {
        const d = await getJson(`https://${h}/v0/postings/${encodeURIComponent(slug)}?mode=json`);
        if (!Array.isArray(d)) throw new Error('no postings array');
        return {
          region: h.includes('.eu.') ? 'eu' : undefined,
          jobs: d.map((j) => ({ title: j.text, location: [j.categories?.location, ...(j.categories?.allLocations || []), j.workplaceType].filter(Boolean).join(' / '), text: `${j.descriptionPlain || ''} ${j.additionalPlain || ''}`.slice(0, 4000) })),
        };
      } catch (e) { lastErr = e; if (e.status !== 404) throw e; }
    }
    throw lastErr;
  },
  async workable({ slug }) {
    const d = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(slug)}`);
    if (!Array.isArray(d?.jobs)) throw new Error('no jobs array');
    return { board: d.name, jobs: d.jobs.map((j) => ({ title: j.title, location: [...(j.locations || []).map((l) => [l.city, l.country].filter(Boolean).join(', ')), j.telecommuting ? 'Remote' : ''].filter(Boolean).join(' / ') })) };
  },
  async smartrecruiters({ slug }) {
    const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?limit=100`);
    // Unknown slugs answer 200 with totalFound 0, so an empty board cannot be told apart from a wrong slug.
    if (!(d?.totalFound > 0)) throw new Error('totalFound 0');
    return { board: d.content[0]?.company?.name, jobs: d.content.map((j) => ({ title: j.name, location: [j.location?.city, j.location?.country, j.location?.remote ? 'Remote' : ''].filter(Boolean).join(' / ') })) };
  },
  async recruitee({ slug }) {
    const d = await getJson(`https://${slug}.recruitee.com/api/offers`);
    if (!Array.isArray(d?.offers)) throw new Error('no offers array');
    return { board: d.offers[0]?.company_name, jobs: d.offers.map((j) => ({ title: j.title, location: [j.location, j.country, j.remote ? 'Remote' : ''].filter(Boolean).join(' / ') })) };
  },
  async personio({ slug }) {
    const x = await getText(`https://${slug}.jobs.personio.de/xml`);
    if (!x.includes('<workzag-jobs')) throw new Error('not a Personio feed');
    const tag = (s, n) => (s.match(new RegExp(`<${n}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${n}>`)) || [])[1]?.trim() || '';
    return { jobs: [...x.matchAll(/<position>([\s\S]*?)<\/position>/g)].map((m) => ({ title: tag(m[1], 'name'), location: tag(m[1], 'office'), text: tag(m[1], 'value').slice(0, 2000) })) };
  },
  async teamtailor({ slug }) {
    const d = await getJson(`https://${slug}.teamtailor.com/jobs.json`);
    if (!Array.isArray(d?.items)) throw new Error('no items array');
    return { board: d.title, jobs: d.items.map((j) => ({ title: j.title, location: '' })) };
  },
  async pinpoint({ slug }) {
    const d = await getJson(`https://${slug}.pinpointhq.com/postings.json`);
    if (!Array.isArray(d?.data)) throw new Error('no data array');
    if (has(JSON.stringify(d.data).slice(0, 20000), /\b(lumbersexual|wayfarers|kinfolk|schlitz|banh mi|thundercats)\b/i)) throw new Error('demo board');
    return { jobs: d.data.map((j) => ({ title: j.title, location: [j.location?.name, j.location?.city, j.workplace_type === 'remote' ? 'Remote' : ''].filter(Boolean).join(' / '), text: String(j.description || '').slice(0, 2000) })) };
  },
  async bamboohr({ slug }) {
    const d = await getJson(`https://${slug}.bamboohr.com/careers/list`);
    if (!Array.isArray(d?.result)) throw new Error('not a board');
    return { board: d.meta?.companyName, jobs: d.result.map((j) => ({ title: j.jobOpeningName, location: [j.location?.city, j.location?.country, j.isRemote ? 'Remote' : ''].filter(Boolean).join(' / ') })) };
  },
  async hibob({ slug }) {
    const d = await getJson(`https://${slug}.careers.hibob.com/api/job-ad`, { headers: { companyidentifier: slug } });
    if (!Array.isArray(d?.jobAdDetails)) throw new Error('not a HiBob site');
    return { jobs: d.jobAdDetails.map((j) => ({ title: j.title, location: [j.site, j.country, j.workspaceType].filter(Boolean).join(' / ') })) };
  },
  async rippling({ slug }) {
    const d = await getJson(`https://api.rippling.com/platform/api/ats/v1/board/${encodeURIComponent(slug)}/jobs`);
    if (!Array.isArray(d)) throw new Error('not a Rippling board');
    return { jobs: d.map((j) => ({ title: j.name, location: j.workLocation?.label || '' })) };
  },
  async workday({ tenant, wd, site }) {
    const d = await postJson(`https://${tenant}.${wd}.myworkdayjobs.com/wday/cxs/${tenant}/${site}/jobs`, { appliedFacets: {}, limit: 20, offset: 0, searchText: '' });
    if (!Array.isArray(d?.jobPostings)) throw new Error('no jobPostings');
    return { total: d.total, jobs: d.jobPostings.map((j) => ({ title: j.title, location: j.locationsText || '' })) };
  },
};

// ATSes whose APIs carry a company name (or website) we can check a guessed slug against.
const NAMED = new Set(['greenhouse', 'ashby', 'workable', 'smartrecruiters', 'recruitee', 'teamtailor']);
// Guess order for slug probing: the most common boards first. Lever and Pinpoint carry no
// company name, so they need the name in the job text. Workable rate-limits hard, so it is found
// from careers pages only.
export const GUESS_ORDER = ['greenhouse', 'ashby', 'lever', 'smartrecruiters', 'recruitee', 'teamtailor', 'pinpoint'];
const MAX_GUESSES = 4;

// ---- Careers-page sniffing ----------------------------------------------------------
const LINK_RULES = [
  { ats: 'greenhouse', re: /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?for=)?([a-z0-9_-]+)/gi, skip: /\.eu\.greenhouse/i },
  { ats: 'lever', re: /jobs\.(eu\.)?lever\.co\/([a-z0-9_.-]+)/gi },
  { ats: 'ashby', re: /jobs\.ashbyhq\.com\/([A-Za-z0-9_.%-]+)/gi },
  { ats: 'workable', re: /apply\.workable\.com\/(?:api\/v\d\/widget\/accounts\/)?([a-z0-9_-]+)/gi },
  { ats: 'smartrecruiters', re: /(?:careers|jobs)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/gi },
  { ats: 'recruitee', re: /\b([a-z0-9-]+)\.recruitee\.com/gi },
  { ats: 'personio', re: /\b([a-z0-9-]+)\.jobs\.personio\.(?:de|com)/gi },
  { ats: 'teamtailor', re: /\b([a-z0-9-]+)\.teamtailor\.com/gi },
  { ats: 'pinpoint', re: /\b([a-z0-9-]+)\.pinpointhq\.com/gi },
  { ats: 'bamboohr', re: /\b([a-z0-9-]+)\.bamboohr\.com/gi },
  { ats: 'hibob', re: /\b([a-z0-9-]+)\.careers\.hibob\.com/gi },
  { ats: 'rippling', re: /ats\.rippling\.com\/([a-z0-9_-]+)|data-job-board-id="([a-z0-9_-]+)"/gi },
  { ats: 'workday', re: /\b([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/g },
];
const ANY_ATS_RE = new RegExp(LINK_RULES.map((r) => r.re.source).join('|'), 'i');
const BAD_SLUGS = new Set(['embed', 'jobs', 'api', 'www', 'static', 'assets', 'cdn', 'app', 'careers', 'job', 'v1', 'v0', 'js', 'css', 'images', 'img', 'blog', 'help', 'support', 'status', 'go', 'boards', 'job_board', 'wday', 'en-us', 'en-gb']);
const UNSUPPORTED_RE = /\b(breezy\.hr|jobvite\.com|icims\.com|comeet\.(?:com|co)|homerun\.co|join\.com\/companies|jobs\.gem\.com|oraclecloud\.com\/hcmUI|successfactors\.(?:com|eu)|taleo\.net|eightfold\.ai|avature\.net|jobylon\.com|softgarden\.io|zohorecruit|freshteam\.com|applytojob\.com|dover\.com\/apply|welcometothejungle\.com|polymer\.co|workforcenow\.adp\.com)/i;

async function fetchPage(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS), headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
    const text = res.ok ? (await res.text()).slice(0, 1_500_000) : '';
    return { ok: res.ok, url: res.url, text: `${res.url}\n${text}` };
  } catch {
    return { ok: false, url, text: '' };
  }
}

// Every ATS link on a page, as { ats, slug, wd?, site?, region?, hits }.
export function extractBoards(html) {
  const found = new Map();
  for (const rule of LINK_RULES) {
    for (const m of html.matchAll(rule.re)) {
      if (rule.skip?.test(m[0])) continue;
      let entry;
      if (rule.ats === 'workday') entry = { ats: 'workday', tenant: m[1].toLowerCase(), wd: m[2], site: m[3], slug: m[1].toLowerCase() };
      else if (rule.ats === 'lever') entry = { ats: 'lever', slug: m[2], ...(m[1] ? { region: 'eu' } : {}) };
      else entry = { ats: rule.ats, slug: decodeURIComponent(m[1] || m[2] || '') };
      if (!entry.slug || BAD_SLUGS.has(entry.slug.toLowerCase())) continue;
      if (rule.ats === 'workday' && /^(wday|job|details)$/i.test(entry.site)) continue;
      if (rule.ats !== 'ashby' && rule.ats !== 'smartrecruiters' && rule.ats !== 'workday') entry.slug = entry.slug.toLowerCase();
      const key = `${entry.ats}:${entry.slug}:${entry.site || ''}`;
      const cur = found.get(key);
      if (cur) cur.hits++;
      else found.set(key, { ...entry, hits: 1 });
    }
  }
  return [...found.values()];
}

const CAREER_PATHS = ['/careers', '/jobs', '/careers/', '/company/careers', '/about/careers', '/join-us', '/join', '/work-with-us', '/about-us/careers', '/en/careers', '/company/jobs'];

// Fetch the home page and careers pages until one names an ATS board.
export async function sniffCareers(domain, { maxPages = 6 } = {}) {
  const host = String(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const pages = [`https://${host}`, ...CAREER_PATHS.map((p) => `https://${host}${p}`)];
  const seen = new Set();
  const unsupported = new Set();
  let fetched = 0;
  const queue = [...pages];
  while (queue.length && fetched < maxPages + 2) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const page = await fetchPage(url);
    fetched++;
    // A site that does not answer on its home page will not answer on /careers either.
    if (fetched === 1 && !page.text) break;
    if (!page.text) continue;
    const boards = extractBoards(page.text);
    const unsup = page.text.match(UNSUPPORTED_RE);
    if (unsup) unsupported.add(unsup[1].toLowerCase());
    if (boards.length) return { boards, from: page.url, unsupported: [...unsupported] };
    // From the home page, follow links that look like a careers page (one hop, same site or a careers subdomain).
    if (fetched === 1) {
      const links = [...page.text.matchAll(/href="([^"#]+)"/gi)].map((m) => m[1])
        .filter((h) => /career|jobs|join-us|work-with-us|vacanc|hiring|open-roles|openings/i.test(h))
        .map((h) => { try { return new URL(h, page.url || `https://${host}`).toString(); } catch { return null; } })
        .filter((u) => u && /^https?:/.test(u) && (new URL(u).host.endsWith(host.replace(/^www\./, '')) || ANY_ATS_RE.test(u) || UNSUPPORTED_RE.test(u)));
      const direct = extractBoards(links.join('\n'));
      if (direct.length) return { boards: direct, from: page.url, unsupported: [...unsupported] };
      queue.unshift(...[...new Set(links)].slice(0, 3));
    }
  }
  return { boards: [], unsupported: [...unsupported] };
}

// ---- Verification -------------------------------------------------------------------
function summarise(res, relevance = NO_RELEVANCE) {
  const jobs = res.jobs || [];
  return {
    jobs: res.total ?? jobs.length,
    localJobs: jobs.filter((j) => relevance.location(j.location)).length,
    matching: jobs.filter((j) => relevance.title(j.title) && relevance.location(j.location)).length,
  };
}

// Probe one board; returns { ok, entry, board, ... } where entry is ready for companies.json.
export async function probeBoard(company, cand, { requireName = false, relevance } = {}) {
  const probe = PROBES[cand.ats];
  if (!probe) return { ok: false, error: `no probe for ${cand.ats}` };
  try {
    const res = await probe(cand);
    let named = sameCompany(company, res);
    // Boards without a name field: accept when the company name shows up in the job text.
    if (!named && !NAMED.has(cand.ats) && res.jobs?.length) {
      const n = normName(company.name);
      named = n.length >= 4 && res.jobs.some((j) => normName(j.text || '').includes(n));
    }
    if (requireName && !named) return { ok: false, error: `name mismatch (${res.board || 'no name'})`, board: res.board };
    const entry = { name: company.name, ats: cand.ats, slug: cand.slug };
    if (cand.ats === 'workday') Object.assign(entry, { tenant: cand.tenant, wd: cand.wd, site: cand.site });
    if (cand.ats === 'lever' && (res.region || cand.region) === 'eu') entry.region = 'eu';
    if (company.sector) entry.sector = company.sector;
    if (company.domain) entry.domain = company.domain;
    return { ok: true, entry, board: res.board, named, ...summarise(res, relevance) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// Full discovery for one company: careers page first, then slug guesses with a name check.
export async function discoverBoard(company, { sniff = true, guess = true, guessOrder = GUESS_ORDER, relevance } = {}) {
  const tried = [];
  let unsupported = [];
  if (sniff && company.domain) {
    const s = await sniffCareers(company.domain);
    unsupported = s.unsupported;
    // Prefer links whose slug looks like the company, then the most repeated link.
    const n = normName(company.name);
    const stem = domainStem(company.domain);
    const ranked = s.boards
      .map((b) => ({ ...b, like: normName(b.slug).includes(stem) || stem.includes(normName(b.slug)) || normName(b.slug).includes(n) || n.includes(normName(b.slug)) }))
      .sort((a, b) => b.like - a.like || b.hits - a.hits);
    for (const b of ranked.slice(0, 3)) {
      // A page that lists several boards (a job aggregator, a portfolio page) needs the slug to look like the company.
      if (!b.like && ranked.length > 2) continue;
      const r = await probeBoard(company, b, { requireName: false, relevance });
      tried.push(`${b.ats}:${b.slug}`);
      if (r.ok) return { ...r, via: 'careers-page', from: s.from };
    }
  }
  if (guess) {
    for (const slug of slugGuesses(company).slice(0, MAX_GUESSES)) {
      for (const ats of guessOrder) {
        if (tried.includes(`${ats}:${slug}`)) continue;
        tried.push(`${ats}:${slug}`);
        const r = await probeBoard(company, { ats, slug }, { requireName: true, relevance });
        if (r.ok) return { ...r, via: 'slug-guess' };
      }
    }
  }
  return { ok: false, tried: tried.length, unsupported };
}
