// 0 to 100 fit score. Covered by tests/scan.test.mjs. Reason text is published, so it never names a pay line.
//   Title       35 (main title), 30 (other name for it), 25 (a title for one sector), 20 (kept for high pay)
//   Location    20 for priority 1, then 16, 12, 8; 3 for "Elsewhere"
//   Sector      the sector's points from the profile (0 to 15)
//   Keywords    3 for each "nice" keyword in the advert, 12 at most
//   Pay         3 when pay is posted, 5 more when it reaches the floor, 8 more when it is high pay
//   Freshness   6 (3 days), 5 (7 days), 3 (14 days), 1 (30 days), 2 when the date is unknown
//   Seniority   4 when the title has a "prefer" word
//   Company     5 for tier 1, 2 for tier 2
//   Penalties   job-board copy 6, pay under the floor 10, hours or contract mismatch 8,
//               heavy travel 12 (travel "none") or 4 ("some"), driving 10. Part time preferred: 4 more when possible
import { countPhrases } from './profile.mjs';

const TITLE_POINTS = { primary: 35, synonym: 30, sector: 25, adjacent: 20 };
const TITLE_REASON = { primary: 'Title matches your main role', synonym: 'Title is another name for your role', sector: 'Role you named for this sector', adjacent: 'Related role, kept for its high pay' };
const locPoints = (priority) => (priority >= 9 ? 3 : Math.max(8, 20 - (priority - 1) * 4));

export function scoreJob(job, profile, { now = Date.now() } = {}) {
  const reasons = [];
  let score = 0;
  const { titleTier, loc, sector, sectorPoints = 0, description = '', title = '', postedAt, pay = {}, signals = {}, tier = 0, aggregator = false, preferred = false } = job;

  if (pay.highPay) { score += 8; reasons.push('High pay'); }
  score += TITLE_POINTS[titleTier] ?? 0;
  if (TITLE_REASON[titleTier]) reasons.push(TITLE_REASON[titleTier]);

  score += locPoints(loc.priority);
  reasons.push(loc.name === 'Remote' ? (loc.remoteScope === 'unspecified' ? 'Remote (region not stated)' : 'Remote in a region you accept') : loc.name === 'Elsewhere' ? 'Outside your areas' : `${loc.name}${loc.workMode === 'hybrid' ? ', hybrid' : ''}`);

  if (sectorPoints) { score += sectorPoints; reasons.push(`Sector: ${sector}`); }

  const nice = countPhrases(profile.keywords.nice, `${title} ${description}`);
  score += Math.min(12, nice.length * 3);
  if (nice.length) reasons.push(`Mentions ${nice.slice(0, 3).join(', ')}`);

  if (pay.payMax) {
    score += 3;
    if (pay.belowFloor) score -= 10; // no reason text: it would publish the floor
    else if (profile.pay.floor) score += 5;
  }

  if (postedAt) {
    const days = (now - new Date(postedAt).getTime()) / 864e5;
    if (days <= 3) { score += 6; reasons.push('Posted in the last 3 days'); }
    else if (days <= 7) score += 5;
    else if (days <= 14) score += 3;
    else if (days <= 30) score += 1;
  } else score += 2;

  if (preferred) { score += 4; reasons.push('Seniority you prefer'); }
  if (tier === 1) { score += 5; reasons.push('Company on your top list'); }
  else if (tier === 2) score += 2;

  if (aggregator) score -= 6;
  if (profile.hours === 'full-time' && signals.hours === 'part-time') { score -= 8; reasons.push('Part time'); }
  if (profile.hours === 'part-time') {
    if (signals.hours === 'part-time' || signals.hours === 'either') { score += 4; reasons.push('Part time possible'); }
    else if (signals.hours === 'full-time') { score -= 8; reasons.push('Full time'); }
  }
  if (profile.temporary === 'no' && signals.temporary) { score -= 8; reasons.push('Temporary or fixed term'); }
  if (signals.travelHeavy && profile.travel !== 'lots') { score -= profile.travel === 'none' ? 12 : 4; reasons.push('A lot of travel'); }
  if (signals.needsDriving && !profile.drives) { score -= 10; reasons.push('Asks for a driving licence'); }

  return { score: Math.max(0, Math.min(100, Math.round(score))), scoreReasons: reasons.filter(Boolean).slice(0, 6), keywords: nice };
}
