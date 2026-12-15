// Shared input components. Every panel, popover and dialog builds its sliders, dropdowns and hex boxes from here, so
// one change to a field type changes it everywhere. Each builder returns its element plus live bindings
// (`{ el, get }`) that a host refreshes when the document changes (see Panel.refresh in widgets.ts).
import { h } from './dom';
import { NumberBox } from '@forge/controls/numbox';
import { Slider } from '@forge/controls/slider';
import { Dropdown } from '@forge/controls/dropdown';

/** A live value on screen: either an element whose value `get` rewrites, or a component with its own `sync`. */
export type FieldBinding = { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; get: () => string | number | boolean; sync?: () => void };
/** A binding for a component (NumberBox, Slider, Dropdown, ColorInput…): refreshing calls its `sync`. */
export const syncBinding = (c: { sync(): void }): FieldBinding => ({ el: HIDDEN, get: () => '', sync: () => c.sync() });
const HIDDEN = typeof document !== 'undefined' ? Object.assign(document.createElement('input'), { type: 'hidden' }) : (null as unknown as HTMLInputElement);
export interface Field { el: HTMLElement; bindings: FieldBinding[] }

/** A slider (name and number box on top, the line below): the Slider component. */
export function sliderField(label: string, get: () => number, set: (v: number, final: boolean) => void, min: number, max: number, step = 1, suffix = '', integer = false): Field & { slider: Slider } {
  const sl = new Slider({ label, get, set, min, max, step, suffix, decimals: integer ? 0 : step < 1 ? 2 : 1, integer: integer || undefined });
  return { el: sl.el, slider: sl, bindings: [syncBinding(sl)] };
}

/** A number box (math, references, scrub, Ctrl+V of copied objects): the NumberBox component. */
export function numberField(label: string, get: () => number, set: (v: number) => void, min: number, max: number, suffix = '', cls = '', integer = false): Field & { input: HTMLInputElement; box: NumberBox } {
  const nb = new NumberBox({ title: label, get, set: (v) => set(v), min, max, suffix, cls, integer: integer || undefined });
  return { el: nb.el, input: nb.input, box: nb, bindings: [syncBinding(nb)] };
}

/** A dropdown you can type into: the Dropdown component (`select` is its hidden source of truth). */
export function selectField<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, wide = true): Field & { select: HTMLSelectElement; dropdown: Dropdown } {
  const dd = new Dropdown({ options: options.map(([value, l]) => ({ value, label: l })), value: get(), title: label, onChange: (v) => set(v as T) });
  const el = h('div', { class: `field${wide ? ' wide' : ''}` }, label ? h('label', {}, label) : null, dd.el);
  return { el, select: dd.select, dropdown: dd, bindings: [{ el: dd.select, get, sync: () => { if (dd.select.value !== get()) dd.value = get(); } }] };
}

/** Refresh a set of bindings (skips the focused field so typing is never interrupted). */
export function refreshBindings(bindings: FieldBinding[]) {
  for (const b of bindings) {
    if (b.sync) { b.sync(); continue; }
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
