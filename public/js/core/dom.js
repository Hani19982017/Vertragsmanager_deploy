/* DOM helpers, safe HTML templating and event delegation (no inline handlers → strict CSP). */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
/** Marks trusted, already-escaped markup. */
export const raw = (s) => new Raw(s == null ? '' : String(s));
const v2s = (v) => (v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(v2s).join('') : esc(v));
/** Tagged template: every interpolation is escaped unless it is raw() or another html``. */
export function html(strings, ...vals) {
  let out = '';
  for (let i = 0; i < strings.length; i++) { out += strings[i]; if (i < vals.length) out += v2s(vals[i]); }
  return new Raw(out);
}
export const join = (arr, fn) => raw((arr || []).map((x, i) => v2s(fn ? fn(x, i) : x)).join(''));
export function mount(el, content) { if (el) el.innerHTML = String(content == null ? '' : content); return el; }

// ---------- event delegation ----------
const H = new Map();
/** Registers an action handler: elements carry data-act="name" (click), data-change, data-input, data-submit, data-key. */
export function on(name, fn) { H.set(name, fn); }
export function act(name, el, ev) { const fn = H.get(name); if (fn) return fn(el, ev); }

function find(e, attr) { return e.target && e.target.closest ? e.target.closest('[' + attr + ']') : null; }
document.addEventListener('click', (e) => {
  const el = find(e, 'data-act');
  if (!el || el.disabled) return;
  const fn = H.get(el.getAttribute('data-act'));
  if (!fn) return;
  if (el.tagName === 'A' || el.tagName === 'BUTTON' || el.dataset.prevent !== undefined) e.preventDefault();
  if (el.dataset.stop !== undefined) e.stopPropagation();
  fn(el, e);
});
document.addEventListener('change', (e) => { const el = find(e, 'data-change'); if (el) act(el.getAttribute('data-change'), el, e); });
document.addEventListener('input', (e) => { const el = find(e, 'data-input'); if (el) act(el.getAttribute('data-input'), el, e); });
document.addEventListener('submit', (e) => {
  const el = find(e, 'data-submit');
  if (!el) return;
  e.preventDefault();
  act(el.getAttribute('data-submit'), el, e);
});
document.addEventListener('keydown', (e) => {
  const el = find(e, 'data-key');
  if (el) act(el.getAttribute('data-key'), el, e);
});

/** Reads a form (or any container) into an object: name → value, checkboxes → boolean. */
export function formData(root) {
  const o = {};
  $$('input[name],select[name],textarea[name]', root).forEach((el) => {
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  });
  return o;
}

export function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
