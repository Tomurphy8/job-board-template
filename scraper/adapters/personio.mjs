import { getText } from '../lib/http.mjs';
import { stripHtml, toIso, decodeEntities } from '../lib/text.mjs';

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '')).trim() : '';
};

export async function fetchPersonio(c, { titleMatch }) {
  const host = c.host || `${c.slug}.jobs.personio.de`;
  const xml = await getText(`https://${host}/xml?language=en`);
  // Personio demo boards ship template roles; a board carrying them is not a real employer feed.
  if (/<name>\s*(SEO Marketing Manager|Social Media \(Working Student\))\s*<\/name>/i.test(xml)) return [];
  const out = [];
  for (const [, block] of xml.matchAll(/<position>([\s\S]*?)<\/position>/g)) {
    const title = tag(block, 'name');
    if (!titleMatch(title)) continue;
    const id = tag(block, 'id');
    const offices = [tag(block, 'office'), ...[...(tag(block, 'additionalOffices').matchAll(/<office>([\s\S]*?)<\/office>/g))].map((m) => m[1])];
    const descs = [...block.matchAll(/<value>([\s\S]*?)<\/value>/g)].map((m) => m[1].replace(/^<!\[CDATA\[|\]\]>$/g, ''));
    const url = `https://${host}/job/${id}?language=en`;
    out.push({
      externalId: `${c.slug}:${id}`,
      title,
      location: offices.filter(Boolean).join('; '),
      workplace: /remote/i.test(offices.join(' ')) ? 'remote' : '',
      description: stripHtml(descs.join(' ')),
      url,
      applyUrl: `${url}#apply`,
      postedAt: toIso(tag(block, 'createdAt')),
      salary: null,
      company: tag(block, 'subcompany') || undefined,
    });
  }
  return out;
}
