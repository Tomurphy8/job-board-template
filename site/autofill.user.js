// ==UserScript==
// @name         Job board autofill
// @namespace    personal-job-board
// @version      1.2.0
// @description  Fills job application forms from your job board profile. You review and submit.
// @match        https://__SITE_HOST__/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @include      http://localhost:*/*
// @include      http://127.0.0.1:*/*
// @match        https://boards.greenhouse.io/*
// @match        https://job-boards.greenhouse.io/*
// @match        https://job-boards.eu.greenhouse.io/*
// @match        https://boards.eu.greenhouse.io/*
// @match        https://jobs.lever.co/*
// @match        https://jobs.eu.lever.co/*
// @match        https://jobs.ashbyhq.com/*
// @match        https://apply.workable.com/*
// @match        https://jobs.smartrecruiters.com/*
// @match        https://*.recruitee.com/*
// @match        https://*.jobs.personio.de/*
// @match        https://*.jobs.personio.com/*
// @match        https://*.myworkdayjobs.com/*
// @match        https://*.myworkdaysite.com/*
// @match        https://*.teamtailor.com/*
// @match        https://*.pinpointhq.com/*
// @match        https://*.bamboohr.com/*
// @match        https://jobs.gem.com/*
// @match        https://*.breezy.hr/*
// @match        https://ats.rippling.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @run-at       document-idle
// @downloadURL  https://__SITE_HOST__/autofill.user.js
// @updateURL    https://__SITE_HOST__/autofill.user.js
// ==/UserScript==

