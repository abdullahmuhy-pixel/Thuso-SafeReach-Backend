// Documents for a service: upload what you have, see it arranged on the
// service's checklist, and see what is still missing or needs fixing.
// Used on a service page (for yourself, or for an agency client).
import { get, patch, post, del, sendFile, getBlob } from '../core/api.js';
import { h, icon, toast, sheet, confirmSheet, fill } from '../core/ui.js';

const STATUS = {
  missing: ['danger', 'Missing'], optional: ['', 'Only if it applies'], provided: ['brand', 'Uploaded'],
  accepted: ['ok', 'Checked by agent'], problem: ['warn', 'Needs attention'], not_applicable: ['', 'Not needed'],
};
const badge = s => { const [c, l] = STATUS[s] || ['', s]; return h('span.badge' + (c ? '.' + c : ''), l); };
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif';
const MAX = 10 * 1024 * 1024;

// Big phone photos are shrunk before upload (to 2400 px, JPEG) so they send
// quickly on mobile data and stay well under the 10 MB limit. PDFs and
// formats the browser cannot draw (HEIC on most phones) are sent as they are.
async function prepare(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 2.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

function filePicker(multiple, onFiles) {
  const input = h('input', { type: 'file', accept: ACCEPT, multiple, style: 'display:none' });
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; if (files.length) onFiles(files); });
  return input;
}

async function preview(f) {
  try {
    const blob = await getBlob(`/appointments/documents/${f._id}/file`);
    const url = URL.createObjectURL(blob);
    sheet(f.fileName, () => h('div',
      /^image\/(jpeg|png|webp)$/.test(f.mimeType) ? h('img', { src: url, alt: f.label || f.fileName, style: 'max-width:100%;border-radius:8px;display:block;margin-bottom:12px' }) : h('p.muted', 'This file cannot be shown here.'),
      h('a.btn.secondary.block', { href: url, download: f.fileName }, 'Download')), { onClose: () => URL.revokeObjectURL(url) });
  } catch (e) { toast(e.message); }
}

