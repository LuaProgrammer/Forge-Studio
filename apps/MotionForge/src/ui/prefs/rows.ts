// The rows every Preferences pane is made of. Search matches them (see ROWS in dialog.ts).
import { h } from '@forge/motion/core/util';
import { Slider } from '@forge/controls/slider';

export const heading = (text: string) => h('h3', null, text);
export const hint = (text: string) => h('p', { class: 'hint' }, text);
/** A label with its control(s). */
export const row = (label: string, ...controls: unknown[]) => h('div', { class: 'pf-row' }, h('label', null, label), h('div', { class: 'pf-ctl' }, ...controls));

export function check(label: string, get: () => boolean, set: (v: boolean) => void, title = '') {
  const box = h('input', { type: 'checkbox', checked: get() }) as HTMLInputElement;
  box.onchange = () => set(box.checked);
  return h('label', { class: 'chkl', title }, box, label);
}

/** A slider preference (right-click puts `def` back). */
export function sliderRow(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, o: { scale?: number; suffix?: string; decimals?: number; def?: number; hardMax?: number } = {}) {
  const slider = new Slider({
    label, min, max, step, get, set: (v) => set(v), def: o.def, hardMax: o.hardMax ?? max, scale: o.scale, suffix: o.suffix, decimals: o.decimals,
    integer: o.scale === undefined && o.decimals === undefined && Number.isInteger(step) ? true : undefined,
    title: o.def !== undefined ? `${label} — right-click for the default` : label,
  });
  return h('div', { class: 'pslider' }, slider.el);
}