(function () {
  'use strict';

  const VERSION = '1.2.0';
  const KIT_MAX_AGE_MS = 6 * 60 * 60 * 1000;

  // GM4 and GM3 storage APIs, whichever the manager provides.
  const gmGet = async (k, d) => {
    try {
      if (typeof GM !== 'undefined' && GM.getValue) return await GM.getValue(k, d);
      return GM_getValue(k, d);
    } catch { return d; }
  };
  const gmSet = async (k, v) => {
    try {
      if (typeof GM !== 'undefined' && GM.setValue) return await GM.setValue(k, v);
      return GM_setValue(k, v);
    } catch { /* storage unavailable */ }
  };

  // The board's own host, stamped by scripts/build.mjs. Unstamped, it matches nothing, so nothing syncs.
  const SITE_HOST = '__SITE_HOST__';
  const LOCAL_BUILD = SITE_HOST === 'localhost';
  const ATS_HOST_RE = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|personio\.(de|com)|myworkdayjobs\.com|myworkdaysite\.com|teamtailor\.com|pinpointhq\.com|bamboohr\.com|gem\.com|breezy\.hr|rippling\.com)$/i;
  const isLocalHost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const onBoardSite = !ATS_HOST_RE.test(location.hostname)
    && !!document.querySelector('meta[name="tjbkit-site"]')
    && (LOCAL_BUILD ? isLocalHost : location.protocol === 'https:' && location.host === SITE_HOST);

  // ---------- On the job board site: copy profile, CV and last kit into script storage ----------
  // This is the only way data reaches the script. A page elsewhere cannot set the profile or the letter.
  if (onBoardSite) {
    const read = (k) => { try { return JSON.parse(localStorage.getItem(`tjb.${k}`)); } catch { return null; } };
    const sync = async () => {
      await gmSet('profile', read('profile') || {});
      await gmSet('cv', read('cv'));
      const kit = read('lastKit');
      if (kit && typeof kit.coverLetter === 'string' && typeof kit.host === 'string') {
        await gmSet('lastKit', { coverLetter: kit.coverLetter.slice(0, 5000), jobTitle: String(kit.jobTitle || ''), company: String(kit.company || ''), host: kit.host.toLowerCase(), at: String(kit.at || '') });
      }
    };
    sync();
    window.addEventListener('tjbkit:sync', sync);
    document.documentElement.dataset.tjbkitScript = VERSION;
    window.dispatchEvent(new CustomEvent('tjbkit:ready'));
    return;
  }
  if (isLocalHost) return;

  // ---------- On application forms ----------
  // A letter is used only on the host it was made for. Greenhouse and Lever serve one form on several hosts.
  const HOST_FAMILY = [/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/, /^jobs(\.eu)?\.lever\.co$/];
  const kitHostOk = (kitHost, here) => {
    const a = String(kitHost || '').toLowerCase();
    const b = String(here || '').toLowerCase();
    return !!a && (a === b || HOST_FAMILY.some((re) => re.test(a) && re.test(b)));
  };

  function allFields(root = document, out = []) {
    root.querySelectorAll('input, textarea, select').forEach((el) => out.push(el));
    root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) allFields(el.shadowRoot, out); });
    return out;
  }

  // Own descriptors first (name, id, label). Surrounding text is a fallback for generic ids like "question_123".
  function describe(el) {
    const own = describeOwn(el);
    const generic = !/[a-z]{3,}/.test(own.replace(/question|field|input|answer|\d+|_/g, ''));
    if (!generic) return own;
    const wrap = el.closest('label, [data-automation-id*="formField" i], .application-question, .field, fieldset');
    return `${own} ${wrap ? wrap.textContent.slice(0, 160) : ''}`.toLowerCase().replace(/\s+/g, ' ');
  }

  function describeOwn(el) {
    const bits = [el.name, el.id, el.getAttribute('autocomplete'), el.placeholder, el.getAttribute('aria-label'),
      el.getAttribute('data-automation-id'), el.getAttribute('data-qa'), el.getAttribute('data-ui')];
    const root = el.getRootNode();
    if (el.id && root.querySelector) {
      try {
        const l = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (l) bits.push(l.textContent);
      } catch { /* odd id */ }
    }
    const lb = el.getAttribute('aria-labelledby');
    if (lb && root.getElementById) lb.split(/\s+/).forEach((id) => bits.push(root.getElementById(id)?.textContent));
    const wrapLabel = el.closest('label');
    if (wrapLabel) bits.push(wrapLabel.textContent.slice(0, 160));
    return bits.filter(Boolean).join(' ').toLowerCase().replace(/\s+/g, ' ');
  }

  const visible = (el) => {
    if (el.type === 'hidden') return false;
    if (el.type === 'file') return true; // file inputs often hide behind a styled button
    if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]')) return false; // helper inputs behind custom widgets
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus({ preventScroll: true });
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
  }

  function dataUrlToFile(cv) {
    const [head, b64] = String(cv.dataUrl).split(',');
    const mime = (head.match(/data:([^;]+)/) || [])[1] || cv.type || 'application/pdf';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], cv.name || 'CV.pdf', { type: mime });
  }

  function attachFile(input, file) {
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return true;
    } catch { return false; }
  }

  // Ordered: the first matching rule claims the field.
  const RULES = [
    { key: 'firstName', re: /first.?name|given.?name|\bfname\b|legalnamesection_firstname/ },
    { key: 'lastName', re: /last.?name|surname|family.?name|\blname\b|legalnamesection_lastname/ },
    { key: 'email', re: /e-?mail/, types: ['email', 'text'] },
    { key: 'phone', re: /phone|mobile|\btel\b|telephone/, types: ['tel', 'text', 'number'] },
    { key: 'linkedin', re: /linked.?in/ },
    { key: 'currentCompany', re: /current.?(company|employer)|^org\b|most recent (company|employer)/ },
    { key: 'currentTitle', re: /current.?(job.?)?(title|role|position)|headline/ },
    { key: 'location', re: /\blocation\b|\bcity\b|addresssection_city|where are you based/ },
    { key: 'fullName', re: /full.?name|_systemfield_name|candidate\[name\]|^name\b|\byour name\b/ },
  ];
  const SKIP = /password|referr|hear about|salary|why |pronoun|website|github|twitter|portfolio|recaptcha|search|eeo|signature|disability|veteran|gender|ethnic|race|demographic/;

  async function fillForm() {
    const profile = (await gmGet('profile', {})) || {};
    const cv = await gmGet('cv', null);
    const kit = await gmGet('lastKit', null);
    const kitFresh = kit && Date.now() - Date.parse(kit.at || 0) < KIT_MAX_AGE_MS && kitHostOk(kit.host, location.hostname);
    const letter = kitFresh ? kit.coverLetter : '';
    const values = { ...profile, fullName: [profile.firstName, profile.lastName].filter(Boolean).join(' ') };

    const report = { filled: 0, cv: false, letter: false };
    const fields = allFields().filter(visible);
    const fileInputs = fields.filter((f) => f.type === 'file');
    let cvFile = null;
    let letterFile = null;

    for (const el of fields) {
      if (el.disabled || el.readOnly) continue;
      const d = describe(el);
      const type = (el.type || '').toLowerCase();

      if (type === 'file') {
        if (/cover/.test(d)) {
          if (letter && !el.files?.length) {
            letterFile ||= new File([letter], 'Cover letter.txt', { type: 'text/plain' });
            if (attachFile(el, letterFile)) report.letter = true;
          }
        } else if (/resume|résumé|\bcv\b|curriculum|file-upload-input-ref|_systemfield_resume/.test(d) || fileInputs.length === 1) {
          if (cv?.dataUrl && !el.files?.length && !report.cv) {
            cvFile ||= dataUrlToFile(cv);
            if (attachFile(el, cvFile)) report.cv = true;
          }
        }
        continue;
      }
      if (el instanceof HTMLSelectElement || ['checkbox', 'radio', 'submit', 'button', 'hidden', 'date', 'password'].includes(type)) continue;
      // Custom dropdowns (react-select and similar) need a real choice from their list.
      if (el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete')) continue;
      if (el.value) continue;

      if (el instanceof HTMLTextAreaElement) {
        if (letter && /cover|letter|additional info|comments|message|motivation|anything else/.test(d)) {
          setValue(el, letter);
          report.letter = true;
          report.filled++;
        }
        continue;
      }
      if (SKIP.test(d) && !/linked.?in|current/.test(d)) continue;
      const rule = RULES.find((r) => r.re.test(d) && (!r.types || r.types.includes(type || 'text')));
      if (!rule) continue;
      if (rule.key === 'fullName' && /company|first|last/.test(d)) continue;
      const v = values[rule.key];
      if (!v) continue;
      setValue(el, v);
      report.filled++;
    }

    // Outline required fields that are still empty. Never submits.
    let missing = 0;
    for (const el of allFields().filter(visible)) {
      const req = el.required || el.getAttribute('aria-required') === 'true';
      if (!req || el.disabled || el.type === 'checkbox' || el.type === 'radio') continue;
      const empty = el.type === 'file' ? !el.files?.length : !String(el.value || '').trim();
      const target = el.type === 'file' ? (el.parentElement || el) : el;
      if (empty) {
        missing++;
        target.style.outline = '3px solid #8a2b2b';
        target.style.outlineOffset = '2px';
        target.dataset.tjbkitFlag = '1';
      } else if (target.dataset.tjbkitFlag) {
        target.style.outline = '';
        delete target.dataset.tjbkitFlag;
      }
    }

    const parts = [`Filled ${report.filled} field${report.filled === 1 ? '' : 's'}`];
    parts.push(report.cv ? 'CV attached' : cv ? 'CV field not found' : 'No CV saved');
    if (letter && report.letter) parts.push('letter added');
    if (letter && !report.letter) {
      try { await navigator.clipboard.writeText(letter); parts.push('no letter field, letter is on your clipboard'); } catch { parts.push('no letter field found'); }
    }
    if (missing) parts.push(`${missing} required field${missing === 1 ? '' : 's'} still empty`);
    return `${parts.join(' · ')}. Check it, then submit.`;
  }

  // ---------- Floating button ----------
  function mountButton() {
    if (document.getElementById('tjbkit-host') || !document.body) return;
    // In embedded iframes, only show the button where a form exists.
    if (window.top !== window.self && !allFields().some((f) => f.type === 'file' || f.type === 'email')) return;
    const host = document.createElement('div');
    host.id = 'tjbkit-host';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483646;';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = [
      '.wrap{display:flex;flex-direction:column;align-items:flex-end;gap:8px;font:600 14px/1.35 system-ui,-apple-system,Segoe UI,sans-serif}',
      'button{appearance:none;border:0;border-radius:6px;background:#16181d;color:#f0b49a;padding:11px 16px;font:inherit;font-weight:800;letter-spacing:.02em;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25)}',
      'button:hover{background:#2a2e36}',
      'button:focus-visible{outline:2px solid #f0b49a;outline-offset:2px}',
      '.msg{max-width:300px;background:#f6f1e8;color:#16181d;border:1.5px solid #16181d;border-radius:6px;padding:8px 10px;font-weight:500}',
      '.x{background:transparent;color:#16181d;box-shadow:none;padding:2px 6px;font-weight:500;text-decoration:underline}',
      '[hidden]{display:none!important}',
    ].join('\n');
    const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; if (tag === 'button') n.type = 'button'; return n; };
    const wrap = el('div', 'wrap');
    const msg = el('div', 'msg');
    msg.hidden = true;
    const go = el('button', 'go', 'Fill application');
    const hide = el('button', 'x', 'Hide');
    hide.hidden = true;
    wrap.append(msg, go, hide);
    shadow.append(style, wrap);
    go.addEventListener('click', async () => {
      go.disabled = true;
      go.textContent = 'Filling…';
      try {
        msg.textContent = await fillForm();
      } catch (e) {
        msg.textContent = `Could not fill this form: ${e.message}`;
      }
      msg.hidden = false;
      hide.hidden = false;
      go.disabled = false;
      go.textContent = 'Fill again';
    });
    hide.addEventListener('click', () => host.remove());
    document.body.appendChild(host);
  }

  mountButton();
  // Single-page ATS apps render the form late.
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    mountButton();
    if (tries > 20) clearInterval(timer);
  }, 1500);
})();
