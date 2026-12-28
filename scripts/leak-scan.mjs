#!/usr/bin/env node
// Leak scan: run it before every push. It checks every file git would publish for personal details and secrets:
// email addresses, phone numbers, home-folder paths, deployed site hosts, API keys and tokens, plus any words
// you pass in (your name, your town, your employer).
//   node scripts/leak-scan.mjs                       built-in checks only
//   node scripts/leak-scan.mjs "Jo Bloggs" "Acme"    built-in checks plus your own words (case is ignored)
//   LEAK_TERMS="Jo Bloggs,Acme" node scripts/leak-scan.mjs
//   --all also scans data/ (scan results hold employers' own contact details, so it is skipped by default)
// Exit code 1 when anything is found, or when a tracked file cannot be read. PDF and Word files count as
// possible leaks (a CV is the usual one). Made-up examples (example.com, "Alex Example") pass.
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

// Files git would publish: tracked files plus new files that .gitignore does not exclude. NUL-separated,
// so names with spaces, quotes or new lines come through whole.
export function publishedFiles(root = ROOT) {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  return [...new Set(out.split('\0').filter(Boolean))];
}

// Tracked files deleted from the working tree (git will not publish their current state).
// Covers both unstaged deletions (gone from the working tree) and staged ones (gone from the index
// but still in HEAD). Either way the last committed content can still be pushed unchecked.
export function deletedFiles(root = ROOT) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const out = new Set(git(['ls-files', '-z', '--deleted']));
  let hasHead = true;
  try { execFileSync('git', ['rev-parse', '--verify', '-q', 'HEAD'], { cwd: root, stdio: 'ignore' }); } catch { hasHead = false; }
  if (hasHead) for (const f of git(['diff', '--cached', '--name-only', '-z', '--diff-filter=D', '--no-renames', 'HEAD'])) out.add(f);
  return out;
}

const DOCUMENT_RE = /\.(pdf|docx?|odt|rtf|pages)$/i;

// One file's verdict: { hits, skipped, error }. Pure apart from the read, so it is testable.
export function scanFile(path, rel, terms = []) {
  if (DOCUMENT_RE.test(rel)) return { hits: [{ label: 'document file (CV?)', match: rel, index: 0 }] };
  let buf;
  try { buf = readFileSync(path); } catch (e) { return { error: e.code || e.message }; }
  if (buf.includes(0)) return { skipped: 'binary' };
  return { hits: scanText(buf.toString('utf8'), terms) };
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
  const deleted = deletedFiles();
  const files = publishedFiles().filter((f) => (all || !f.startsWith('data/')) && !deleted.has(f));
  let count = 0;
  let unreadable = 0;
  // A deletion that is not committed yet still publishes the old file, so it counts as a failure.
  for (const f of deleted) { console.log(`${f}  deleted but not committed: commit the deletion or restore the file`); unreadable++; }
  const skipped = [];
  for (const f of files) {
    const full = join(ROOT, f);
    const r = scanFile(full, f, terms);
    if (r.error) { console.log(`${f}  could not be read (${r.error})`); unreadable++; continue; }
    if (r.skipped) { skipped.push(`${f} (${r.skipped})`); continue; }
    const text = r.hits.length && !DOCUMENT_RE.test(f) ? readFileSync(full, 'utf8') : '';
    for (const h of r.hits) {
      const line = text ? text.slice(0, h.index).split('\n').length : 1;
      console.log(`${f}:${line}  ${h.label}: ${h.match}`);
      count++;
    }
  }
  if (skipped.length) console.log(`Skipped ${skipped.length} binary files (check them by hand): ${skipped.join(', ')}`);
  if (unreadable) console.log(`${unreadable} files could not be read. The scan cannot vouch for them.`);
  console.log(count || unreadable ? `\n${count} possible leaks in ${files.length} files. Fix them before you push.` : `No leaks found in ${files.length} files.`);
  process.exit(count || unreadable ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