// Folder for one service. clientId is set when an agency works for a client.
export function documentsCard(service, { clientId = null, title = 'Your documents' } = {}) {
  const card = h('div.card.docs');
  const q = 'serviceId=' + encodeURIComponent(service.id) + (clientId ? '&clientId=' + clientId : '');
  let checklist = null;
  let busy = 0;

  async function load() {
    try { checklist = (await get('/appointments/documents?' + q)).checklist; draw(); }
    catch (e) { fill(card, h('h2', title), h('div.notice.danger', e.message)); }
  }

  async function upload(files, key) {
    busy += files.length; draw();
    const filed = [];
    for (const original of files) {
      try {
        const file = await prepare(original);
        if (file.size > MAX) throw new Error(`${original.name} is too big (10 MB at most). Try a scan or a smaller photo.`);
        const params = new URLSearchParams({ serviceId: service.id, name: file.name });
        if (key) params.set('key', key);
        if (clientId) params.set('clientId', clientId);
        const r = await sendFile('/appointments/documents?' + params, file);
        checklist = r.checklist;
        filed.push(r.document.label ? `${original.name}: filed under "${r.document.label}"` : `${original.name}: added to Other documents`);
      } catch (e) { toast(e.message, 5000); }
      busy -= 1; draw();
    }
    if (!key && filed.length) toast(filed.join('\n'), 5000);
  }

  const act = fn => async (...a) => { try { checklist = (await fn(...a)).checklist; draw(); } catch (e) { toast(e.message); } };
  const refile = act((id, key) => patch(`/appointments/documents/${id}`, { key }));
  const setExpiry = act((id, expiresOn) => patch(`/appointments/documents/${id}`, { expiresOn }));
  const remove = async f => { if (await confirmSheet('Delete document', `Delete ${f.fileName}?`, 'Delete', { danger: true })) await act(() => del(`/appointments/documents/${f._id}`))(); };
  const notNeeded = act((key, value) => post('/appointments/documents/not-applicable', { serviceId: service.id, clientId, key, value }));

  function fileRow(f, item) {
    const keys = checklist.items.map(i => [i.key, `${i.number}. ${i.label}`]);
    return h('li.doc-file',
      h('div.row.between', { style: 'gap:8px;flex-wrap:nowrap;align-items:flex-start' },
        h('button.linkish', { type: 'button', onclick: () => preview(f), title: 'View' }, icon('file', 'sm'), h('span', f.fileName)),
        h('span.small.muted', { style: 'white-space:nowrap' }, kb(f.size))),
      f.issues.map(x => h('div.small.issue.' + x.level, x.text)),
      item && item.expiry || f.expiresOn ? h('label.small.doc-expiry', 'Expiry date ', h('input', { type: 'date', value: f.expiresOn || '', onchange: e => setExpiry(f._id, e.target.value || null) })) : null,
      h('div.doc-actions',
        h('select', { 'aria-label': (item ? 'Move ' : 'File ') + f.fileName, onchange: e => refile(f._id, e.target.value) },
          !item ? h('option', { value: '', selected: true, disabled: true }, 'File under...') : null,
          keys.map(([k, l]) => h('option', { value: k, selected: item && item.key === k }, l)), h('option', { value: 'other' }, 'Other documents')),
        h('button.btn.sm.ghost', { type: 'button', onclick: () => remove(f), 'aria-label': 'Delete ' + f.fileName, title: 'Delete' }, icon('trash', 'sm'))));
  }

  function draw() {
    if (!checklist) return;
    const s = checklist.summary;
    const pct = s.required ? Math.round((s.provided / s.required) * 100) : 0;
    const addMany = filePicker(true, files => upload(files, null));
    fill(card, 
      h('div.row.between', { style: 'gap:8px;align-items:flex-start' },
        h('div', h('h2', { style: 'margin:0' }, title), h('p.small.muted', { style: 'margin:4px 0 0' }, `${s.provided} of ${s.required} ready`)),
        h('button.btn.sm', { type: 'button', onclick: () => addMany.click(), disabled: busy > 0 }, icon('upload', 'sm'), busy ? `Uploading ${busy}` : 'Add files'), addMany),
      h('div.progress', { role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('span', { style: `width:${pct}%` })),
      s.ready ? h('div.notice.ok', 'Everything on the list is here. Your agent will check the documents before the appointment.')
        : h('div', s.missing.length ? h('div.notice.warn', h('b', 'Still needed: '), s.missing.join('; ')) : null,
          s.problems.length ? h('div.notice.danger', h('b', 'Needs attention: '), s.problems.join('; ')) : null),
      h('p.small.muted', 'Upload PDFs or clear photos (10 MB each). We file them in the right order for you; files are encrypted and only you and your agent can open them.'),
      h('ol.doc-list', checklist.items.map(item => {
        const pick = filePicker(true, files => upload(files, item.key));
        return h('li.doc-item.' + item.status,
          h('div.row.between', { style: 'gap:8px;flex-wrap:nowrap;align-items:flex-start' },
            h('div', h('span.doc-num', String(item.number)), h('b', item.label)), badge(item.status)),
          item.files.length ? h('ul.doc-files', item.files.map(f => fileRow(f, item))) : null,
          h('div.row', { style: 'gap:6px;margin-top:8px;flex-wrap:wrap' },
            item.status !== 'not_applicable' ? h('button.btn.sm.secondary', { type: 'button', onclick: () => pick.click(), disabled: busy > 0 }, icon('upload', 'sm'), item.files.length ? 'Add another' : 'Upload') : null,
            !item.files.length ? h('button.btn.sm.ghost', { type: 'button', onclick: () => notNeeded(item.key, item.status !== 'not_applicable') }, item.status === 'not_applicable' ? 'I need this after all' : 'Does not apply to me') : null,
            pick));
      })),
      checklist.other.length ? h('div', h('h3', 'Other documents'), h('p.small.muted', 'Choose which line each of these belongs to, or keep it here if it is extra.'), h('ul.doc-files', checklist.other.map(f => fileRow(f, null)))) : null);
  }

  card.append(h('h2', title), h('div.skeleton'));
  load();
  return card;
}
