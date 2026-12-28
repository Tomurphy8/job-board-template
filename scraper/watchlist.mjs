#!/usr/bin/env node
// Watchlist: employers with no job feed the scan can read (a local school, a small charity, a GP practice).
// Fetches each careers page in watchlist.json, hashes its visible text and flags pages whose text changed
// since the last run. State lives in data/watchlist-state.json. No watchlist.json means no watchlist.
// Usage: node scraper/watchlist.mjs        (run.mjs also calls checkWatchlist after the job scan)
import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getText, pool } from './lib/http.mjs';
import { decodeEntities } from './lib/text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_FILE = join(ROOT, 'data', 'watchlist-state.json');

async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; }
}

// watchlist.json at the repo root: [{ "name", "url", "note"? }]. See watchlist.example.json.
export async function loadWatchlist() {
  const full = join(ROOT, 'watchlist.json');
  const raw = existsSync(full) ? await readJson(full, []) : [];
  const list = Array.isArray(raw) ? raw : raw.companies || raw.watchlist || [];
  const seen = new Set();
  return list.map((w) => ({ ...w, url: w.url || w.careersUrl || w.careers || w.careers_url })).filter((w) => {
    if (!w?.name || !/^https?:\/\//i.test(w.url || '') || seen.has(w.url)) return false;
    seen.add(w.url);
    return true;
  });
}

// Visible text only: scripts, styles, tags and churn (relative dates, copyright years, build hashes) removed.
export function pageText(html = '') {
  let s = String(html)
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s)
    .replace(/\b\d+\s+(seconds?|minutes?|hours?|days?|weeks?|months?)\s+ago\b/gi, ' ')
    .replace(/\b(today|yesterday)\b/gi, ' ')
    .replace(/©\s*\d{4}(\s*[-–]\s*\d{4})?/g, ' ')
    .replace(/\b[0-9a-f]{16,}\b/gi, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export const textHash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * Compares each page with the saved state. Returns { items, state }.
 * status: new (first check), changed (text hash moved), unchanged, error (fetch failed; last hash kept).
 */
export async function checkWatchlist(list, prevState = {}, now = Date.now()) {
  const nowIso = new Date(now).toISOString();
  const results = await pool(list, 6, async (w) => pageText(await getText(w.url)));
  const state = {};
  const items = list.map((w, i) => {
    const prev = prevState[w.url] || null;
    const r = results[i];
    if (!r.ok) {
      if (prev) state[w.url] = { ...prev, lastChecked: nowIso, lastError: String(r.error?.message || r.error).slice(0, 80) };
      return { name: w.name, url: w.url, sector: w.sector || null, note: w.note || null, status: 'error', lastChanged: prev?.lastChanged || null, lastChecked: nowIso, error: String(r.error?.message || r.error).replace(/https?:\/\/\S+/g, '').trim().slice(0, 60) };
    }
    const text = r.value;
    const hash = textHash(text);
    const status = !prev ? 'new' : prev.hash !== hash ? 'changed' : 'unchanged';
    const lastChanged = status === 'changed' ? nowIso : prev?.lastChanged || null;
    state[w.url] = { name: w.name, hash, words: text.split(' ').length, firstSeen: prev?.firstSeen || nowIso, lastChecked: nowIso, lastChanged };
    return {
      name: w.name, url: w.url, sector: w.sector || null, note: w.note || null, status, lastChanged, lastChecked: nowIso,
      words: text.split(' ').length, prevWords: prev?.words ?? null,
    };
  });
  return { items, state };
}

export async function runWatchlist({ write = true, now = Date.now() } = {}) {
  const list = await loadWatchlist();
  const prev = await readJson(STATE_FILE, {});
  const { items, state } = await checkWatchlist(list, prev, now);
  if (write) {
    const tmp = `${STATE_FILE}.tmp`;
    await writeFile(tmp, `${JSON.stringify(state, null, 1)}\n`);
    await rename(tmp, STATE_FILE);
  }
  return items;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const items = await runWatchlist();
  for (const w of items) console.log(`${w.status.padEnd(9)} | ${w.name.padEnd(24)} | ${w.url}${w.error ? ` | ${w.error}` : ''}`);
  console.log(`watchlist: ${items.length} pages, ${items.filter((w) => w.status === 'changed').length} changed, ${items.filter((w) => w.status === 'error').length} errors`);
}
