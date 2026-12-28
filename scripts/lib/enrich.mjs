// Build step: adds employer ratings (data/company-ratings.json, optional) to every job in data/jobs.json.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { attachRatings } from '../../site/js/ratings.mjs';

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`${path}: ${err.message}`);
  }
}

export async function enrichJobs(data, root) {
  const ratings = await readJson(join(root, 'data', 'company-ratings.json'), { companies: [] });
  const options = data?.board?.ratings || {};
  const list = Array.isArray(data?.jobs) ? data.jobs : [];
  const showRatings = options.glassdoor !== false || options.repvue === true;
  const jobs = showRatings ? attachRatings(list, ratings, options) : list;
  return { ...data, ratingsUpdated: ratings.updated || null, jobs };
}
