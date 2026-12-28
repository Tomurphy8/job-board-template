import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanText } from '../scripts/leak-scan.mjs';

const labels = (t, terms) => scanText(t, terms).map((h) => h.label);
// Fixtures are built from parts so a plain text search of this repo stays clean.
const j = (...parts) => parts.join('');

test('the leak scan finds contact details, paths, hosts and keys', () => {
  assert.deepEqual(labels(j('mail jo.bloggs', '@', 'mail.test now')), ['email address']);
  assert.deepEqual(labels(j('call 077', '00 900123')), ['phone number']);
  assert.deepEqual(labels(j('call +', '44 20 7946 0000')), ['phone number']);
  assert.deepEqual(labels(j('see /', 'Users/jo/cv.pdf')), ['home folder path']);
  assert.deepEqual(labels(j('https://jo-jobs.vercel', '.app/')), ['deployed site host']);
  assert.deepEqual(labels(j('token gh', 'p_abcdefghijklmnopqrstuvwxyz0123')), ['GitHub token']);
  assert.deepEqual(labels(j('key s', 'k-abcdefghijklmnopqrstu')), ['API key']);
});

test('made-up examples and ordinary words pass', () => {
  assert.deepEqual(labels(j('Alex Example, alex', '@', 'example.com, ta', 's', 'k-list, ri', 's', 'k-based')), []);
  assert.deepEqual(labels('github-actions[bot] 41898282+github-actions[bot]@users.noreply.github.com'), []);
});

test('your own words are found whatever the case', () => {
  assert.deepEqual(labels('Written by JO BLOGGS', ['Jo Bloggs']), ['your word']);
});
