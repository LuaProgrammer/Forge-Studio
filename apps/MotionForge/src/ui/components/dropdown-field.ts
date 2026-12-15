// MotionForge's way of asking for a dropdown: option pairs, the current value and what to do with a new one.
// It is the shared Dropdown component (components/dropdown.ts, VectorForge's): a box you can type into, with the list
// behind the ▾. `editable: false` makes a plain picker, as VectorForge does for a few lists. The returned box has `value`,
// `options` and `select()`.
import { Dropdown, type DropOption } from '@forge/controls/dropdown';

/** `[value, label]`, or `['-']` for a separator. A value of `__mixed` only labels the box (several values). */
export type Option = readonly unknown[];
export type DropdownField = HTMLDivElement & { value: string; disabled: boolean; readonly options: { value: string; text: string }[]; select: (v: unknown) => void };

export function dd(opts: Option[], cur: unknown, onChange: (v: string) => void, o: { title?: string; style?: string; editable?: boolean } = {}): DropdownField {
  // A first option with no value whose label ends in … ("Apply easing…") is a prompt, not a choice: the wheel and
  // ↑ ↓ step past it, so they never land back on it.
  const list: DropOption[] = opts.map((op, i) => op[0] === '-'
    ? { value: '', label: '', sep: true }
    : { value: String(op[0]), label: String(op[1] ?? op[0]), disabled: op[0] === '__mixed' || (i === 0 && op[0] === '' && /…$/.test(String(op[1] ?? ''))) });
  const box = new Dropdown({ options: list, value: String(cur ?? ''), title: o.title, onChange, editable: o.editable !== false, repick: false });
  const el = box.el as DropdownField;
  if (o.style) el.style.cssText = o.style;
  Object.defineProperty(el, 'value', { configurable: true, get: () => box.value, set: (v) => { box.value = String(v); } });
  Object.defineProperty(el, 'options', { configurable: true, get: () => list.filter((x) => !x.sep).map((x) => ({ value: x.value, text: x.label })) });
  Object.defineProperty(el, 'disabled', { configurable: true, get: () => box.select.disabled, set: (v) => { box.select.disabled = !!v; box.sync(); } });
  el.select = (v) => { box.value = String(v); onChange(String(v)); };
  return el;
}
