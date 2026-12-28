// Fetch helpers: timeout, retries with backoff, per-host concurrency and spacing.
const UA = 'Mozilla/5.0 (compatible; personal-job-board/1.0)';
// Every request names itself honestly. Some Workday sites answer 429 to that; the scan reports them and
// carries on. Put such an employer on the watchlist instead of disguising the request.
const TIMEOUT_MS = 15_000;
// Network errors and 5xx get one retry. A 429 gets three, with backoff, because rate limits clear.
const RETRIES = 1;
const RETRIES_429 = 3;
const MAX_BACKOFF_MS = 30_000;

// Hosts that rate-limit hard get serialised with a gap between calls.
const HOST_RULES = [
  { test: /\.jobs\.personio\.(de|com)$/, max: 1, gapMs: 1200 },
  { test: /^apply\.workable\.com$/, max: 1, gapMs: 2500 },
  { test: /^api\.smartrecruiters\.com$/, max: 3, gapMs: 150 },
  // Large Workday tenants answer 429 to bursts, so keep two lanes per tenant.
  { test: /myworkdayjobs\.com$/, max: 2, gapMs: 400 },
  { test: /\.careers\.hibob\.com$/, max: 1, gapMs: 300 },
  { test: /^api\.rippling\.com$/, max: 2, gapMs: 200 },
  { test: /^api\.adzuna\.com$/, max: 1, gapMs: 2600 },
  { test: /^www\.reed\.co\.uk$/, max: 1, gapMs: 500 },
  // Teamtailor reads one job page per matched role, so keep two lanes per board host.
  { test: /\.teamtailor\.com$/, max: 2, gapMs: 250 },
  { test: /\.pinpointhq\.com$/, max: 2, gapMs: 150 },
  { test: /\.bamboohr\.com$/, max: 2, gapMs: 200 },
  { test: /^api\.gem\.com$/, max: 2, gapMs: 200 },
  { test: /\.breezy\.hr$/, max: 2, gapMs: 250 },
  { test: /^remotive\.com$/, max: 1, gapMs: 1500 },
  { test: /^remoteok\.com$/, max: 1, gapMs: 1500 },
  { test: /^himalayas\.app$/, max: 1, gapMs: 800 },
  { test: /^jobicy\.com$/, max: 1, gapMs: 800 },
  { test: /^weworkremotely\.com$/, max: 1, gapMs: 800 },
  // UK public boards: one request at a time, with a gap.
  { test: /^teaching-vacancies\.service\.gov\.uk$/, max: 1, gapMs: 500 },
  { test: /^www\.jobs\.nhs\.uk$/, max: 1, gapMs: 1000 },
];
const DEFAULT_RULE = { max: 4, gapMs: 0 };
const hostState = new Map();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ruleFor(host) {
  return HOST_RULES.find((r) => r.test.test(host)) || DEFAULT_RULE;
}

async function withHostSlot(host, fn) {
  const rule = ruleFor(host);
  let st = hostState.get(host);
  if (!st) hostState.set(host, (st = { active: 0, queue: [], last: 0, pauseUntil: 0 }));
  if (st.active >= rule.max) await new Promise((res) => st.queue.push(res));
  st.active++;
  try {
    const wait = Math.max(st.last + rule.gapMs, st.pauseUntil) - Date.now();
    if (wait > 0) await sleep(wait);
    st.last = Date.now();
    return await fn();
  } finally {
    st.last = Date.now();
    st.active--;
    const next = st.queue.shift();
    if (next) next();
  }
}

// Error messages end up in data/jobs.json (sourcesFailed), so keyed query parameters are masked.
export const redactUrl = (url) => String(url).replace(/([?&](?:app_id|app_key|api_key|apikey|key|token|access_token)=)[^&#]*/gi, '$1***');

export class HttpError extends Error {
  constructor(status, url, retryAfterMs = null) {
    super(`HTTP ${status} ${redactUrl(url)}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

// Retry-After is either seconds or an HTTP date.
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

// Wait before retry number `attempt` (0-based). Honours Retry-After up to the cap, else doubles from 2s (429) or 0.8s.
export function backoffMs(attempt, { status, retryAfterMs } = {}, rand = Math.random) {
  if (status === 429 && retryAfterMs != null) return Math.min(retryAfterMs + 250, MAX_BACKOFF_MS);
  const base = status === 429 ? 2000 : 800;
  return Math.min(base * 2 ** attempt + Math.floor(rand() * 400), MAX_BACKOFF_MS);
}

const maxRetries = (status) => (status === 429 ? RETRIES_429 : RETRIES);

// A URL taken from a feed, checked before it is fetched: https only, no user or port, and a hostname in
// `hosts` (exact match, lower case). Returns the normalised URL string, or null when the URL fails a check.
export function safeFeedUrl(raw, hosts = []) {
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  const allowed = new Set(hosts.map((h) => String(h).toLowerCase()));
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  return allowed.has(u.hostname.toLowerCase()) ? u.toString() : null;
}

const MAX_REDIRECTS = 3;

// opts.allowHosts: follow redirects by hand and only to https URLs on those hosts (used for URLs read from feeds).
async function request(url, opts = {}, parse = 'json') {
  const { allowHosts, ...fetchOpts } = opts;
  if (allowHosts && !safeFeedUrl(url, allowHosts)) throw new Error(`blocked URL outside the board: ${redactUrl(url)}`);
  const host = new URL(url).host;
  let lastErr;
  for (let attempt = 0; ; attempt++) {
    try {
      return await withHostSlot(host, async () => {
        let target = url;
        for (let hop = 0; ; hop++) {
          const res = await fetch(target, {
            ...fetchOpts,
            redirect: allowHosts ? 'manual' : 'follow',
            headers: { 'user-agent': UA, accept: parse === 'json' ? 'application/json' : '*/*', ...(fetchOpts.headers || {}) },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          if (allowHosts && res.status >= 300 && res.status < 400) {
            const next = safeFeedUrl(new URL(res.headers.get('location') || '', target).toString(), allowHosts);
            if (!next || hop >= MAX_REDIRECTS) throw new Error(`blocked redirect from ${redactUrl(target)}`);
            target = next;
            continue;
          }
          if (!res.ok) throw new HttpError(res.status, target, parseRetryAfter(res.headers.get('retry-after')));
          return parse === 'json' ? res.json() : res.text();
        }
      });
    } catch (err) {
      lastErr = err;
      const status = err.status;
      // Blocked URLs and 4xx other than 429 will not improve on retry.
      if (!status && /^blocked /.test(err.message)) break;
      if (status && status !== 429 && status < 500) break;
      if (attempt >= maxRetries(status)) break;
      const wait = backoffMs(attempt, err);
      // A 429 pauses the whole host, so queued requests do not hit the limit again straight away.
      if (status === 429) {
        const st = hostState.get(host);
        if (st) st.pauseUntil = Math.max(st.pauseUntil, Date.now() + wait);
      }
      await sleep(wait);
    }
  }
  throw lastErr;
}

export const getJson = (url, opts) => request(url, opts, 'json');
export const getText = (url, opts) => request(url, opts, 'text');
export const postJson = (url, body, opts = {}) =>
  request(url, { ...opts, method: 'POST', headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, body: JSON.stringify(body) }, 'json');

// Run tasks with a global concurrency cap. Never rejects; returns settled results.
export async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        results[idx] = { ok: true, value: await worker(items[idx], idx) };
      } catch (error) {
        results[idx] = { ok: false, error };
      }
    }
  });
  await Promise.all(runners);
  return results;
}
