import { fillLetter, DEFAULT_TEMPLATE, hasNotes, buildAnswers, wordCount, compNote } from './js/letter.mjs';
import { load, save, announceSync, STATUSES } from './js/store.mjs';
import { buildBookmarklet } from './js/bookmarklet.mjs';
import {
  MODES, HOURS, SOURCE_TYPES, ADDED, DEFAULT_FILTERS, normalizeJob, ageBucket, isNewSince,
  matchesFilters, sortJobs, sortsFor, sinceLastVisit, migrateFilters, sortWatchlist, watchlistLiveRoles, MIN_RATINGS,
} from './js/board.mjs';
import { ratingParts, ratingRows, ratingsForCompany, latestChecked, fmtChecked } from './js/ratings.mjs';

const MODE_LABEL = Object.fromEntries(MODES);
const HOURS_LABEL = Object.fromEntries(HOURS);
const MAX_CV_BYTES = 3 * 1024 * 1024;
const IN_PLAY = ['applied', 'recruiter', 'interviewing', 'offer'];

const $ = (sel, root = document) => root.querySelector(sel);
const state = {
  data: null,
  jobs: [],
  byId: new Map(),
  watch: [],
  filters: migrateFilters(load('filters', {})),
  board: { title: 'Job board', sectors: [], locations: [], ratings: {} },
  tracker: load('tracker', {}),
  notes: load('notes', {}),
  letters: load('letters', {}),
  profile: load('profile', {}),
  visitCutoff: 0,
  openId: null,
  lastFocus: null,
};

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : null);
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const fmtWhen = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function ago(iso) {
  if (!iso) return '';
  const d = Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} wk ago`;
  return fmtDate(iso);
}
let toastTimer;
// Plain toasts clear themselves; toasts with an action stay until used or dismissed.
function toast(msg, action) {
  const t = $('#toast');
  const clear = () => t.replaceChildren();
  clearTimeout(toastTimer);
  t.replaceChildren(h('span', { text: msg }));
  if (action) {
    t.append(
      h('button', { type: 'button', class: 'link-btn', onclick: () => { action.run(); clear(); } }, action.label),
      h('button', { type: 'button', class: 'link-btn', onclick: clear }, 'Dismiss'),
    );
  } else {
    toastTimer = setTimeout(clear, 3200);
  }
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
function shortLocation(loc = '') {
  const tidy = (s) => s.replace(/,\s*(Greater London|England)\b/gi, '').replace(/\bUnited Kingdom\b/gi, 'UK').replace(/\bUnited States\b/gi, 'US').replace(/\s+/g, ' ').trim();
  const parts = [...new Set(String(loc).split(/\s*;\s*/).filter(Boolean).map(tidy))];
  const first = parts[0] || '';
  const label = first.length > 40 ? `${first.slice(0, 38)}…` : first;
  return parts.length > 1 ? `${label} +${parts.length - 1}` : label;
}
const isNew = (job) => isNewSince(job, state.visitCutoff);
const findJob = (id) => state.byId.get(id) || state.tracker[id]?.job;

// ---------- visits ----------
function trackVisit() {
  const v = load('visit', null);
  const now = Date.now();
  if (!v) {
    state.visitCutoff = 0;
    save('visit', { prev: 0, current: now });
    return;
  }
  // A new visit starts after 30 minutes away.
  if (now - v.current > 30 * 60e3) {
    state.visitCutoff = v.current;
    save('visit', { prev: v.current, current: now });
  } else {
    state.visitCutoff = v.prev;
    save('visit', { prev: v.prev, current: now });
  }
}

// ---------- tracker ----------
function snapshot(job) {
  return { id: job.id, title: job.title, company: job.company, url: job.url, applyUrl: job.applyUrl, sector: job.sector, score: job.score, location: job.location, workMode: job.workMode, locName: job.locName, locPriority: job.locPriority, hours: job.hours, salary: job.salary, keywords: job.keywords, closesAt: job.closesAt };
}
function setStatus(job, status) {
  const cur = state.tracker[job.id];
  if (!status) {
    delete state.tracker[job.id];
  } else {
    const history = { ...(cur?.history || {}) };
    history[status] ||= new Date().toISOString();
    state.tracker[job.id] = { status, updatedAt: new Date().toISOString(), history, job: snapshot(job) };
  }
  save('tracker', state.tracker);
  renderAll();
}
function setNote(job, text) {
  const t = String(text || '').slice(0, 2000);
  if (t.trim()) state.notes[job.id] = t;
  else delete state.notes[job.id];
  save('notes', state.notes);
  // A note on an untracked role saves it, so the note shows in the tracker.
  if (t.trim() && !state.tracker[job.id]) setStatus(job, 'saved');
  else renderAll();
}

// ---------- filters ----------
function filtered() {
  const now = Date.now();
  const list = state.jobs.filter((j) => matchesFilters(j, state.filters, { now, cutoff: state.visitCutoff, status: state.tracker[j.id]?.status, note: state.notes[j.id] }));
  return sortJobs(list, state.filters.sort);
}
function saveFilters() {
  save('filters', state.filters);
  renderBoard();
}
function activeFilterCount() {
  const f = state.filters;
  return f.locs.length + f.sectors.length + f.modes.length + f.hours.length + (f.minRating ? 1 : 0) + (f.hasRatings ? 1 : 0) + f.sourceTypes.length + f.statuses.length
    + (f.min ? 1 : 0) + (f.onlyNew ? 1 : 0) + (f.added ? 1 : 0) + (f.salary ? 1 : 0) + (f.highPay ? 1 : 0) + (f.hideDone ? 1 : 0) + (f.q ? 1 : 0);
}
function filterChip(group, value, label, n) {
  const input = h('input', { type: 'checkbox', value, 'data-group': group });
  input.checked = state.filters[group].includes(value);
  input.addEventListener('change', () => {
    const set = new Set(state.filters[group]);
    if (input.checked) set.add(value); else set.delete(value);
    state.filters[group] = [...set];
    saveFilters();
  });
  return h('label', { class: 'chip' }, input, label, n != null && h('span', { class: 'n', text: String(n) }));
}
function buildFilterControls() {
  const counts = (fn) => state.jobs.reduce((m, j) => { const k = fn(j); m[k] = (m[k] || 0) + 1; return m; }, {});
  const loc = counts((j) => j.locName);
  const sec = counts((j) => j.sector);
  const mode = counts((j) => j.workMode);
  const hrs = counts((j) => j.hours);
  const src = counts((j) => j.sourceType);
  // Board order from the profile first, then anything else the data holds.
  const ordered = (names, present) => [...new Set([...names, ...Object.keys(present)])].filter((k) => present[k]);
  $('#f-loc').replaceChildren(...ordered(state.board.locations.map((l) => l.name), loc).map((k) => filterChip('locs', k, k, loc[k])));
  $('#f-sector').replaceChildren(...ordered(state.board.sectors, sec).map((k) => filterChip('sectors', k, k, sec[k])));
  $('#f-mode').replaceChildren(...MODES.filter(([k]) => mode[k]).map(([k, l]) => filterChip('modes', k, l, mode[k])));
  $('#f-hours').replaceChildren(...HOURS.filter(([k]) => hrs[k]).map(([k, l]) => filterChip('hours', k, l, hrs[k])));
  const ratingsOn = state.board.ratings?.glassdoor !== false || state.board.ratings?.repvue === true;
  $('#f-rating-wrap').hidden = !ratingsOn;
  $('#f-hasratings-wrap').hidden = !ratingsOn;
  $('#f-rating').replaceChildren(...MIN_RATINGS.map(([r, label]) => {
    const input = h('input', { type: 'radio', name: 'f-rating', value: String(r) });
    input.checked = state.filters.minRating === r;
    input.addEventListener('change', () => { state.filters.minRating = r; saveFilters(); });
    return h('label', { class: 'chip' }, input, label);
  }));
  $('#f-source').replaceChildren(...SOURCE_TYPES.filter(([k]) => src[k]).map(([k, l]) => filterChip('sourceTypes', k, l, src[k])));
  $('#f-status').replaceChildren(...[{ id: 'none', label: 'Not tracked' }, ...STATUSES].map((s) => filterChip('statuses', s.id, s.label)));
  $('#f-added').replaceChildren(...ADDED.map(([d, label]) => {
    const input = h('input', { type: 'radio', name: 'f-added', value: String(d) });
    input.checked = state.filters.added === d;
    input.addEventListener('change', () => { state.filters.added = d; saveFilters(); });
    return h('label', { class: 'chip' }, input, label);
  }));
  $('#f-sort').replaceChildren(...sortsFor(state.board).map(([id, label]) => h('option', { value: id, text: label })));
  syncFilterInputs();
}
function syncFilterInputs() {
  const f = state.filters;
  $('#f-q').value = f.q;
  $('#f-min').value = f.min;
  $('#f-min-out').value = f.min;
  $('#f-new').checked = f.onlyNew;
  $('#f-salary').checked = f.salary;
  $('#f-highpay').checked = f.highPay;
  $('#f-hide').checked = f.hideDone;
  $('#f-hasratings').checked = f.hasRatings;
  $('#f-sort').value = f.sort;
  document.querySelectorAll('#filters input[data-group]').forEach((i) => { i.checked = f[i.dataset.group].includes(i.value); });
  document.querySelectorAll('#f-added input').forEach((i) => { i.checked = Number(i.value) === f.added; });
  document.querySelectorAll('#f-rating input').forEach((i) => { i.checked = Number(i.value) === f.minRating; });
}
function resetFilters() {
  state.filters = { ...DEFAULT_FILTERS, sort: state.filters.sort };
  syncFilterInputs();
  saveFilters();
}
function wireFilters() {
  let qTimer;
  $('#f-q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.filters.q = e.target.value; saveFilters(); }, 120);
  });
  $('#f-min').addEventListener('input', (e) => { state.filters.min = Number(e.target.value); $('#f-min-out').value = e.target.value; saveFilters(); });
  for (const [id, key] of [['#f-new', 'onlyNew'], ['#f-salary', 'salary'], ['#f-hide', 'hideDone'], ['#f-hasratings', 'hasRatings']]) {
    $(id).addEventListener('change', (e) => { state.filters[key] = e.target.checked; saveFilters(); });
  }
  // High pay on sorts by posted pay; off goes back to best fit if the pay sort was still on.
  $('#f-highpay').addEventListener('change', (e) => {
    const on = e.target.checked;
    state.filters.highPay = on;
    if (on) state.filters.sort = 'pay';
    else if (state.filters.sort === 'pay') state.filters.sort = 'score';
    $('#f-sort').value = state.filters.sort;
    saveFilters();
  });
  $('#f-sort').addEventListener('change', (e) => { state.filters.sort = e.target.value; saveFilters(); });
  $('#f-reset').addEventListener('click', resetFilters);
  $('#empty-reset').addEventListener('click', resetFilters);

  const panel = $('#filters');
  const btn = $('#filters-open');
  const close = () => { panel.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); if (!state.openId) $('#scrim').hidden = true; };
  btn.addEventListener('click', () => {
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    $('#scrim').hidden = !open;
    if (open) $('#f-q').focus();
  });
  $('#scrim').addEventListener('click', () => { close(); if (state.openId) closeDrawer(); });
  $('#f-done').addEventListener('click', () => { close(); btn.focus(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel.classList.contains('open')) close(); });
}

// ---------- board ----------
function bookmarkIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M6 3.75h12a.75.75 0 0 1 .75.75v16.2l-6.75-4.5-6.75 4.5V4.5A.75.75 0 0 1 6 3.75Z');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.6');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}

// Filled means unseen since the last visit; the words give the age.
function newBadge(job) {
  const age = ageBucket(job);
  const unseen = isNew(job);
  if (!age && !unseen) return null;
  const text = age === 'today' ? 'New today' : age === 'week' ? 'This week' : 'New';
  return h('span', { class: `tag ${unseen ? 'tag-new' : 'tag-age'}`, text });
}

function highPayBadge(job) {
  return job.highPay ? h('span', { class: 'tag tag-pay', text: 'High pay' }) : null;
}
function closingBadge(job) {
  if (!job.closesAt) return null;
  const days = Math.ceil((Date.parse(job.closesAt) - Date.now()) / 864e5);
  return days >= 0 && days <= 5 ? h('span', { class: 'tag tag-age', title: `Closes ${fmtDate(job.closesAt)}`, text: days <= 1 ? 'Closes tomorrow' : `Closes in ${days} days` }) : null;
}

// "Glassdoor 3.7 (1.3K reviews)": each value opens its source page.
function ratingLine(job) {
  const parts = ratingParts(job).filter((p) => safeUrl(p.href));
  if (!parts.length) return null;
  const kids = [];
  parts.forEach((p, i) => {
    if (i) kids.push(h('span', { class: 'sep', 'aria-hidden': 'true', text: ' · ' }));
    kids.push(h('a', { href: p.href, target: '_blank', rel: 'noopener', title: p.title, onclick: (e) => e.stopPropagation(), text: p.text }));
  });
  return h('p', { class: 'job-ratings' }, kids);
}

function jobRow(job, i) {
  const tracked = state.tracker[job.id];
  const tier = job.score >= 75 ? 'tier-a' : job.score < 50 ? 'tier-c' : 'tier-b';
  const note = state.notes[job.id];
  const saveBtn = h('button', {
    type: 'button',
    class: 'save-btn',
    'aria-pressed': tracked ? 'true' : 'false',
    'aria-label': tracked ? `Remove ${job.title} at ${job.company} from tracker` : `Save ${job.title} at ${job.company}`,
    onclick: (e) => { e.stopPropagation(); setStatus(job, tracked ? null : 'saved'); },
  }, bookmarkIcon());
  const meta = [
    h('span', { class: 'geo', text: `${job.locName} · ${MODE_LABEL[job.workMode]}` }),
    h('span', { text: shortLocation(job.location), title: job.location }),
    job.sector !== 'Other' && h('span', { text: job.sector }),
    job.hours !== 'unknown' && h('span', { text: HOURS_LABEL[job.hours] }),
    job.salary && h('span', { class: 'salary', text: job.salary }),
    h('span', { text: job.postedAt ? ago(job.postedAt) : `Seen ${ago(job.firstSeen).toLowerCase()}` }),
    h('span', { text: job.source }),
  ];
  return h('li', {
    class: `job ${tier}${state.openId === job.id ? ' is-open' : ''}`,
    style: `--i:${Math.min(i, 20)}`,
    'data-id': job.id,
    onclick: (e) => { if (!e.target.closest('a,button')) openJob(job.id); },
  },
  h('div', { class: 'score' },
    h('span', { class: 'score-n', 'aria-hidden': 'true', text: String(job.score) }),
    h('span', { class: 'score-l', 'aria-hidden': 'true', text: 'fit' }),
    h('span', { class: 'sr-only', text: `Fit ${job.score} out of 100` })),
  h('div', { class: 'job-main' },
    h('p', { class: 'job-co' }, job.company, newBadge(job), highPayBadge(job), closingBadge(job), job.temporary && h('span', { class: 'tag tag-age', text: 'Temporary' })),
    h('h3', { class: 'job-title' }, h('a', { href: `#job/${job.id}`, onclick: (e) => { e.preventDefault(); openJob(job.id); } }, job.title)),
    h('p', { class: 'job-meta' }, meta),
    ratingLine(job),
    job.scoreReasons?.[0] && h('p', { class: 'job-reason', text: job.scoreReasons.slice(0, 3).join(' · ') }),
    note && h('p', { class: 'job-note', text: note.length > 140 ? `${note.slice(0, 138)}…` : note })),
  h('div', { class: 'job-side' },
    tracked && h('span', { class: `pill st-${tracked.status}`, text: STATUSES.find((s) => s.id === tracked.status)?.label }),
    saveBtn));
}

