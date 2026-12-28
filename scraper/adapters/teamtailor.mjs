import { getJson, getText, safeFeedUrl } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

// Teamtailor's public feed (jobs.json) is a JSON Feed: it carries the title, URL, date and body,
// but not the location. The job page holds a JobPosting JSON-LD block plus a "Remote status" line,
// so matched titles get one extra page fetch each.
const LD_RE = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/i;
const REMOTE_STATUS_RE = /Locations?\s+(.{0,120}?)\s+Remote status\s+(Fully Remote|Temporarily Remote|Hybrid|On-site|Onsite)/i;

function placeString(place) {
  const a = place?.address || {};
  return [a.addressLocality, a.addressRegion === 'Europe' ? null : a.addressRegion, a.addressCountry].filter(Boolean).join(', ');
}

async function pageDetail(url, hosts) {
  const html = await getText(url, { allowHosts: hosts });
  const out = { location: '', workplace: '', remote: null, postedAt: null, applyUrl: null };
  const ld = html.match(LD_RE);
  if (ld) {
    try {
      const j = JSON.parse(ld[1]);
      out.location = [].concat(j.jobLocation || []).map(placeString).filter(Boolean).join('; ');
      out.postedAt = toIso(j.datePosted);
      if (j.jobLocationType === 'TELECOMMUTE') { out.remote = true; out.workplace = 'remote'; }
    } catch { /* malformed block: fall back to the rendered text */ }
  }
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(REMOTE_STATUS_RE);
  if (m) {
    if (!out.location) out.location = m[1].trim();
    const status = m[2].toLowerCase();
    if (status === 'hybrid') out.workplace = 'hybrid';
    else if (status.includes('remote')) { out.workplace = 'remote'; out.remote = true; }
    else if (!out.workplace) out.workplace = 'onsite';
  }
  const apply = html.match(/href="([^"]*\/jobs\/\d+[^"]*\/applications\/new[^"]*)"/i);
  if (apply) out.applyUrl = safeFeedUrl(new URL(apply[1], url).toString(), hosts);
  return out;
}

export async function fetchTeamtailor(c, { titleMatch }) {
  const host = c.host || `${c.slug}.teamtailor.com`;
  // Job page fetches stay on this board: its own host or its teamtailor.com subdomain.
  const hosts = [host, `${c.slug}.teamtailor.com`];
  const feed = await getJson(`https://${host}/jobs.json`);
  const matched = (feed.items || []).filter((j) => titleMatch(j.title)).map((j) => ({ ...j, url: safeFeedUrl(j.url, hosts) })).filter((j) => j.url);
  const out = [];
  for (const j of matched) {
    let detail = { location: '', workplace: '', remote: null, postedAt: null, applyUrl: null };
    try { detail = await pageDetail(j.url, hosts); } catch { /* keep the listing, let the location filter drop it */ }
    const id = String(j.id || j.url).split('/').pop();
    out.push({
      externalId: `${c.slug}:${id}`,
      title: j.title,
      location: detail.location,
      remote: detail.remote,
      workplace: detail.workplace,
      description: stripHtml(j.content_html || j.summary || ''),
      url: j.url,
      applyUrl: detail.applyUrl || `${j.url.replace(/\/$/, '')}/applications/new`,
      postedAt: detail.postedAt || toIso(j.date_published),
      salary: null,
      company: feed.title || undefined,
    });
  }
  return out;
}
