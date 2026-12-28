#!/usr/bin/env node
// Leak scan: run it before every push. It checks every file git would publish for personal details and secrets:
// email addresses, phone numbers, home-folder paths, deployed site hosts, API keys and tokens, plus any words
// you pass in (your name, your town, your employer).
//   node scripts/leak-scan.mjs                       built-in checks only
//   node scripts/leak-scan.mjs "Jo Bloggs" "Acme"    built-in checks plus your own words (case is ignored)
//   LEAK_TERMS="Jo Bloggs,Acme" node scripts/leak-scan.mjs
//   --all also scans data/ (scan results hold employers' own contact details, so it is skipped by default)
// Exit code 1 when anything is found. Made-up examples (example.com, "Alex Example") pass.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const ALLOWED_EMAIL = /@(example\.(com|org|net)|users\.noreply\.github\.com)$/i;
export const CHECKS = [
  ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, (m) => !ALLOWED_EMAIL.test(m)],
  ['phone number', /(?<![\w.])\+\d{1,3}[\s-]?\(?\d{2,4}\)?[\s-]?\d{3,4}[\s-]?\d{3,4}\b|\b07\d{3}\s?\d{6}\b/g],
  ['home folder path', /\/(Users|home)\/[a-z0-9._-]+/gi, (m) => !/\/(Users|home)\/(you|your-name|runner)\b/i.test(m)],
  ['deployed site host', /\b[a-z0-9-]+\.vercel\.app\b/gi],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}/g],
  ['API key', /\bs[k]-[A-Za-z0-9_-]{16,}|\bapi[_]key=[^\s&"']+|\bxox[abp]-[A-Za-z0-9-]{10,}|\bAKIA[0-9A-Z]{16}\b/g],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g],
  ['Telegram chat id value', /telegram[_]chat[_]id\s*[:=]\s*["']?-?\d{5,}/gi],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];

// Files git would publish: tracked files plus new files that .gitignore does not exclude.
export function publishedFiles(root = ROOT) {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

export function scanText(text, terms = []) {
  const hits = [];
  for (const [label, re, keep = () => true] of CHECKS) {
    for (const m of text.matchAll(re)) if (keep(m[0])) hits.push({ label, match: m[0], index: m.index });
  }
  const lower = text.toLowerCase();
  for (const term of terms) {
    const t = term.toLowerCase();
    for (let i = lower.indexOf(t); i !== -1; i = lower.indexOf(t, i + t.length)) hits.push({ label: 'your word', match: text.slice(i, i + t.length), index: i });
  }
  return hits;
}

function main() {
  const argv = process.argv.slice(2);
  const all = argv.includes('--all');
  const terms = [...argv.filter((a) => a !== '--all'), ...String(process.env.LEAK_TERMS || '').split(',')].map((s) => s.trim()).filter(Boolean);
  const files = publishedFiles().filter((f) => all || !f.startsWith('data/'));
  let count = 0;
  for (const f of files) {
    let text;
    try { text = readFileSync(join(ROOT, f), 'utf8'); } catch { continue; }
    if (text.includes('\u0000')) continue; // binary
    for (const h of scanText(text, terms)) {
      const line = text.slice(0, h.index).split('\n').length;
      console.log(`${f}:${line}  ${h.label}: ${h.match}`);
      count++;
    }
  }
  console.log(count ? `\n${count} possible leaks in ${files.length} files. Fix them before you push.` : `No leaks found in ${files.length} files.`);
  process.exit(count ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
