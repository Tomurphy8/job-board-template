// Cover letters and ready answers. Pure functions: no DOM, no storage.
// The letter is a template the job seeker keeps in this browser (Profile tab). The board fills in the role,
// the employer and the name. It never adds a claim of its own: every fact in a letter comes from the template.

export const PLACEHOLDERS = ['{title}', '{company}', '{location}', '{name}', '{keywords}'];

export const DEFAULT_TEMPLATE = `Dear Hiring Team,

I am applying for the {title} role at {company}.

[Write two or three short sentences about your experience here. Use only true facts from your CV: your current or last job, how long you did it, and one result you are proud of.]

[Write one sentence on why this kind of work suits you.]

I would welcome the chance to talk about the role.

Kind regards,
{name}`;

export const wordCount = (text) => (String(text).match(/[A-Za-z0-9$£€%][\w$£€%',.:/&+()-]*/g) || []).length;

// "Office Manager (Part-time) - Leeds" -> "Office Manager"
export function roleLabel(title) {
  return String(title).replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+[-|]\s+.*$/, '').replace(/\s{2,}/g, ' ').trim() || String(title);
}

const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// Fills the placeholders. Unknown placeholders stay as typed, so the person sees them before sending.
export function fillLetter(template, job = {}, profile = {}) {
  const name = [profile.firstName, profile.lastName].filter(Boolean).join(' ').trim() || '[Your name]';
  const values = {
    '{title}': roleLabel(job.title || 'the'),
    '{company}': job.company || 'your organisation',
    '{location}': job.location || '',
    '{name}': name,
    '{keywords}': list((job.keywords || []).slice(0, 3)),
  };
  let out = String(template || DEFAULT_TEMPLATE);
  for (const [k, v] of Object.entries(values)) out = out.split(k).join(v);
  return out.replace(/[\u2014\u2013]/g, '-');
}

// True while the letter still holds the template's [square bracket] notes.
export const hasNotes = (text) => /\[[^\]]{8,}\]/.test(String(text));

export function compNote(job = {}) {
  return job.salary
    ? `Pay in the advert: ${job.salary}.`
    : 'No pay in the advert. Ask for the pay range before you name a figure.';
}

export function buildAnswers(job, profile = {}) {
  const pick = (k) => String(profile[k] || '').trim();
  return [
    { id: 'rtw', label: 'Right to work', text: pick('rightToWork'), missing: !pick('rightToWork') },
    { id: 'notice', label: 'Notice period', text: pick('noticePeriod'), missing: !pick('noticePeriod') },
    { id: 'salary', label: 'Salary expectation', text: pick('salary'), missing: !pick('salary') },
    { id: 'pay', label: 'Pay in the advert', text: compNote(job), hint: true },
  ];
}
