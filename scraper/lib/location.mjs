// Location rules driven by profile.locations, profile.remote and profile.homeCountry.
// Pure functions, covered by tests/location.test.mjs.
import { normText, anyPhrase } from './profile.mjs';

// Names that mark a country. A segment that names a country other than the home country is abroad.
const COUNTRIES = {
  'United Kingdom': ['united kingdom', 'uk', 'u k', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland', 'gb', 'gbr'],
  'United States': ['united states', 'usa', 'us', 'u s', 'u s a', 'america', 'north america', 'americas'],
  Ireland: ['ireland', 'republic of ireland', 'dublin', 'cork', 'galway'],
  Canada: ['canada', 'toronto', 'vancouver', 'montreal', 'ontario', 'quebec', 'alberta', 'british columbia'],
  Australia: ['australia', 'sydney', 'melbourne', 'brisbane', 'perth', 'new south wales', 'nsw', 'victoria', 'queensland'],
  'New Zealand': ['new zealand', 'auckland', 'wellington'],
  France: ['france', 'paris', 'lyon'],
  Germany: ['germany', 'deutschland', 'berlin', 'munich', 'hamburg', 'frankfurt', 'cologne'],
  Spain: ['spain', 'madrid', 'barcelona', 'valencia'],
  Portugal: ['portugal', 'lisbon', 'porto'],
  Italy: ['italy', 'milan', 'rome'],
  Netherlands: ['netherlands', 'amsterdam', 'rotterdam', 'the hague', 'utrecht'],
  Belgium: ['belgium', 'brussels', 'antwerp'],
  Switzerland: ['switzerland', 'zurich', 'geneva', 'zug', 'basel'],
  Austria: ['austria', 'vienna'],
  Sweden: ['sweden', 'stockholm'],
  Norway: ['norway', 'oslo'],
  Denmark: ['denmark', 'copenhagen'],
  Finland: ['finland', 'helsinki'],
  Poland: ['poland', 'warsaw', 'krakow'],
  'Czech Republic': ['czech republic', 'czechia', 'prague'],
  Romania: ['romania', 'bucharest'],
  Greece: ['greece', 'athens'],
  Cyprus: ['cyprus', 'limassol', 'nicosia'],
  Malta: ['malta'],
  Luxembourg: ['luxembourg'],
  Estonia: ['estonia', 'tallinn'],
  Ukraine: ['ukraine', 'kyiv'],
  Israel: ['israel', 'tel aviv'],
  'United Arab Emirates': ['united arab emirates', 'uae', 'dubai', 'abu dhabi'],
  'Saudi Arabia': ['saudi arabia', 'riyadh'],
  India: ['india', 'bangalore', 'bengaluru', 'mumbai', 'delhi', 'hyderabad', 'pune', 'chennai'],
  Singapore: ['singapore'],
  'Hong Kong': ['hong kong'],
  Japan: ['japan', 'tokyo'],
  'South Korea': ['south korea', 'korea', 'seoul'],
  China: ['china', 'shanghai', 'beijing', 'shenzhen'],
  Philippines: ['philippines', 'manila'],
  Brazil: ['brazil', 'sao paulo', 'rio de janeiro'],
  Mexico: ['mexico', 'mexico city'],
  Argentina: ['argentina', 'buenos aires'],
  Colombia: ['colombia', 'bogota'],
  'South Africa': ['south africa', 'cape town', 'johannesburg'],
  Nigeria: ['nigeria', 'lagos'],
  Kenya: ['kenya', 'nairobi'],
  Region: ['latam', 'latin america', 'apac', 'asia', 'asia pacific', 'africa', 'middle east', 'mena'],
};
// Every other country by name, so "Remote (Egypt)" reads as abroad too.
const WORLD = ['Afghanistan', 'Albania', 'Algeria', 'Andorra', 'Angola', 'Armenia', 'Azerbaijan', 'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belize', 'Benin', 'Bhutan', 'Bolivia', 'Bosnia and Herzegovina', 'Botswana', 'Brunei', 'Bulgaria', 'Burkina Faso', 'Burundi', 'Cambodia', 'Cameroon', 'Cape Verde', 'Chad', 'Chile', 'Costa Rica', 'Croatia', 'Cuba', 'Dominican Republic', 'Ecuador', 'Egypt', 'El Salvador', 'Eritrea', 'Ethiopia', 'Fiji', 'Gabon', 'Gambia', 'Georgia', 'Ghana', 'Guatemala', 'Guinea', 'Guyana', 'Haiti', 'Honduras', 'Hungary', 'Iceland', 'Indonesia', 'Iran', 'Iraq', 'Ivory Coast', 'Jamaica', 'Jordan', 'Kazakhstan', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya', 'Liechtenstein', 'Lithuania', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali', 'Mauritania', 'Mauritius', 'Moldova', 'Monaco', 'Mongolia', 'Montenegro', 'Morocco', 'Mozambique', 'Myanmar', 'Namibia', 'Nepal', 'Nicaragua', 'Niger', 'North Macedonia', 'Oman', 'Pakistan', 'Panama', 'Papua New Guinea', 'Paraguay', 'Peru', 'Puerto Rico', 'Qatar', 'Russia', 'Rwanda', 'Senegal', 'Serbia', 'Sierra Leone', 'Slovakia', 'Slovenia', 'Somalia', 'Sri Lanka', 'Sudan', 'Suriname', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Togo', 'Trinidad and Tobago', 'Tunisia', 'Turkey', 'Turkmenistan', 'Uganda', 'Uruguay', 'Uzbekistan', 'Venezuela', 'Vietnam', 'Yemen', 'Zambia', 'Zimbabwe'];
for (const c of WORLD) COUNTRIES[c] ??= [c.toLowerCase()];
const US_STATES = 'alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming';
const US_STATE_NAME_RE = new RegExp(` (${US_STATES}) `);
// ", CA" style state codes, read from the raw string (case matters: "ca" is not California).
const US_STATE_CODE_RE = /,\s*(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKNR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b/;
const US_CITY_RE = / (san francisco|bay area|los angeles|chicago|austin|boston|seattle|miami|denver|atlanta|dallas|houston|palo alto|menlo park|mountain view|philadelphia|nashville|new york city|nyc|brooklyn|manhattan|jersey city|san diego|san jose|portland|phoenix|charlotte|minneapolis|detroit|pittsburgh|salt lake city) /;
const COUNTRY_RES = Object.entries(COUNTRIES).map(([name, list]) => [name, new RegExp(` (${list.map((s) => s.replace(/ /g, ' ')).join('|')}) `)]);

// Countries a segment names. "Manchester, NH" -> United States; "London, Ontario" -> Canada.
export function countriesIn(seg = '') {
  const raw = String(seg);
  const t = normText(raw);
  const out = new Set();
  for (const [name, re] of COUNTRY_RES) if (re.test(t)) out.add(name);
  if (US_STATE_NAME_RE.test(t) || US_STATE_CODE_RE.test(raw) || US_CITY_RE.test(t)) out.add('United States');
  return out;
}

const REMOTE_RE = /\b(remote|work from home|wfh|home[- ]based|homeworking|home working|distributed|telecommute)\b/i;
const HYBRID_RE = /\bhybrid\b/i;
// A bare "Remote" advert that is open to one country only in practice.
const US_ONLY_RE = /\b(us[- ]only|usa only|u\.s\. only|must (be )?(located|based|reside) in the (us|u\.s\.|united states)|authori[sz]ed to work in the (us|united states)|us[- ]based (candidates|applicants)|within the (us|united states))\b|\b401\s?\(?k\)?|\bW-?2\b|\b(EST|PST|CST|EDT|PDT)\b|\b(eastern|pacific|central) time\b/;
const APAC_RE = /\b(apac|asia[- ]pacific|singapore time|sgt|hkt|aest|asian time ?zones?|ist time ?zone)\b/i;

function segments(loc) {
  return String(loc || '').split(/[;|]|\s\/\s|\s+or\s+/i).map((s) => s.trim()).filter(Boolean);
}

/**
 * Builds a location classifier for one profile. The classifier returns null when the role is out of scope,
 * else { name, priority, workMode, remoteScope }.
 *   name: the profile location it matched ("Manchester"), "Remote" or "Elsewhere" (otherLocations: "low")
 *   priority: 1 is best; the score reads it
 *   workMode: onsite | hybrid | remote
 *   remoteScope: null | "named" (open to a region you accept) | "unspecified" (bare "Remote")
 */
export function buildLocationRules(profile) {
  const home = profile.homeCountry;
  const homeRe = COUNTRIES[home] ? new RegExp(` (${COUNTRIES[home].join('|')}) `) : new RegExp(` ${normText(home).trim()} `);
  const locs = profile.locations.map((l) => ({ ...l, test: anyPhrase(l.match) }));
  const regionTest = anyPhrase(profile.remote.regions);
  const abroad = (seg) => {
    const c = countriesIn(seg);
    c.delete(home);
    // "Remote, UK" names the home country with the word "us"? No: "us" only counts as a whole word.
    return c.size > 0 && !homeRe.test(normText(seg));
  };

  return function classify({ location = '', remote = null, workplace = '', description = '', title = '' } = {}) {
    const loc = String(location || '');
    const wp = String(workplace || '').toLowerCase();
    const desc = String(description || '').slice(0, 8000);
    const segs = segments(loc);
    const isHybrid = /hybrid/.test(wp) || HYBRID_RE.test(loc) || HYBRID_RE.test(title);
    const remoteFlag = remote === true || /remote/.test(wp);
    const hits = [];

    for (const seg of segs.length ? segs : ['']) {
      const segRemote = REMOTE_RE.test(seg) || (remoteFlag && segs.length <= 1 && !isHybrid);
      const named = locs.filter((l) => l.test(seg) && !abroad(seg)).sort((a, b) => a.priority - b.priority)[0];
      if (named && !segRemote) {
        hits.push({ name: named.name, priority: named.priority, workMode: isHybrid || /\bhybrid\b/i.test(desc) ? 'hybrid' : 'onsite', remoteScope: null });
        continue;
      }
      if (segRemote && profile.remote.accept) {
        const region = seg.replace(REMOTE_RE, ' ');
        const foreign = abroad(region);
        const homeNamed = homeRe.test(normText(region));
        if ((regionTest(region) && !foreign) || homeNamed || (named && !foreign)) {
          hits.push({ name: 'Remote', priority: profile.remote.priority, workMode: 'remote', remoteScope: 'named' });
        } else if (!foreign && !countriesIn(region).size) {
          // Bare "Remote": the advert decides.
          if (US_ONLY_RE.test(desc) && home !== 'United States') continue;
          if (APAC_RE.test(desc)) continue;
          const tied = desc.match(/\b(?:based in|located in|living in|resident in|reside in|from) (?:the )?([A-Z][A-Za-z ]{2,30})/);
          if (tied && abroad(tied[1]) && !regionTest(tied[1])) continue;
          hits.push({ name: 'Remote', priority: profile.remote.priority + 1, workMode: 'remote', remoteScope: 'unspecified' });
        } else if (foreign && regionTest(region)) {
          // A region the profile lists on purpose ("Europe") even though it names other countries.
          hits.push({ name: 'Remote', priority: profile.remote.priority, workMode: 'remote', remoteScope: 'named' });
        }
        continue;
      }
      if (named) {
        // A remote seat tied to a named place you accept, with remote work off: treat it as that place.
        hits.push({ name: named.name, priority: named.priority, workMode: 'remote', remoteScope: null });
        continue;
      }
      if (profile.otherLocations === 'low' && seg && !abroad(seg) && !REMOTE_RE.test(seg)) {
        hits.push({ name: 'Elsewhere', priority: 9, workMode: isHybrid ? 'hybrid' : 'onsite', remoteScope: null });
      }
    }
    if (!hits.length) return null;
    const best = hits.sort((a, b) => a.priority - b.priority)[0];
    if (profile.remote.only && best.workMode !== 'remote') return null;
    return best;
  };
}

// ---- Job type signals ---------------------------------------------------------
const PART_TIME_RE = /\b(part[- ]time|term[- ]time only|\d{1,2}(\.\d)? hours (per|a) week|job[- ]share|[1-4] days (per|a) week)\b/i;
const FULL_TIME_RE = /\b(full[- ]time)\b/i;
const TEMP_RE = /\b(temporary|temp\b|fixed[- ]term|maternity cover|parental leave cover|\d{1,2}[- ]month (contract|role|position)|contract role|interim|seasonal)\b/i;
const TRAVEL_HIGH_RE = /\b(extensive|frequent|significant|regular|considerable) (international |national |domestic |uk )?travel\b|\btravel (of |up to )?([4-9]\d|100) ?%|\b([4-9]\d) ?% (of the time )?travel|\bon the road\b/i;
const DRIVING_RE = /\b(full (uk |clean )?driving licen[cs]e|driving licen[cs]e (is )?(required|essential)|must (be able to )?drive|access to (a|your own) (car|vehicle)|own (car|vehicle|transport))\b/i;

// "16.5 hours", "22.5 hrs per week" in a title: under 30 hours a week is part time.
const fewHours = (t) => [...String(t).matchAll(/\b(\d{1,2}(?:\.\d+)?)\s*(?:hours|hrs)\b/gi)].some((m) => Number(m[1]) > 0 && Number(m[1]) < 30);

// Hours from the ATS field first, then the title, then the opening of the advert.
export function jobSignals({ title = '', description = '', employmentType = '' } = {}) {
  const et = Array.isArray(employmentType) ? employmentType.join(' ') : String(employmentType || '');
  const head = String(description).slice(0, 2500);
  const etPart = /part/i.test(et);
  const etFull = /full/i.test(et);
  let hours = 'unknown';
  if (etPart && etFull) hours = 'either';
  else if (etPart) hours = 'part-time';
  else if (etFull) hours = 'full-time';
  else if (PART_TIME_RE.test(title) || fewHours(title)) hours = 'part-time';
  else if (FULL_TIME_RE.test(title)) hours = 'full-time';
  else if (PART_TIME_RE.test(head) && FULL_TIME_RE.test(head)) hours = 'either';
  else if (PART_TIME_RE.test(head)) hours = 'part-time';
  else if (FULL_TIME_RE.test(head)) hours = 'full-time';
  const temporary = /temp|contract|fixed/i.test(et) || TEMP_RE.test(title) || TEMP_RE.test(head);
  const text = `${title} ${String(description).slice(0, 8000)}`;
  return { hours, temporary, travelHeavy: TRAVEL_HIGH_RE.test(text), needsDriving: DRIVING_RE.test(text) };
}

// ---- Language -------------------------------------------------------------
const LANGS = ['german', 'french', 'dutch', 'flemish', 'spanish', 'italian', 'portuguese', 'polish', 'swedish', 'danish', 'norwegian', 'finnish', 'arabic', 'turkish', 'hebrew', 'japanese', 'mandarin', 'cantonese', 'chinese', 'korean', 'russian', 'ukrainian', 'czech', 'hungarian', 'romanian', 'greek', 'hindi', 'urdu', 'punjabi', 'bengali', 'welsh', 'gaelic', 'irish', 'bsl', 'british sign language'];
const OPTIONAL_RE = /\b(plus|bonus|advantage|advantageous|nice[- ]to[- ]have|desirable|preferred|beneficial|not required|a benefit|would be great|ideally|welcome|helpful|an asset)\b/i;

// True when the advert requires a language the person does not speak.
export function needsOtherLanguage(title = '', description = '', spoken = ['english']) {
  const others = LANGS.filter((l) => !spoken.includes(l));
  if (!others.length) return false;
  const alt = others.join('|');
  const titleRe = new RegExp(`\\b(${alt})[- ]speaking\\b|\\b(${alt}) speaker\\b`, 'i');
  if (titleRe.test(title)) return true;
  const d = String(description).slice(0, 8000);
  const descRe = new RegExp(`(fluen(t|cy)|native|proficien\\w*|business[- ]level|professional[- ]level|written and (spoken|verbal))\\s+(in\\s+)?(\\w+\\s+){0,3}(${alt})\\b|\\b(${alt})[- ](speaking|speaker|fluency|language skills?|is required|is essential|is a must)\\b|\\bspeaks?\\s+(fluent\\s+)?(${alt})\\b`, 'gi');
  for (const m of d.matchAll(descRe)) {
    const around = d.slice(Math.max(0, m.index - 80), m.index + m[0].length + 80);
    if (OPTIONAL_RE.test(around)) continue;
    return true;
  }
  return false;
}

const FOREIGN_WORDS = /\s(und|der|die|das|wir|für|mit|nicht|les|des|nous|vous|avec|pour|une|een|het|wij|voor|van|och|att|som|para|con|los|las|nuestro)(?=\s)/gi;
const ENGLISH_WORDS = /\s(the|and|you|with|for|our|will|are|your|this|that)(?=\s)/gi;
export function isNonEnglish(text = '') {
  const s = ` ${String(text).slice(0, 3000).toLowerCase()} `;
  const f = (s.match(FOREIGN_WORDS) || []).length;
  const e = (s.match(ENGLISH_WORDS) || []).length;
  return f > 8 && f > e;
}

export function regionsToLocation(regions = []) {
  const list = (Array.isArray(regions) ? regions : [regions]).filter(Boolean).map(String);
  return list.length ? `Remote (${list.join(', ')})` : 'Remote';
}
