// Sectors come from profile.sectors. A role gets the first sector whose name or match words fit the company's
// sector in companies.json; failing that, the sector whose match words appear most in the company name and advert.
// Pure functions, covered by tests/score.test.mjs.
import { normText, countPhrases } from './profile.mjs';

export const OTHER = 'Other';

export function buildSectorRules(profile) {
  const defs = profile.sectors;
  const byName = new Map(defs.map((s) => [normText(s.name), s]));

  // A free-text sector from companies.json ("NHS trust", "Education") mapped onto a profile sector.
  function fromCompanySector(text) {
    if (!text) return null;
    const exact = byName.get(normText(text));
    if (exact) return exact.name;
    const hit = defs.find((s) => countPhrases([s.name, ...s.match], text).length);
    return hit ? hit.name : null;
  }

  // companySector: the sector the board gave (companies.json, or a public board such as Teaching Vacancies).
  function tagSector({ companySector, company = '', description = '', tags = [] } = {}) {
    const fixed = fromCompanySector(companySector);
    if (fixed) return fixed;
    for (const t of tags || []) {
      const s = fromCompanySector(t);
      if (s) return s;
    }
    const text = `${company} ${company} ${(tags || []).join(' ')} ${String(description).slice(0, 3000)}`;
    let best = OTHER;
    let bestHits = 0;
    for (const s of defs) {
      const n = countPhrases(s.match, text).length;
      if (n > bestHits) { best = s.name; bestHits = n; }
    }
    return bestHits >= 2 ? best : OTHER;
  }

  const pointsOf = (name) => defs.find((s) => s.name === name)?.points ?? 0;
  const names = [...defs.map((s) => s.name), OTHER];
  return { tagSector, fromCompanySector, pointsOf, names };
}
