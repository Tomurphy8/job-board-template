import { postJson, getJson } from '../lib/http.mjs';
import { stripHtml, toIso, relativeToIso } from '../lib/text.mjs';

// Workday caps a page at 20 rows, so the scan searches the profile's role titles (profile.mjs searchTerms)
// instead of paging the whole board.
const INSTANCES = ['wd1', 'wd3', 'wd5', 'wd12', 'wd103', 'wd2', 'wd10'];

// companies.json may carry the instance as `wd`, inside `tenant` ("acme.wd5") or in a `url`.
function resolve(c) {
  let tenant = c.tenant || c.slug;
  let wd = c.wd || c.wdN || c.instance || null;
  const fromUrl = String(c.url || c.host || '').match(/([\w-]+)\.(wd\d+)\.myworkdayjobs\.com(?:\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+))?/);
  if (fromUrl) { tenant = tenant || fromUrl[1]; wd = wd || fromUrl[2]; }
  if (/\.wd\d+$/.test(tenant)) [tenant, wd] = [tenant.split('.')[0], wd || tenant.split('.')[1]];
  const site = c.site || fromUrl?.[3];
  if (!site) throw new Error(`workday ${c.name}: site missing`);
  return { tenant, wd, site };
}

async function search(base, searchText) {
  const out = [];
  // Results come back by relevance, so three pages per search hold the matching titles and keep the
  // request count low enough for tenants that rate-limit.
  for (let offset = 0; offset < 60; offset += 20) {
    const data = await postJson(`${base}/jobs`, { appliedFacets: {}, limit: 20, offset, searchText });
    out.push(...(data.jobPostings || []));
    if ((data.jobPostings || []).length < 20 || offset + 20 >= (data.total || 0)) break;
  }
  return out;
}

export async function fetchWorkday(c, { titleMatch, searches = [] }) {
  if (!searches.length) throw new Error('workday: no search terms (profile.roles is empty)');
  const { tenant, site } = resolve(c);
  let { wd } = resolve(c);
  let postings = [];
  const instances = wd ? [wd] : INSTANCES;
  let lastErr;
  for (const inst of instances) {
    try {
      const base = `https://${tenant}.${inst}.myworkdayjobs.com/wday/cxs/${tenant}/${site}`;
      postings = await search(base, searches[0]);
      wd = inst;
      for (const q of searches.slice(1)) postings.push(...(await search(base, q)));
      lastErr = null;
      break;
    } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;

  const base = `https://${tenant}.${wd}.myworkdayjobs.com/wday/cxs/${tenant}/${site}`;
  const seen = new Set();
  const out = [];
  for (const p of postings) {
    if (!p.externalPath || seen.has(p.externalPath) || !titleMatch(p.title)) continue;
    seen.add(p.externalPath);
    let info = {};
    // externalPath comes from the feed, so the detail fetch is held to the tenant's own host.
    try { info = (await getJson(`${base}${p.externalPath}`, { allowHosts: [`${tenant}.${wd}.myworkdayjobs.com`] })).jobPostingInfo || {}; } catch { /* list data only */ }
    const location = [info.location || p.locationsText, ...(info.additionalLocations || []), info.country?.descriptor].filter(Boolean).join('; ');
    const url = info.externalUrl || `https://${tenant}.${wd}.myworkdayjobs.com/en-US/${site}${p.externalPath}`;
    out.push({
      externalId: `${tenant}:${info.jobReqId || p.bulletFields?.[0] || p.externalPath}`,
      title: info.title || p.title,
      location,
      workplace: info.remoteType || '',
      description: stripHtml(info.jobDescription || ''),
      url,
      applyUrl: `${url.replace(/\/$/, '')}/apply`,
      postedAt: toIso(info.startDate) || relativeToIso(p.postedOn),
      salary: null,
    });
  }
  return out;
}
