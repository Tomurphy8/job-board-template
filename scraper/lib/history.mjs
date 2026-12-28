// Run-to-run memory: first/last seen dates, the "new" counts, and board health. Pure functions,
// covered by tests/history.test.mjs.

const DAY = 864e5;
export const LEDGER_DAYS = 120;
export const dayOf = (iso) => String(iso).slice(0, 10);

// Sets firstSeen, lastSeen and isNew24h on each job.
// firstSeen survives across runs by job id, then by company+title key, then from the seen ledger, so a
// role that drops out for a run (an aggregator reshuffle, a board outage) is not flagged new again.
export function applyHistory(jobs, { previousJobs = [], ledger = {}, now = Date.now(), keyOf }) {
  const nowIso = new Date(now).toISOString();
  const today = dayOf(nowIso);
  const prevById = new Map(previousJobs.map((j) => [j.id, j]));
  const prevByKey = new Map(previousJobs.map((j) => [keyOf(j), j]));
  for (const j of jobs) {
    const key = keyOf(j);
    const prev = prevById.get(j.id) || prevByKey.get(key);
    j.firstSeen = prev?.firstSeen || ledger[key]?.firstSeen || j.firstSeen || nowIso;
    // Carried-forward jobs (their board failed this run) keep the last day they were actually seen.
    j.lastSeen = j._carried ? prev?.lastSeen || dayOf(j.firstSeen) : today;
    j.isNew24h = now - Date.parse(j.firstSeen) < DAY;
  }
  return jobs;
}

// Ledger of every company+title key seen in the last LEDGER_DAYS days: { key: { firstSeen, lastSeen } }.
export function updateLedger(ledger = {}, jobs, { now = Date.now(), keyOf }) {
  const out = {};
  const cutoff = dayOf(new Date(now - LEDGER_DAYS * DAY).toISOString());
  for (const [k, v] of Object.entries(ledger)) if (v?.lastSeen >= cutoff) out[k] = v;
  for (const j of jobs) {
    const k = keyOf(j);
    const cur = out[k];
    out[k] = {
      firstSeen: cur?.firstSeen && cur.firstSeen < j.firstSeen ? cur.firstSeen : j.firstSeen,
      lastSeen: cur?.lastSeen && cur.lastSeen > j.lastSeen ? cur.lastSeen : j.lastSeen,
    };
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export function newCounts(jobs, now = Date.now()) {
  const age = (j) => now - Date.parse(j.firstSeen);
  return {
    newToday: jobs.filter((j) => age(j) < DAY).length,
    new7d: jobs.filter((j) => age(j) < 7 * DAY).length,
  };
}

// Board health: { companyKey: { name, since, lastError, hard } } for boards failing now.
// A board that answers again drops out. `since` stays fixed while it keeps failing, so the file only
// changes when a board breaks or recovers. `hard` marks errors that will not clear by waiting (404, 410).
// Entries for boards no longer in the scan (removed from companies.json) are dropped when `known` is given.
export function updateHealth(prev = {}, { ok = [], failed = [], known = null }, now = Date.now()) {
  const out = {};
  const okSet = new Set(ok);
  for (const [k, v] of Object.entries(prev)) if (!okSet.has(k) && (!known || known.has(k))) out[k] = v;
  for (const f of failed) {
    const err = String(f.error || '');
    const hard = /\bHTTP (30\d|404|410)\b|not a .* (board|site|feed)|missing/i.test(err);
    const cur = out[f.key];
    out[f.key] = { name: f.name, since: cur?.since || dayOf(new Date(now).toISOString()), hard, lastError: err.replace(/https?:\/\/\S+/g, '').trim().slice(0, 80) };
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
