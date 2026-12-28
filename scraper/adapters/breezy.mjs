import { getJson, getText, safeFeedUrl } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

// Breezy HR boards ({slug}.breezy.hr). The JSON list has no body, so matched titles get one page fetch.
const DESC_RE = /<div class="description"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i;

export async function fetchBreezy(c, { titleMatch }) {
  const host = c.host || `${c.slug}.breezy.hr`;
  const hosts = [host, `${c.slug}.breezy.hr`];
  const rows = await getJson(`https://${host}/json`);
  if (!Array.isArray(rows)) throw new Error('not a Breezy board');
  const out = [];
  // Job page fetches stay on this board's own host.
  for (const j of rows.filter((x) => x.name && titleMatch(x.name)).map((x) => ({ ...x, url: safeFeedUrl(x.url, hosts) })).filter((x) => x.url)) {
    let description = '';
    try {
      const html = await getText(j.url, { allowHosts: hosts });
      description = stripHtml((html.match(DESC_RE) || [])[1] || html.replace(/<(script|style|header|nav|footer)[\s\S]*?<\/\1>/gi, ' '));
    } catch { /* list row is enough to keep or drop */ }
    const locs = [j.location, ...(j.locations || [])].filter(Boolean);
    const names = [...new Set(locs.map((l) => [l.name, l.is_remote ? 'Remote' : ''].filter(Boolean).join(', ')))];
    out.push({
      externalId: `${c.slug}:${j.id}`,
      title: j.name,
      location: names.join('; '),
      remote: locs.some((l) => l.is_remote) || null,
      employmentType: j.type?.name || '',
      description,
      url: j.url,
      applyUrl: `${j.url.replace(/\/$/, '')}/apply`,
      postedAt: toIso(j.published_date),
      salary: j.salary ? String(j.salary) : null,
      company: j.company?.name || undefined,
    });
  }
  return out;
}
