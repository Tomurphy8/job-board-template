# How it works

## The daily loop

1. At 05:15 UTC, a GitHub Action in your private repo runs `node scraper/run.mjs`.
2. The scan reads `profile.json` (what you want) and `companies.json` (where to look).
3. It fetches each job feed, keeps the roles that fit, scores them from 0 to 100, and writes `data/jobs.json`.
4. The Action commits `data/` when the roles changed. Vercel sees the commit and rebuilds your page.
5. If you set up Telegram, the Action sends the new roles to your chat.

## Sources

| Source | What it covers | Notes |
| --- | --- | --- |
| Employer job boards | Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee, Teamtailor, Personio, Pinpoint, BambooHR, HiBob, Rippling, Gem, Breezy, Workday | Public feeds that employers publish for their own open roles. Listed in `companies.json`. |
| RSS and Atom feeds | Councils, universities, charities that publish a vacancies feed | Add as `"ats": "rss"` with a `url`. Check the site's terms first. |
| NHS Jobs | NHS and GP roles in England and Wales | Off by default. Personal, non-commercial use only. Never for a shared board. |
| Teaching Vacancies | State school roles in England | Off by default. Open Government Licence. |
| Remote job boards | Remotive, RemoteOK, Himalayas, Jobicy, We Work Remotely | Used only when you accept remote work. Mostly office and tech roles. |
| Adzuna, Reed | Large UK job boards | Optional. Need free API keys you get yourself. |
| Watchlist | Careers pages with no feed | Flags a page when its text changes. It does not read the jobs. |

Civil Service Jobs blocks automated access. Use its own email alerts.

The scan waits between requests to each site and names itself honestly as a personal job board. Many Workday sites refuse such requests (HTTP 429). The scan reports them and carries on. Put those employers on the watchlist.

## Which roles stay

A role stays when all of these are true:

- The title matches one of your `roles` or `synonyms`, or a sector's `extraTitles` at an employer in that sector, or one of your `adjacentTitles` with posted pay over your high-pay line.
- The title has no `titleExclude` or `seniority.avoid` word.
- The advert does not need a language you did not list, and has no `keywords.exclude` phrase.
- The place matches one of your `locations`, or it is remote in a region you accept. A town with the same name in another country does not count (Manchester, NH is not Manchester).
- The closing date has not passed. Job-board copies older than `sources.maxAgeDays` are dropped.

## The score

| Part | Points |
| --- | --- |
| Title | 35 main title, 30 other name for it, 25 sector title, 20 related role kept for high pay |
| Location | 20 for priority 1, 16 for priority 2, 12, then 8. 3 for "Elsewhere" |
| Sector | The points you gave that sector (0 to 15) |
| Skills | 3 for each `keywords.nice` phrase in the advert, 12 at most |
| Pay | 3 when pay is posted, 5 more when it reaches your floor, 8 more when it is over your high-pay line |
| Freshness | 6 if posted in the last 3 days, then 5, 3, 1 |
| Seniority | 4 when the title has a `seniority.prefer` word |
| Employer | 5 for `companyTiers` 1, 2 for tier 2 |
| Penalties | 6 for a job-board copy, 10 for pay under your floor, 8 for the wrong hours or an unwanted fixed term, up to 12 for heavy travel, 10 for a driving licence when you do not drive |

Each role shows its top reasons on the card, so you can see why it scored as it did.

## Pay

The scan reads pay from the employer's structured data first, then the salary text, then the advert. It ignores hourly and monthly rates, deal sizes and funding figures. Roles in other currencies are compared with rough exchange rates (`scraper/lib/pay.mjs`).

## What is private

| Where | What | Who can see it |
| --- | --- | --- |
| Your computer | `cv/` (never committed) | You |
| Your browser | Name, email, phone, CV for the form helper, cover letter template, tracker, notes | You, in that browser |
| Your private GitHub repo | `profile.json`, `companies.json`, `watchlist.json`, `data/` | You |
| Your Vercel page | Job adverts, board title, location and sector names | Anyone with the link (unlisted, not indexed) |

## Ratings (optional)

`data/company-ratings.json` can hold Glassdoor ratings (and RepVue for sales roles) that you look up by hand. Those sites ban automated access, so the code never fetches them. `node scripts/ratings.mjs due` lists employers worth checking and prints search links.

## Files

- `scraper/run.mjs`: the scan. `scraper/lib/`: profile, location, pay, sector and score rules. `scraper/adapters/`: one reader per source.
- `scripts/build.mjs`: copies `site/` and `data/jobs.json` into `public/` for Vercel.
- `site/`: the web page. Plain HTML, CSS and JavaScript, no build step.
- `tests/`: `node --test tests/*.test.mjs`.

No npm packages. Node 22 or newer is the only requirement.
