#!/usr/bin/env node
// Optional: sends new high-pay roles, then the best new roles, from data/jobs.json to a Telegram chat.
// Env: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (skips quietly when either is missing). SITE_HOST for the board link.
// Usage: node scripts/telegram-digest.mjs [--dry-run] [--limit=10]
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const LIMIT = Number((args.find((a) => a.startsWith('--limit=')) || '').slice(8)) || 10;
const DAY = 864e5;
const HIGH_PAY_LIMIT = 10;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const linkTitle = (j) => {
  const url = /^https?:\/\//.test(j.url || '') ? j.url : '';
  return url ? `<a href="${esc(url)}">${esc(j.title)}</a>` : esc(j.title);
};
const where = (j) => esc(String(j.locName === 'Remote' ? 'Remote' : j.location || j.locName || '').slice(0, 60));

export function buildDigest(data, { now = Date.now(), limit = 10, siteHost = '' } = {}) {
  // High pay first: roles first seen in this run, highest posted pay first.
  const runAt = Date.parse(data.generatedAt);
  const highPay = (data.jobs || []).filter((j) => j.highPay && Date.parse(j.firstSeen) >= runAt)
    .sort((a, b) => (b.payMaxUsd || 0) - (a.payMaxUsd || 0)).slice(0, HIGH_PAY_LIMIT);
  const jobs = (data.jobs || []).filter((j) => now - Date.parse(j.firstSeen) < DAY).sort((a, b) => b.score - a.score).slice(0, limit);
  const changed = (data.watchlist || []).filter((w) => w.status === 'changed');
  if (!jobs.length && !changed.length && !highPay.length) return null;
  const lines = [];
  if (highPay.length) {
    lines.push(`<b>High pay: ${highPay.length} new ${highPay.length === 1 ? 'role' : 'roles'}</b>`);
    for (const j of highPay) lines.push(`${linkTitle(j)}\n${esc(j.company)} · ${where(j)}${j.salary ? ` · ${esc(j.salary)}` : ''}`);
  }
  lines.push(`<b>${jobs.length ? `${jobs.length} new ${jobs.length === 1 ? 'role' : 'roles'}` : 'No new roles'}</b> (top ${limit} by fit)`);
  for (const j of jobs) lines.push(`${j.score} · ${linkTitle(j)}\n${esc(j.company)} · ${where(j)}${j.salary ? ` · ${esc(j.salary)}` : ''}`);
  if (changed.length) lines.push(`<b>Careers pages changed:</b> ${changed.map((w) => `<a href="${esc(w.url)}">${esc(w.name)}</a>`).join(', ')}`);
  if (siteHost) lines.push(`<a href="https://${esc(siteHost)}/">Open the board</a>`);
  return lines.join('\n\n');
}

async function main() {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat, SITE_HOST: host = '' } = process.env;
  if (!DRY && (!token || !chat)) { console.log('telegram digest: no TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID, skipped'); return; }
  const data = JSON.parse(await readFile(join(ROOT, 'data', 'jobs.json'), 'utf8'));
  const text = buildDigest(data, { limit: LIMIT, siteHost: host });
  if (!text) { console.log('telegram digest: nothing new, skipped'); return; }
  if (DRY) { console.log(text); return; }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text: text.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  // The token sits in the URL, so errors print the status and Telegram's description only.
  if (!res.ok || !body.ok) { console.error(`telegram digest failed: HTTP ${res.status} ${body.description || ''}`); process.exit(1); }
  console.log('telegram digest sent');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