function renderBoard() {
  if (!state.data) return;
  const list = filtered();
  const n = activeFilterCount();
  $('#f-active-count').textContent = n ? `(${n})` : '';
  $('#f-done-n').textContent = list.length;
  $('#count').replaceChildren(h('b', { text: String(list.length) }), list.length === state.jobs.length ? ' roles' : ` of ${state.jobs.length} roles`);
  $('#jobs').replaceChildren(...list.map(jobRow));
  $('#empty').hidden = list.length > 0;
}

function renderFigures() {
  const tr = Object.values(state.tracker);
  const changed = state.watch.filter((w) => w.status === 'changed').length;
  $('#fg-live').textContent = state.jobs.length;
  $('#fg-new').textContent = state.jobs.filter(isNew).length;
  $('#fg-play').textContent = tr.filter((t) => IN_PLAY.includes(t.status)).length;
  $('#fg-watch').textContent = changed;
  $('#tab-tracked').textContent = tr.length || '';
  const today = state.jobs.filter((j) => ageBucket(j) === 'today').length;
  const tabNew = $('#tab-new');
  tabNew.hidden = !today;
  tabNew.textContent = String(today);
  tabNew.title = `${today} roles added in the last 24 hours`;
  const tabWatch = $('#tab-watch');
  tabWatch.hidden = !changed;
  tabWatch.textContent = String(changed);
  tabWatch.title = `${changed} careers pages changed`;
  renderSince();
  if (state.data) {
    const d = new Date(state.data.generatedAt);
    const ok = state.data.sourcesOk?.length || 0;
    const failed = state.data.sourcesFailed?.length || 0;
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#edition').replaceChildren(
      date,
      Number.isNaN(d.getTime()) ? '' : h('span', {}, '  ·  Scan ', h('b', { text: fmtWhen(d) })),
      `  ·  ${state.data.stats?.boardsChecked || 0} employer boards, ${ok} sources`,
      failed ? `  ·  ${failed} unreachable` : '',
    );
  }
}

