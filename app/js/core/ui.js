// UI helpers: element builder, icons, sheets, toasts, formatting.

// h('div.card', {onclick}, child, ...) — tag with optional .classes and #id
export function h(sel, attrs, ...children) {
  const [, tag = 'div', id, cls] = sel.match(/^([a-z0-9]+)?(?:#([\w-]+))?((?:\.[\w-]+)*)$/i) || [];
  const el = document.createElement(tag);
  if (id) el.id = id;
  if (cls) el.className = cls.slice(1).replace(/\./g, ' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' && 'value' in el) el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
// Replace an element's contents, skipping null/false and flattening lists
// (the browser's replaceChildren would print them as "null" or "[object ...]").
export function fill(el, ...children) { el.replaceChildren(); append(el, children); return el; }

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', ('icon ' + cls).trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

export function toast(message, ms = 3200) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = h('div.toast', { role: 'status' }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

// Bottom sheet on phones, centred dialog on tablets and computers.
export function sheet(title, content, { wide = false, onClose } = {}) {
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus();
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const box = h('div.sheet' + (wide ? '.wide' : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div.sheet-head', h('h2', title), h('button.icon-btn', { 'aria-label': 'Close', onclick: close }, icon('x'))),
    typeof content === 'function' ? content(close) : content);
  const wrap = h('div.sheet-wrap', { onclick: e => { if (e.target === wrap) close(); } }, box);
  document.body.append(wrap);
  document.addEventListener('keydown', onKey);
  const first = box.querySelector('input, select, textarea, button:not(.icon-btn)');
  (first || box.querySelector('button')).focus();
  return close;
}

export function confirmSheet(title, text, okLabel = 'Confirm', { danger = false } = {}) {
  return new Promise(resolve => {
    let answer = false;
    sheet(title, close => h('div',
      h('p', text),
      h('div.row.end',
        h('button.btn.secondary', { onclick: close }, 'Cancel'),
        h('button.btn' + (danger ? '.danger' : ''), { onclick: () => { answer = true; close(); } }, okLabel))),
    { onClose: () => resolve(answer) });
  });
}

export const empty = (iconName, text, action) => h('div.empty', icon(iconName), h('p', text), action || null);
export const skeleton = (n = 3) => Array.from({ length: n }, () => h('div.skeleton', { style: 'margin-bottom:12px' }));
export function errorBox(e) { return h('div.notice.danger', e && e.message ? e.message : String(e)); }

// ── Formatting ─────────────────────────────────────────────────────────────
export function money(amount, currency = 'ZAR') {
  const n = Math.round(Number(amount)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${currency === 'ZAR' ? 'R' : currency + ' '}${n}`;
}
export function duration(mins) {
  if (!Number.isFinite(mins) || mins <= 0) return '';
  const hrs = Math.floor(mins / 60), m = mins % 60;
  return hrs ? `${hrs}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}
export const timeOf = iso => (iso && iso.length >= 16 ? iso.slice(11, 16) : '');
export function dateLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
export function relTime(iso) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
export const isoToday = () => new Date().toISOString().slice(0, 10);
export function addDaysIso(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// Small price-history line for watches.
export function sparkline(points) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'spark');
  svg.setAttribute('viewBox', '0 0 100 30');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('role', 'img');
  if (points.length < 2) return svg;
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * 100},${28 - ((p - min) / span) * 26}`).join(' ');
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('vector-effect', 'non-scaling-stroke');
  svg.append(path);
  svg.setAttribute('aria-label', `Price from ${points[0]} to ${points[points.length - 1]}, lowest ${min}`);
  return svg;
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value.trim();
  }
  return out;
}
