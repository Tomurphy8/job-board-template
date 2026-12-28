// Any RSS or Atom jobs feed (a council, a university, a charity). companies.json entry:
//   { "name": "Example Borough Council", "ats": "rss", "url": "https://example.gov.uk/jobs.rss", "location": "Exampleton", "sector": "Local government" }
// "location" fills in when an item names no place. Check the site's terms before you add a feed.
// parseFeed is a pure function, covered by tests/adapters.test.mjs.
import { getText } from '../lib/http.mjs';
import { stripHtml, toIso, decodeEntities } from '../lib/text.mjs';

const tagOf = (s, n) => {
  const m = String(s).match(new RegExp(`<${n}(?:\\s[^>]*)?>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${n}>`, 'i'));
  return m ? decodeEntities(m[1]).trim() : '';
};
const atomLink = (s) => (String(s).match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '';

export function parseFeed(xml = '', { defaultLocation = '' } = {}) {
  const items = [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const entries = items.length ? [] : [...String(xml).matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((m) => m[1]);
  return [...items, ...entries].map((b) => {
    const link = tagOf(b, 'link') || atomLink(b) || tagOf(b, 'guid');
    const description = stripHtml(tagOf(b, 'description') || tagOf(b, 'content') || tagOf(b, 'summary'));
    const loc = tagOf(b, 'location') || tagOf(b, 'job:location') || defaultLocation;
    return {
      externalId: (tagOf(b, 'guid') || link).replace(/\/$/, '').split('/').pop(),
      title: stripHtml(tagOf(b, 'title')),
      location: loc,
      description,
      url: link,
      applyUrl: link,
      postedAt: toIso(tagOf(b, 'pubDate') || tagOf(b, 'published') || tagOf(b, 'updated')),
      salary: tagOf(b, 'salary') || null,
    };
  }).filter((j) => j.title && /^https?:\/\//.test(j.url));
}

export async function fetchRss(c, { titleMatch }) {
  if (!/^https:\/\//.test(String(c.url || ''))) throw new Error('rss: entry needs an https "url"');
  const xml = await getText(c.url);
  if (!/<(rss|feed|channel)\b/i.test(xml)) throw new Error('not an RSS or Atom feed');
  return parseFeed(xml, { defaultLocation: c.location || '' }).filter((j) => titleMatch(j.title));
}
