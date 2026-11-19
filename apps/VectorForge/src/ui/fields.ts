// Shared input components. Every panel, popover and dialog builds its sliders, dropdowns and hex boxes from here, so
// one change to a field type changes it everywhere. Each builder returns its element plus live bindings
// (`{ el, get }`) that a host refreshes when the document changes (see Panel.refresh in widgets.ts).
import { h } from './dom';
import { evalMath } from './mathfield';

export type FieldBinding = { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; get: () => string | number | boolean };
export interface Field { el: HTMLElement; bindings: FieldBinding[] }
const r2 = (v: number) => Math.round(v * 100) / 100;

/** A range with a number box beside it (the number box takes math). */
export function sliderField(label: string, get: () => number, set: (v: number, final: boolean) => void, min: number, max: number, step = 1, suffix = ''): Field {
  const range = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()) });
  const box = h('input', { type: 'number', min: String(min), step: String(step), value: String(r2(get())) });
  range.addEventListener('input', () => { set(+range.value, false); box.value = range.value; });
  range.addEventListener('change', () => set(+range.value, true));
  box.addEventListener('change', () => { const v = evalMath(box.value); if (v !== null) { const c = Math.min(max, Math.max(min, v)); set(c, true); range.value = String(c); box.value = String(r2(c)); } });
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') box.blur(); });
  const el = h('div', { class: 'slider-row' }, label ? h('label', {}, label) : null, range, h('div', { class: 'num-suffix' }, box, suffix ? h('span', {}, suffix) : null));
  return { el, bindings: [{ el: range, get: () => get() }, { el: box, get: () => r2(get()) }] };
}

/** A compact number box (math allowed) with a unit suffix: Enter or leaving the box applies, Esc cancels. */
export function numberField(label: string, get: () => number, set: (v: number) => void, min: number, max: number, suffix = '', cls = ''): Field & { input: HTMLInputElement } {
  const input = h('input', { type: 'text', class: `num-box ${cls}`.trim(), value: `${r2(get())}${suffix}`, title: label, spellcheck: 'false' });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); if (e.key === 'Escape') { input.value = `${r2(get())}${suffix}`; input.blur(); } });
  input.addEventListener('change', () => {
    const v = evalMath(input.value.replace(suffix, '').trim());
    if (v !== null) set(Math.min(max, Math.max(min, v)));
    input.value = `${r2(get())}${suffix}`;
  });
  return { el: input, input, bindings: [{ el: input, get: () => `${r2(get())}${suffix}` }] };
}

/** A themed dropdown (dropdown.ts draws the list). */
export function selectField<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, wide = true): Field & { select: HTMLSelectElement } {
  const sel = h('select', { title: label }, ...options.map(([v, t]) => h('option', { value: v }, t)));
  sel.value = get();
  sel.addEventListener('change', () => set(sel.value as T));
  sel.addEventListener('keydown', (e) => e.stopPropagation());
  const el = h('div', { class: `field${wide ? ' wide' : ''}` }, label ? h('label', {}, label) : null, sel);
  return { el, select: sel, bindings: [{ el: sel, get }] };
}

/** A hex color box: accepts 3 or 6 digits, with or without '#'. Calls `set` with '#rrggbb'. */
export function hexField(label: string, get: () => string, set: (hex: string) => void): Field & { input: HTMLInputElement } {
  const input = h('input', { type: 'text', class: 'hex', value: get().replace('#', ''), title: 'Hex color — 3 or 6 digits', spellcheck: 'false' });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('change', () => {
    let v = input.value.trim().replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{3}$/.test(v)) v = v.split('').map((c) => c + c).join('');
    if (/^[0-9a-f]{6}$/.test(v)) set(`#${v}`); else input.value = get().replace('#', '');
  });
  const el = h('div', { class: 'field hex-field' }, label ? h('label', {}, label) : null, h('span', { class: 'hex-hash' }, '#'), input);
  return { el, input, bindings: [{ el: input, get: () => get().replace('#', '') }] };
}

/** Refresh a set of bindings (skips the focused field so typing is never interrupted). */
export function refreshBindings(bindings: FieldBinding[]) {
  for (const b of bindings) {
    if (document.activeElement === b.el) continue;
    const v = b.get();
    if (b.el instanceof HTMLInputElement && b.el.type === 'checkbox') b.el.checked = !!v;
    else if (String(b.el.value) !== String(v)) b.el.value = String(v);
  }
}

/** A search box (Esc clears it). */
export function searchField(placeholder: string, onInput: (q: string) => void, cls = ''): HTMLInputElement {
  const input = h('input', { type: 'search', class: `search-field ${cls}`.trim(), placeholder, spellcheck: 'false' });
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && input.value) { input.value = ''; onInput(''); } });
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/**
 * Edit a piece of text in place (renaming): `host` is swapped for a text box until Enter / blur (keep) or Esc
 * (cancel). `done` gets the trimmed text, or null when cancelled or left empty.
 */
export function inlineTextEdit(host: HTMLElement, value: string, done: (text: string | null) => void) {
  const input = h('input', { type: 'text', class: 'rename', value, spellcheck: 'false' });
  host.replaceWith(input);
  input.focus(); input.select();
  let over = false;
  const finish = (ok: boolean) => { if (over) return; over = true; const t = input.value.trim(); done(ok && t ? t : null); };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  for (const ev of ['pointerdown', 'click', 'dblclick'] as const) input.addEventListener(ev, (e) => e.stopPropagation());
  return input;
}
