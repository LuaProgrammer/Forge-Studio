// The one number field of MotionForge: VectorForge's number box behavior (components/numbox.ts) on a plain input.
//  • drag across it to scrub (Shift fine, Ctrl coarse; the pointer glides past the screen edge)
//  • a click types; math works (`120/3+4`); ↑/↓ and the wheel (while focused) step
import { enhanceNumberInput } from './numbox';
import { evalMath } from '../mathfield';
import { clamp, fmtNum, h } from '../../core/util';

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
  /** While dragging, wheeling or typing. */
  live?: (v: number) => void;
  onInput?: (v: number) => void;
  /** When a change is done (one undo step). */
  onChange?: (v: number) => void;
}
export type NumInput = HTMLInputElement;

/** True while a value is being dragged or wheeled (panels hold off rebuilding), and when that last happened. */
export let numScrubbing = false, numScrubT = 0;

const WHEEL_SETTLE = 350;

export function numInput(o: NumInputOptions): NumInput {
  const i = h('input', { class: 'inp num', type: 'text', value: o.value ?? '', style: o.width ? `width:${o.width}px` : '' }) as HTMLInputElement;
  const dec = o.dec ?? 2, step = o.step || 1;
  if (o.min != null) i.min = String(o.min);
  if (o.max != null) i.max = String(o.max);
  const fix = (v: number) => { if (!Number.isFinite(v)) v = 0; if (o.min != null) v = Math.max(o.min, v); if (o.max != null) v = Math.min(o.max, v); if (o.int) v = Math.round(v); return v; };
  const read = () => { const v = evalMath(i.value); return v ?? (parseFloat(i.dataset.v ?? '') || 0); };
  const live = (v: number) => { i.value = fmtNum(v, dec); i.dataset.v = String(v); (o.live ?? o.onInput)?.(v); };
  const final = (v: number) => { i.value = fmtNum(v, dec); i.dataset.v = String(v); o.onChange?.(v); };

  let wheeling = false, wheelTimer = 0, scrubbed = false;
  const settle = () => { numScrubbing = false; numScrubT = performance.now(); };
  enhanceNumberInput(i, {
    step: () => step,
    min: () => o.min ?? undefined,
    max: () => o.max ?? undefined,
    integer: () => !!o.int,
    current: () => parseFloat(i.dataset.v ?? '') || evalMath(i.value) || 0,
    dragRate: step * (o.int ? 0.25 : 0.5),
    scrub: (raw, done) => {
      const v = fix(o.int ? raw : Math.round(raw * 1000) / 1000);
      if (wheeling) {
        // A run of wheel notches is one change (one undo step).
        numScrubbing = true; live(v); clearTimeout(wheelTimer);
        wheelTimer = window.setTimeout(() => { settle(); final(v); }, WHEEL_SETTLE);
        return;
      }
      if (done) { settle(); scrubbed = false; final(v); } else { numScrubbing = true; scrubbed = true; live(v); }
    },
  });
  // Whether the next step comes from the wheel (seen before the shared box handles it).
  i.addEventListener('wheel', () => { wheeling = document.activeElement === i; }, { capture: true, passive: true });
  i.addEventListener('keydown', () => { wheeling = false; }, { capture: true });
  i.addEventListener('pointerdown', () => { wheeling = false; i.dataset.v = String(read()); }, { capture: true });
  i.addEventListener('focus', () => { i.dataset.v = String(read()); });
  i.addEventListener('change', () => { if (!scrubbed) { wheeling = false; final(fix(read())); } });
  if (o.onInput && !o.live) i.addEventListener('input', () => { const v = parseFloat(i.value); if (Number.isFinite(v)) o.onInput?.(v); });
  i.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') i.blur();
    if (e.key === 'Escape') { i.value = fmtNum(parseFloat(i.dataset.v ?? '') || 0, dec); i.blur(); }
  });
  i.value = o.value === '' || o.value == null ? '' : fmtNum(clamp(+o.value, -Infinity, Infinity), dec);
  i.dataset.v = String(+(o.value ?? 0) || 0);
  i.title = o.title || 'Type, drag left/right, or scroll while focused';
  return i;
}
