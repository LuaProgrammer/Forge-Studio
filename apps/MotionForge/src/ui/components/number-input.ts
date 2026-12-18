// The one number field of MotionForge's panels: VectorForge's NumberBox (components/numbox.ts), asked for with a value
// and callbacks. Label or icon, number and unit sit in one box; a reset arrow shows while the value differs from its
// default; math and references (`Star.rotation + 15`) work; Ctrl+V of copied layers writes a reference.
// The returned box has `value` (text, '' = mixed), `placeholder`, `disabled`, `focus()` and `active`.
import { NumberBox, type NumberBoxOptions } from '@forge/controls/numbox';
import { evalMath } from '@forge/controls/mathfield';
import { fmtNum } from '@forge/motion/core/util';

export interface NumInputOptions {
  value?: number | string;
  min?: number | null;
  max?: number | null;
  step?: number;
  int?: boolean;
  /** Decimals shown (default 2). */
  dec?: number;
  width?: number;
  title?: string;
  /** Inside the box, before the number; dragging it changes the value. */
  label?: string;
  icon?: NumberBoxOptions['icon'];
  /** Inside the box, after the number (`%`, `°`, ` px`). */
  unit?: string;
  /** The value the reset arrow goes back to. */
  reset?: number;
  presets?: NumberBoxOptions['presets'];
  /** The layer property it shows (`rotation`, `scaleX`), for Ctrl+V of copied layers. */
  prop?: string | null;
  refUnit?: (raw: number) => number;
  /** While dragging, wheeling or typing. */
  live?: (v: number) => void;
  onInput?: (v: number) => void;
  /** When a change is done (one undo step). */
  onChange?: (v: number) => void;
}
export type NumInput = HTMLDivElement & { value: string; placeholder: string; disabled: boolean; readonly active: boolean; readonly input: HTMLInputElement };

/** True while a value is being dragged or wheeled (panels hold off rebuilding), and when that last happened. */
export let numScrubbing = false, numScrubT = 0;
const WHEEL_SETTLE = 350;

export function numInput(o: NumInputOptions): NumInput {
  const parse = (x: unknown) => (x === '' || x == null ? null : typeof x === 'number' ? x : evalMath(String(x)) ?? (parseFloat(String(x)) || 0));
  const dec = o.dec ?? (o.int ? 0 : 2), step = o.step || 1, live = o.live ?? o.onInput;
  let v: number | null = parse(o.value), dirty = false, wheeling = false, timer = 0, typing = false, before: number | null = null;
  const settle = () => { numScrubbing = false; numScrubT = performance.now(); };
  const done = () => { settle(); dirty = false; o.onChange?.(v!); };
  const box = new NumberBox({
    label: o.label, icon: o.icon, title: o.title, width: o.width, step, decimals: dec, integer: !!o.int, suffix: o.unit, presets: o.presets,
    min: o.min ?? undefined, max: o.max ?? undefined, dragRate: step * (o.int ? 0.25 : 0.5), prop: o.prop, refUnit: o.refUnit, reset: o.reset,
    live: !!live, blank: () => v === null,
    get: () => v ?? 0,
    set: (x, final) => {
      const n = o.int ? Math.round(x) : Math.round(x * 1e4) / 1e4;
      if (wheeling && final) {
        // A run of wheel notches is one change (one undo step).
        v = n; dirty = true; numScrubbing = true; live?.(n); clearTimeout(timer);
        timer = window.setTimeout(done, WHEEL_SETTLE);
        return;
      }
      if (!final) { if (n === v && !dirty) return; v = n; dirty = true; if (!typing) numScrubbing = true; live?.(n); return; }
      if (n === v && !dirty) { settle(); return; }
      v = n; done();
    },
  });
  const el = box.el as unknown as NumInput, i = box.input;
  el.classList.add('numf');
  // Whether the next step comes from the wheel or the keyboard (seen before the shared box handles it).
  el.addEventListener('wheel', () => { wheeling = document.activeElement === i; }, { capture: true, passive: true });
  el.addEventListener('pointerdown', () => { wheeling = false; typing = false; }, { capture: true });
  i.addEventListener('input', () => { typing = true; wheeling = false; }, { capture: true });
  i.addEventListener('focus', () => { before = v; });
  i.addEventListener('keydown', (e) => {
    wheeling = false;
    // Esc takes back what was typed.
    if (e.key === 'Escape' && dirty && typing) { dirty = false; v = before; if (before !== null) live?.(before); }
  }, { capture: true });
  i.addEventListener('blur', () => { typing = false; });
  Object.defineProperties(el, {
    value: { configurable: true, get: () => (v === null ? '' : fmtNum(v, Math.max(dec, 4))), set: (x) => { if (dirty && numScrubbing) return; v = parse(x); box.sync(); } },
    placeholder: { configurable: true, get: () => i.placeholder, set: (x) => { i.placeholder = x; } },
    disabled: { configurable: true, get: () => i.disabled, set: (x) => { i.disabled = !!x; el.classList.toggle('disabled', !!x); } },
    active: { configurable: true, get: () => document.activeElement === i },
    input: { configurable: true, value: i },
    focus: { configurable: true, value: () => i.focus() },
  });
  return el;
}
