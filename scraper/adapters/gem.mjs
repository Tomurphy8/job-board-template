import { getJson } from '../lib/http.mjs';
import { stripHtml, toIso } from '../lib/text.mjs';

// Gem job boards (jobs.gem.com/{slug}). Gem's public Job Board API returns every listed post with its body.
export async function fetchGem(c, { titleMatch }) {
  const rows = await getJson(`https://api.gem.com/job_board/v0/${encodeURIComponent(c.slug)}/job_posts/`);
  if (!Array.isArray(rows)) throw new Error('not a Gem board');
  return rows.filter((j) => j.title && titleMatch(j.title)).map((j) => {
    const offices = (j.offices || []).map((o) => o.location?.name || o.name).filter(Boolean);
    const locs = [...new Set([j.location?.name, ...offices].filter(Boolean))];
    const wp = String(j.location_type || '').toLowerCase();
    return {
      externalId: `${c.slug}:${j.id}`,
      title: j.title.trim(),
      location: locs.join('; '),
      remote: wp === 'remote' ? true : null,
      workplace: wp,
      description: j.content_plain || stripHtml(j.content || ''),
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      postedAt: toIso(j.first_published_at || j.created_at),
      salary: null,
    };
  });
}