function applyQuickFilter(patch) {
  state.filters = { ...state.filters, ...patch };
  syncFilterInputs();
  saveFilters();
  $('#jobs').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function renderSince() {
  const el = $('#since');
  if (!state.data) { el.hidden = true; return; }
  const today = state.jobs.filter((j) => ageBucket(j) === 'today').length;
  const week = state.jobs.filter((j) => ageBucket(j)).length;
  const highPay = state.jobs.filter((j) => j.highPay).length;
  const visit = state.visitCutoff ? sinceLastVisit(state.jobs, state.visitCutoff) : { count: 0, top: [] };
  const showVisit = visit.count > 0;
  const top = showVisit ? visit.top : sortJobs(state.jobs.filter((j) => ageBucket(j)), 'score').slice(0, 3);
  const when = state.visitCutoff ? fmtWhen(state.visitCutoff) : '';
  el.hidden = false;
  el.replaceChildren(...[
    h('div', { class: 'brief-head' },
      h('h2', { class: 'kicker', id: 'since-h', text: showVisit ? 'Since your last visit' : 'This week' }),
      h('p', {}, showVisit ? [h('b', { text: String(visit.count) }), ` new ${visit.count === 1 ? 'role' : 'roles'} since ${when}`] : [state.visitCutoff ? `Nothing new since ${when}. Best of the week:` : 'Best fit among this week\'s roles:'])),
    top.length > 0 ? h('ol', { class: 'brief-top', 'aria-label': 'Best fit among new roles' }, top.map((j) => h('li', {},
      h('button', { type: 'button', class: 'brief-job', onclick: () => openJob(j.id) },
        h('span', { class: 'brief-score', text: String(j.score) }),
        h('span', { class: 'brief-text' }, h('span', { class: 'brief-t', text: j.title }), h('span', { class: 'brief-co', text: `${j.company}, ${j.locName}` })))))) : h('p', { class: 'muted', text: 'No roles added this week.' }),
    h('div', { class: 'brief-actions' },
      showVisit && h('button', { type: 'button', class: 'btn primary', onclick: () => applyQuickFilter({ onlyNew: true, added: 0, sort: 'score' }) }, 'Show all ', h('b', { text: String(visit.count) })),
      h('button', { type: 'button', class: 'btn ghost', disabled: !today, onclick: () => applyQuickFilter({ added: 1, onlyNew: false }) }, 'Today ', h('b', { text: String(today) })),
      h('button', { type: 'button', class: 'btn ghost', disabled: !week, onclick: () => applyQuickFilter({ added: 7, onlyNew: false }) }, 'This week ', h('b', { text: String(week) })),
      h('button', { type: 'button', class: 'btn ghost', disabled: !highPay, onclick: () => applyQuickFilter({ highPay: true, sort: 'pay' }) }, 'High pay ', h('b', { text: String(highPay) }))),
  ].filter(Boolean));
}

// ---------- drawer ----------
const letterTemplate = () => state.profile.letterTemplate?.trim() || DEFAULT_TEMPLATE;
function currentLetter(job) {
  const saved = state.letters[job.id];
  if (saved?.text) return saved.text;
  return fillLetter(letterTemplate(), job, state.profile);
}
function updateWordCount() {
  const text = $('#d-letter').value;
  const n = wordCount(text);
  const el = $('#d-wc');
  const off = n < 120 || n > 300;
  el.textContent = off ? `${n} words. Aim for 150 to 250.` : `${n} words`;
  el.classList.toggle('bad', off);
  $('#d-letter-note').hidden = !hasNotes(text);
}
function renderComp(job) {
  const el = $('#d-comp');
  el.className = `comp${job.salary ? '' : ' none'}${job.highPay ? ' high' : ''}`;
  el.replaceChildren(
    job.salary ? h('span', {}, highPayBadge(job), job.highPay ? ' ' : '', 'Pay ', h('b', { text: job.salary })) : h('span', { text: 'No pay in the advert' }),
    h('span', { class: 'small', text: compNote(job) }));
}
function renderRatings(job) {
  const r = job.ratings || ratingsForCompany(null, job.company);
  const rows = ratingRows({ ...job, ratings: r });
  const checked = latestChecked({ ratings: r });
  const link = (href, label) => safeUrl(href) && h('a', { href, target: '_blank', rel: 'noopener', text: label });
  $('#d-ratings').replaceChildren(...[
    rows.length
      ? h('dl', { class: 'rating-rows' }, rows.map((row) => h('div', {},
        h('dt', { text: row.label }),
        h('dd', {}, safeUrl(row.href) ? h('a', { href: row.href, target: '_blank', rel: 'noopener', title: row.title, text: row.value }) : row.value))))
      : h('p', { class: 'muted small', text: r.matched ? 'No published ratings found.' : 'Not rated yet.' }),
    h('p', { class: 'rating-links' },
      link(r.links.repvue, r.repvue?.url ? 'RepVue profile' : 'Search RepVue'),
      link(r.links.glassdoor, r.glassdoor?.url ? 'Glassdoor profile' : 'Search Glassdoor')),
    checked && h('p', { class: 'muted small', text: `Checked ${fmtChecked(checked)}.${[r.repvue, r.glassdoor].some((x) => x?.type === 'reported') ? ' Some figures come from search results, so open the profile before you quote one.' : ''}` }),
  ].filter(Boolean));
}
function renderStatus(job) {
  const cur = state.tracker[job.id]?.status;
  $('#d-status').replaceChildren(...STATUSES.map((s) => h('button', {
    type: 'button',
    'aria-pressed': cur === s.id ? 'true' : 'false',
    onclick: () => { setStatus(job, cur === s.id ? null : s.id); renderStatus(job); },
  }, s.label)));
}
function renderDrawer(job) {
  $('#d-score').textContent = job.score;
  $('#d-company').textContent = job.company;
  $('#d-title').textContent = job.title;
  $('#d-meta').textContent = [job.location, MODE_LABEL[job.workMode], job.sector !== 'Other' ? job.sector : null, job.hours !== 'unknown' ? HOURS_LABEL[job.hours] : null, job.temporary ? 'Temporary or fixed term' : null, job.postedAt ? `Posted ${fmtDate(job.postedAt)}` : null, job.closesAt ? `Closes ${fmtDate(job.closesAt)}` : null, job.source].filter(Boolean).join(' · ');
  const flags = [job.travelHeavy && 'The advert mentions a lot of travel.', job.needsDriving && 'The advert asks for a driving licence or a car.'].filter(Boolean);
  $('#d-reasons').replaceChildren(...(job.scoreReasons || []).map((r) => h('li', { text: r })), ...flags.map((f) => h('li', { text: f })));
  renderComp(job);
  const ratingsOn = state.board.ratings?.glassdoor !== false || state.board.ratings?.repvue === true;
  $('#d-ratings-sec').hidden = !ratingsOn;
  if (ratingsOn) renderRatings(job);
  renderStatus(job);
  $('#d-notes').value = state.notes[job.id] || '';
  $('#d-letter').value = currentLetter(job);
  updateWordCount();
  $('#d-answers').replaceChildren(...buildAnswers(job, state.profile).map((a) => h('div', { class: `answer${a.missing ? ' missing' : ''}` },
    h('div', { class: 'answer-h' },
      h('h4', { text: a.label }),
      !a.missing && !a.hint && h('button', { type: 'button', class: 'copy-btn', onclick: async () => toast((await copyText(a.text)) ? `Copied: ${a.label}` : 'Copy failed') }, 'Copy')),
    h('p', {}, a.missing ? h('a', { href: '#profile', text: 'Add this to your profile' }) : a.text))));
  $('#d-snippet').textContent = job.descriptionSnippet || 'No advert text came with this listing. Open the advert for the full brief.';
  const view = $('#d-view');
  const url = safeUrl(job.url);
  view.hidden = !url;
  if (url) view.href = url;
  $('#d-apply').disabled = !safeUrl(job.applyUrl || job.url);
}
function openJob(id, fromHash = false) {
  const job = findJob(id);
  if (!job) return;
  if (!fromHash && location.hash !== `#job/${id}`) history.pushState(null, '', `#job/${id}`);
  state.lastFocus ||= document.activeElement;
  state.openId = id;
  renderDrawer(normalizeJob(job));
  $('#drawer').hidden = false;
  $('#scrim').hidden = false;
  for (const el of document.querySelectorAll('body > header, body > main, body > .skip')) el.inert = true;
  document.body.style.overflow = 'hidden';
  document.querySelectorAll('.job.is-open').forEach((el) => el.classList.remove('is-open'));
  document.querySelector(`.job[data-id="${CSS.escape(id)}"]`)?.classList.add('is-open');
  $('#d-close').focus();
}
function closeDrawer(fromHash = false) {
  if (!state.openId) return;
  state.openId = null;
  $('#drawer').hidden = true;
  $('#scrim').hidden = true;
  for (const el of document.querySelectorAll('body > header, body > main, body > .skip')) el.inert = false;
  document.body.style.overflow = '';
  document.querySelectorAll('.job.is-open').forEach((el) => el.classList.remove('is-open'));
  if (!fromHash && location.hash.startsWith('#job/')) history.pushState(null, '', '#board');
  state.lastFocus?.focus?.();
  state.lastFocus = null;
}
function wireDrawer() {
  $('#d-close').addEventListener('click', () => closeDrawer());
  document.addEventListener('keydown', (e) => {
    if (!state.openId) return;
    if (e.key === 'Escape') closeDrawer();
    if (e.key === 'Tab') {
      const f = [...$('#drawer').querySelectorAll('a[href]:not([hidden]),button:not([disabled]),textarea,input,select')].filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  const openJobNow = () => normalizeJob(findJob(state.openId));
  let editTimer;
  $('#d-letter').addEventListener('input', (e) => {
    updateWordCount();
    clearTimeout(editTimer);
    const id = state.openId;
    editTimer = setTimeout(() => {
      state.letters[id] = { ...(state.letters[id] || {}), text: e.target.value };
      save('letters', state.letters);
    }, 300);
  });
  let noteTimer;
  $('#d-notes').addEventListener('input', (e) => {
    clearTimeout(noteTimer);
    const job = openJobNow();
    noteTimer = setTimeout(() => { setNote(job, e.target.value); renderStatus(job); }, 400);
  });
  $('#d-reset-letter').addEventListener('click', () => {
    const job = openJobNow();
    delete state.letters[job.id];
    save('letters', state.letters);
    $('#d-letter').value = fillLetter(letterTemplate(), job, state.profile);
    updateWordCount();
  });
  $('#d-copy-letter').addEventListener('click', async () => toast((await copyText($('#d-letter').value)) ? 'Letter copied' : 'Copy failed'));
  $('#d-apply').addEventListener('click', async () => {
    const job = openJobNow();
    const target = safeUrl(job.applyUrl || job.url);
    if (!target) return;
    const coverLetter = $('#d-letter').value;
    if (hasNotes(coverLetter)) toast('The letter still has notes in [square brackets]. Edit them before you send it.');
    // The letter reaches the autofill script through the board's own sync, bound to the form's host.
    // Nothing goes in the form's URL.
    save('lastKit', { coverLetter, jobTitle: job.title, company: job.company, host: new URL(target).hostname, at: new Date().toISOString() });
    announceSync();
    const copied = await copyText(coverLetter);
    window.open(target, '_blank', 'noopener');
    if (!state.tracker[job.id]) setStatus(job, 'saved');
    toast(copied ? 'Letter copied. Form opened in a new tab.' : 'Form opened in a new tab.', {
      label: 'Mark as applied',
      run: () => { setStatus(job, 'applied'); if (state.openId === job.id) renderStatus(job); },
    });
  });
}

// ---------- tracker view ----------
function renderTracker() {
  const entries = Object.values(state.tracker).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  $('#track-empty').hidden = entries.length > 0;
  $('#track-cols').hidden = entries.length === 0;
  $('#csv-btn').disabled = entries.length === 0;
  $('#track-cols').replaceChildren(...STATUSES.map((s) => {
    const items = entries.filter((e) => e.status === s.id);
    return h('section', { class: 'track-col', 'aria-label': s.label },
      h('h2', {}, s.label, h('span', { text: String(items.length) })),
      !items.length && h('p', { class: 'muted small', text: 'None' }),
      h('ol', {}, items.map((e) => {
        const live = state.byId.has(e.job.id);
        const sel = h('select', { 'aria-label': `Status for ${e.job.title} at ${e.job.company}` },
          STATUSES.map((o) => h('option', { value: o.id, text: o.label })),
          h('option', { value: '', text: 'Remove' }));
        sel.value = e.status;
        sel.addEventListener('change', () => setStatus(state.byId.get(e.job.id) || e.job, sel.value || null));
        const dates = Object.entries(e.history || {}).map(([k, v]) => `${STATUSES.find((x) => x.id === k)?.label || k} ${fmtDate(v)}`).join(' · ');
        const note = state.notes[e.job.id];
        return h('li', { class: 'card' },
          h('p', { class: 'card-co', text: e.job.company }),
          h('p', { class: 'card-t' }, h('button', { type: 'button', onclick: () => openJob(e.job.id) }, e.job.title)),
          h('p', { class: 'card-meta' }, `Fit ${e.job.score} · ${dates}`, !live && h('span', { class: 'gone', text: ' · Advert closed' })),
          note && h('p', { class: 'card-note', text: note }),
          sel);
      })));
  }));
}
function exportCsv() {
  const cols = ['status', 'company', 'title', 'sector', 'score', 'location', 'salary', ...STATUSES.map((s) => s.id), 'notes', 'url'];
  const esc = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // keep spreadsheet formulas inert
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = Object.values(state.tracker).map((e) => [e.status, e.job.company, e.job.title, e.job.sector, e.job.score, e.job.location, e.job.salary,
    ...STATUSES.map((s) => e.history?.[s.id]), state.notes[e.job.id], e.job.url].map(esc).join(','));
  const blob = new Blob([`${cols.join(',')}\n${rows.join('\n')}\n`], { type: 'text/csv;charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: `job-tracker-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// ---------- watchlist view ----------
const WATCH_LABEL = { changed: 'Changed', new: 'First check', unchanged: 'No change', error: 'Unreachable' };
function renderWatchlist() {
  const items = sortWatchlist(state.watch);
  const live = watchlistLiveRoles(items, state.jobs);
  $('#watch-empty').hidden = items.length > 0;
  const changed = items.filter((w) => w.status === 'changed').length;
  $('#watch-meta').textContent = items.length ? `${items.length} pages · ${changed} changed${state.data ? ` · checked ${fmtWhen(state.data.generatedAt)}` : ''}` : '';
  $('#watch-list').replaceChildren(...items.map((w) => {
    const delta = w.words && w.prevWords ? w.words - w.prevWords : 0;
    const url = safeUrl(w.url);
    return h('li', { class: `w-row w-${w.status}` },
      h('span', { class: 'w-status', text: WATCH_LABEL[w.status] || w.status }),
      h('div', {},
        h('p', { class: 'w-name', text: w.name }),
        h('p', { class: 'w-meta' },
          url && h('a', { href: url, target: '_blank', rel: 'noopener', text: url.replace(/^https?:\/\/(www\.)?/, '') }),
          w.lastChanged ? `  ·  changed ${fmtDate(w.lastChanged)}` : '',
          delta ? `  ·  ${delta > 0 ? '+' : ''}${delta} words` : '',
          w.status === 'error' && w.error ? `  ·  ${w.error}` : '',
          w.note ? `  ·  ${w.note}` : '')),
      live[w.url] ? h('span', { class: 'w-live', text: `${live[w.url]} live ${live[w.url] === 1 ? 'role' : 'roles'}` }) : h('span'));
  }));
}

// ---------- profile ----------
function fillProfileForm() {
  const form = $('#profile-form');
  for (const el of form.elements) if (el.name) el.value = state.profile[el.name] || '';
  if (!form.elements.letterTemplate.value) form.elements.letterTemplate.value = DEFAULT_TEMPLATE;
  renderCv();
}
function renderCv() {
  const cv = load('cv', null);
  $('#cv-name').textContent = cv ? `${cv.name} · ${Math.max(1, Math.round(cv.size / 1024))} KB` : 'No CV uploaded';
  $('#cv-box').classList.toggle('has-cv', !!cv);
  $('#cv-remove').hidden = !cv;
}
function wireProfile() {
  const form = $('#profile-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const data = {};
    for (const el of form.elements) if (el.name) data[el.name] = el.name === 'letterTemplate' ? el.value.replace(/[\u2014\u2013]/g, '-').slice(0, 6000) : el.value.trim();
    if (data.letterTemplate?.trim() === DEFAULT_TEMPLATE) data.letterTemplate = '';
    if (data.linkedin && !/^https?:\/\//i.test(data.linkedin)) data.linkedin = `https://${data.linkedin}`;
    state.profile = data;
    const ok = save('profile', data);
    announceSync();
    $('#profile-saved').textContent = ok ? 'Saved' : 'Could not save. Check browser storage settings.';
    setTimeout(() => { $('#profile-saved').textContent = ''; }, 2500);
    renderSetup();
  });
  $('#cv-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_CV_BYTES) { toast('That file is over 3 MB. Export a smaller PDF.'); return; }
    if (!/\.(pdf|docx?)$/i.test(file.name)) { toast('Upload a PDF or Word file.'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const ok = save('cv', { name: file.name, type: file.type || 'application/pdf', size: file.size, dataUrl: reader.result, savedAt: new Date().toISOString() });
      if (!ok) { toast('Browser storage is full. Try a smaller file.'); return; }
      announceSync();
      renderCv();
      renderSetup();
      toast('CV saved');
    };
    reader.readAsDataURL(file);
  });
  $('#cv-remove').addEventListener('click', () => { save('cv', null); announceSync(); renderCv(); renderSetup(); });
}

// ---------- setup ----------
function renderSetup() {
  const script = document.documentElement.dataset.tjbkitScript;
  const p = state.profile;
  const profileOk = !!(p.firstName && p.lastName && p.email && p.phone);
  const cvOk = !!load('cv', null);
  const set = (id, ok, okText, todoText) => {
    const el = $(id);
    el.textContent = ok ? okText : todoText;
    el.className = `status ${ok ? 'ok' : 'todo'}`;
  };
  set('#st-script', !!script, `Connected (v${script})`, 'Not detected on this page yet');
  set('#st-profile', profileOk, 'Profile complete', 'Name, email and phone still needed');
  set('#st-cv', cvOk, 'CV stored', 'No CV yet. Upload it on the Profile tab.');
  $('#step-1').classList.toggle('done', !!script);
  $('#step-2').classList.toggle('done', !!script);
  $('#step-3').classList.toggle('done', profileOk);
  $('#step-4').classList.toggle('done', cvOk);
  $('#setup-dot').hidden = !!(script && profileOk && cvOk);
  $('#bm-link').href = buildBookmarklet(p, load('lastKit', null)?.coverLetter || '');
}

// ---------- routing ----------
const VIEWS = ['board', 'tracker', 'watchlist', 'profile', 'setup'];
function route() {
  const hash = location.hash.slice(1);
  if (hash.startsWith('job/')) {
    showView('board');
    if (state.data) openJob(hash.slice(4), true);
    return;
  }
  closeDrawer(true);
  showView(VIEWS.includes(hash) ? hash : 'board');
}
function showView(name) {
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== name;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (name === 'tracker') renderTracker();
  if (name === 'watchlist') renderWatchlist();
  if (name === 'profile') fillProfileForm();
  if (name === 'setup') renderSetup();
}

function renderAll() {
  renderFigures();
  renderBoard();
  if (!$('#view-tracker').hidden) renderTracker();
  if (!$('#view-watchlist').hidden) renderWatchlist();
}

// ---------- theme ----------
function wireTheme() {
  $('#theme-btn').addEventListener('click', () => {
    const root = document.documentElement;
    const current = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('tjb.theme', next); } catch { /* per-browser preference only */ }
  });
}
// The board title from profile.json ("Alex's job board"): last word in the accent style.
function applyTitle() {
  const t = String(state.board.title || 'Job board').trim();
  const cut = t.lastIndexOf(' ');
  $('#mark-a').textContent = cut > 0 ? t.slice(0, cut) : t;
  $('#mark-b').textContent = cut > 0 ? t.slice(cut + 1) : '';
  $('#mark').setAttribute('aria-label', t);
  document.title = t;
}

// ---------- data ----------
async function loadJobs() {
  $('#load-error').hidden = true;
  $('#jobs').replaceChildren(...Array.from({ length: 6 }, () => h('li', { class: 'skeleton', 'aria-hidden': 'true' })));
  try {
    const res = await fetch('/data/jobs.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.data = data;
    if (data.board && typeof data.board === 'object') state.board = { ...state.board, ...data.board };
    applyTitle();
    state.jobs = (Array.isArray(data.jobs) ? data.jobs : []).map(normalizeJob).filter((j) => j.id);
    state.byId = new Map(state.jobs.map((j) => [j.id, j]));
    state.watch = Array.isArray(data.watchlist) ? data.watchlist : [];
    // Refresh tracker snapshots with the latest listing data.
    for (const [id, t] of Object.entries(state.tracker)) {
      const live = state.byId.get(id);
      if (live) t.job = snapshot(live);
    }
    save('tracker', state.tracker);
    buildFilterControls();
    $('#jobs').classList.add('intro');
    renderAll();
    setTimeout(() => $('#jobs').classList.remove('intro'), 1200);
    route();
  } catch (err) {
    $('#jobs').replaceChildren();
    $('#load-error').hidden = false;
    $('#load-error-msg').textContent = String(err.message || err);
  }
}

function init() {
  trackVisit();
  wireTheme();
  wireFilters();
  wireDrawer();
  wireProfile();
  $('#csv-btn').addEventListener('click', exportCsv);
  $('#retry').addEventListener('click', loadJobs);
  $('#bm-link').addEventListener('click', (e) => { e.preventDefault(); toast('Drag this button to your bookmarks bar.'); });
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);
  window.addEventListener('tjbkit:ready', renderSetup);
  window.addEventListener('storage', (e) => {
    if (e.key === 'tjb.tracker') { state.tracker = load('tracker', {}); renderAll(); }
    if (e.key === 'tjb.notes') { state.notes = load('notes', {}); renderAll(); }
  });
  announceSync();
  route();
  loadJobs();
}

init();
