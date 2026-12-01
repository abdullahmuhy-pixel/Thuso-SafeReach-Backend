// modules/appointments/services/documents.js — the document checklist for a
// service: which uploaded file covers which required document, what is still
// missing, and simple checks (expired or soon-expiring documents, files that
// look too small to read). Pure functions, unit tested.
const MAX_FILE_BYTES = 10 * 1024 * 1024;     // per file
const MAX_FILES_PER_FOLDER = 30;              // per service (and client)
const MAX_BYTES_PER_OWNER = 100 * 1024 * 1024; // all of a user's files
const SOON_DAYS = 183;                        // about 6 months

// Accepted files, recognised by their first bytes (not the name the phone gave).
const TYPES = [
  { mime: 'application/pdf', ext: 'pdf', test: b => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/jpeg', ext: 'jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/webp', ext: 'webp', test: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { mime: 'image/heic', ext: 'heic', test: b => b.subarray(4, 8).toString('latin1') === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(b.subarray(8, 12).toString('latin1')) },
];

function sniffType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const t = TYPES.find(x => x.test(buf));
  return t ? { mime: t.mime, ext: t.ext } : null;
}

// A stable key per checklist line, from its wording.
const keyOf = label => String(label).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Lines that only apply to some people ("For renewal: ...", "... if asked").
const isConditional = label => /^(for |if )|\bif (asked|required|applicable|you have)\b|\bwhere (needed|it applies)\b/i.test(label);

// Documents that carry an expiry date worth checking.
// Not for lines about an old document (renewing an expired passport is normal).
const hasExpiry = label => /passport|\bid\b|identity|licen[cs]e|permit|current visa/i.test(label) && !/\bold\b/i.test(label);

function checklistFor(service) {
  const seen = new Set();
  const items = [];
  for (const label of service.documents || []) {
    let key = keyOf(label);
    while (seen.has(key)) key += '-2';
    seen.add(key);
    items.push({ key, label, conditional: isConditional(label), expiry: hasExpiry(label) });
  }
  return items;
}

// Suggest the checklist line a file belongs to from its name, so a traveller
// who drops in "scan_passport_old.pdf" sees it filed under the passport line.
const STOP = new Set(['the', 'a', 'an', 'of', 'or', 'and', 'for', 'your', 'you', 'if', 'to', 'by', 'from', 'in', 'on', 'with', 'any', 'copy', 'scan', 'img', 'image', 'doc', 'document', 'file', 'pdf', 'jpg', 'jpeg', 'png', 'photo', 'pic', 'new', 'old', 'final']);
const SYNONYMS = {
  id: ['identity', 'smart', 'idbook', 'idcard'], nin: ['nimc', 'national', 'identification'],
  receipt: ['payment', 'paid', 'proof', 'invoice'], payment: ['receipt', 'paid', 'proof'],
  birth: ['certificate', 'unabridged'], licence: ['license', 'driving', 'drivers'],
  passport: ['pp', 'travel'], appointment: ['booking', 'confirmation', 'slip'],
  form: ['application', 'dl1', 'ds160', 'ds-160'], photograph: ['photo', 'picture', 'selfie'],
  statement: ['bank'], fingerprints: ['fingerprint', 'prints'],
};
const words = s => String(s).toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w) && !/^\d+$/.test(w));

function suggestKey(fileName, checklist) {
  const fw = new Set(words(fileName));
  if (!fw.size) return null;
  let best = null;
  let bestScore = 0;
  for (const item of checklist) {
    let score = 0;
    for (const w of words(item.label)) {
      if (fw.has(w)) score += 2;
      else if ((SYNONYMS[w] || []).some(s => fw.has(s))) score += 1;
    }
    if (score > bestScore) { best = item.key; bestScore = score; }
  }
  return best;
}

const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Problems with one file. Errors block "ready"; warnings are advice.
function fileIssues(file, item, today) {
  const issues = [];
  if (file.status === 'needs_replacement') issues.push({ level: 'error', text: file.reviewNote ? `Your agent asked for a new copy: ${file.reviewNote}` : 'Your agent asked for a new copy' });
  if (file.expiresOn) {
    if (file.expiresOn < today) issues.push({ level: 'error', text: `Expired on ${file.expiresOn}. You need a valid one.` });
    else if (file.expiresOn < addDays(today, SOON_DAYS)) issues.push({ level: 'warning', text: `Expires on ${file.expiresOn}. Many offices and countries want at least 6 months left.` });
  } else if (item && item.expiry) {
    issues.push({ level: 'info', text: 'If this document has an expiry date, add it so we can check it is still valid.' });
  }
  if (/^image\//.test(file.mimeType) && file.size < 40 * 1024) issues.push({ level: 'warning', text: 'This image is very small and may be hard to read. A clearer photo or a scan is safer.' });
  return issues;
}

// The full checklist with files placed on it, in the service's order, plus
// anything that fits no line ("Other documents").
function buildChecklist(service, files, notApplicable, today) {
  const items = checklistFor(service);
  const na = new Set(notApplicable || []);
  const byKey = new Map(items.map(i => [i.key, []]));
  const other = [];
  for (const f of files) (byKey.has(f.checklistKey) ? byKey.get(f.checklistKey) : other).push(f);

  const out = items.map((item, i) => {
    const list = byKey.get(item.key).map(f => ({ ...f, issues: fileIssues(f, item, today) }));
    const usable = list.filter(f => !f.issues.some(x => x.level === 'error'));
    let status;
    if (na.has(item.key)) status = 'not_applicable';
    else if (usable.length) status = usable.every(f => f.status === 'accepted') ? 'accepted' : 'provided';
    else if (list.length) status = 'problem';
    else status = item.conditional ? 'optional' : 'missing';
    return { ...item, number: i + 1, status, files: list };
  });

  const missing = out.filter(i => i.status === 'missing');
  const problems = out.filter(i => i.status === 'problem');
  const counted = out.filter(i => i.status !== 'not_applicable' && i.status !== 'optional');
  const done = counted.filter(i => i.status === 'provided' || i.status === 'accepted');
  return {
    items: out,
    other: other.map(f => ({ ...f, issues: fileIssues(f, null, today) })),
    summary: {
      required: counted.length, provided: done.length, missing: missing.map(i => i.label), problems: problems.map(i => i.label),
      ready: missing.length === 0 && problems.length === 0 && counted.length > 0,
    },
  };
}

// Download names in checklist order: "02 Birth certificate.pdf".
function packName(number, label, ext) {
  const clean = String(label).replace(/\(.*?\)/g, '').replace(/[^A-Za-z0-9 \-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'Document';
  return `${String(number).padStart(2, '0')} ${clean}.${ext}`;
}

function cleanFileName(name) {
  const s = String(name || '').split(/[\\/]/).pop().replace(/[^\w.\- ]+/g, '_').trim().slice(0, 100);
  return s || 'document';
}

module.exports = {
  MAX_FILE_BYTES, MAX_FILES_PER_FOLDER, MAX_BYTES_PER_OWNER, SOON_DAYS,
  sniffType, keyOf, isConditional, hasExpiry, checklistFor, suggestKey, fileIssues, buildChecklist, packName, cleanFileName,
};
