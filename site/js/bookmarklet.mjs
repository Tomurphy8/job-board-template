// Bookmarklet fallback: fills text fields only. Profile and the last letter are baked in at build time.
function fill(P, K) {
  const seen = new Set();
  const all = [];
  const walk = (root) => {
    root.querySelectorAll('input,textarea').forEach((el) => all.push(el));
    root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot && !seen.has(el)) { seen.add(el); walk(el.shadowRoot); } });
  };
  walk(document);
  const labelOf = (el) => {
    let t = [el.name, el.id, el.getAttribute('autocomplete'), el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-automation-id')].join(' ');
    if (el.id) { const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`); if (l) t += ` ${l.textContent}`; }
    const wrap = el.closest('label'); if (wrap) t += ` ${wrap.textContent}`;
    return t.toLowerCase();
  };
  const full = `${P.firstName || ''} ${P.lastName || ''}`.trim();
  const rules = [
    [/first.?name|given.?name|fname/, P.firstName],
    [/last.?name|surname|family.?name|lname/, P.lastName],
    [/e-?mail/, P.email],
    [/phone|mobile|\btel\b/, P.phone],
    [/linkedin/, P.linkedin],
    [/current.?(company|employer)|\borg\b/, P.currentCompany],
    [/current.?(title|role|position)|headline/, P.currentTitle],
    [/\blocation\b|\bcity\b/, P.location],
    [/full.?name|^\s*name\b|\bname\b/, full],
  ];
  const setVal = (el, v) => {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  let n = 0;
  for (const el of all) {
    if (el.disabled || el.readOnly || el.value) continue;
    const type = (el.type || '').toLowerCase();
    if (!['text', 'email', 'tel', 'url', 'search', 'textarea', ''].includes(type) && el.tagName !== 'TEXTAREA') continue;
    const l = labelOf(el);
    if (el.tagName === 'TEXTAREA') {
      if (K && /cover|letter|additional|comments|message|motivation/.test(l)) { setVal(el, K); n++; }
      continue;
    }
    if (/company.?name|why|hear about|referr|salary|password/.test(l) && !/current/.test(l)) continue;
    const hit = rules.find(([re, v]) => v && re.test(l));
    if (hit) { setVal(el, hit[1]); n++; }
  }
  alert(`Filled ${n} fields. Attach your CV and check everything before you submit.`);
}

export function buildBookmarklet(profile = {}, letter = '') {
  const P = {};
  for (const k of ['firstName', 'lastName', 'email', 'phone', 'linkedin', 'location', 'currentCompany', 'currentTitle']) if (profile[k]) P[k] = profile[k];
  const code = `(${fill.toString()})(${JSON.stringify(P)},${JSON.stringify(letter || '')});void 0`;
  return `javascript:${encodeURIComponent(code)}`;
}
