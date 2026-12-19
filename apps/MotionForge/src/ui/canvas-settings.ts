// The composition's grid and checkerboards (Properties with nothing selected, Composition settings, the status bar's
// arrow), and the same settings as defaults for every composition (Preferences › Canvas). The rows are the ones all the
// apps share: @forge/controls/gridsettings.
import { checkRow, gridSettings, type Checks, type ColorBox } from '@forge/controls/gridsettings';
import { Dropdown } from '@forge/controls/dropdown';
import { fullGrid } from '@forge/drawing/grid';
import type { DocGrid } from '@forge/drawing/model/types';
import { css, hex2rgba, rgba2hex } from '@forge/motion/core/color';
import { commit } from '../core/history';
import { Autosave } from '../io/persistence';
import { P } from '@forge/motion/core/model/project';
import { h } from '@forge/motion/core/util';
import { aroundOf, checksOf, defaultChecksOf, type CanvasLook } from '../render/backdrop';
import { Sheet } from '../sheet/sheet';
import { Prefs, savePrefs, setPrefs } from '../state/prefs';
import { snapO } from '../view/aids-settings';
import { GRID_START, compGrid, gridDefaults, patchGrid } from '../view/grid';
import { View } from '../view/viewport';
import { pickColor } from './components/color-popup';
import { NumberBox } from '@forge/controls/numbox';
import { toast } from './components/toast';
import { UI } from './ui';

const colors: ColorBox = (title, get, set, o) => {
  const hex = (c: number[]) => rgba2hex(c).slice(0, 7), rgba = () => { const c = get(); return [...hex2rgba(c.color.replace('#', ''), 1).slice(0, 3), c.alpha]; };
  const fill = h('i'), show = () => { fill.style.background = css(rgba()); };
  const sw = h('div', { class: 'cswatch', title: `${title}: click to pick`, role: 'button' }, fill);
  sw.onclick = () => { let last = rgba(); pickColor(rgba(), (c) => { last = c; set(hex(c), o?.noAlpha ? 1 : c[3] ?? 1, false); show(); alpha?.sync(); }, () => set(hex(last), o?.noAlpha ? 1 : last[3] ?? 1, true)); };
  show();
  const alpha = o?.noAlpha ? null : new NumberBox({ title: `${title}: strength`, get: () => Math.round(get().alpha * 100), set: (v, f) => { set(get().color, v / 100, f); show(); }, min: 0, max: 100, suffix: '%', integer: true, prop: null });
  return h('div', { class: 'gset-color' }, sw, alpha?.el ?? null) as HTMLElement;
};
const redraw = () => { View.request(); Sheet.draw(); UI.statusChips(); };

/** The grid of the open composition. */
export function compGridSettings(): HTMLElement {
  const st = snapO();
  return gridSettings({
    color: colors, get: compGrid, base: fullGrid(gridDefaults()),
    set: (p) => { patchGrid(p); redraw(); Autosave.queue(); }, // a view setting: not an undo step
    snap: { on: () => Prefs.snap && snapO().grid, set: (v) => { snapO().grid = v; if (v) Prefs.snap = true; savePrefs(); redraw(); }, always: () => st.gridAlways !== false, setAlways: (v) => { snapO().gridAlways = v; savePrefs(); } },
    keep: () => { const { show: _s, ...g } = compGrid(); setPrefs({ canvasGrid: g }); toast('New compositions start with this grid'); },
    reset: () => { const show = compGrid().show; delete P.grid; patchGrid({ show }); redraw(); Autosave.queue(); },
  });
}
/** Preferences › Canvas: the grid new compositions start with. */
export function defaultGridSettings(): HTMLElement {
  const put = (g: Partial<DocGrid> | null) => { setPrefs({ canvasGrid: g }); redraw(); };
  return gridSettings({ color: colors, defaults: true, base: fullGrid(GRID_START), get: () => fullGrid(Prefs.canvasGrid ?? {}, GRID_START), set: (p) => put({ ...(Prefs.canvasGrid ?? {}), ...p }), reset: () => put(null), resetTitle: 'Back to MotionForge’s own grid' });
}

/** Both checkerboards and what is around the composition; `mine`: the open composition's, else the defaults. */
export function checksSettings(mine: boolean): HTMLElement {
  const el = h('div', { class: 'gset' }) as HTMLElement;
  const store = (): CanvasLook => (mine ? P.look : Prefs.canvasLook) ?? {};
  const put = (p: Partial<CanvasLook>, final: boolean) => {
    const n: CanvasLook = { ...store(), ...p };
    for (const k of Object.keys(n) as (keyof CanvasLook)[]) if (n[k] === undefined) delete n[k];
    const v = Object.keys(n).length ? n : null;
    if (mine) { if (v) P.look = v; else delete P.look; if (final) commit('Canvas look'); } else { Prefs.canvasLook = v; if (final) savePrefs(); }
    redraw(); if (final) draw();
  };
  const draw = () => {
    const around = mine ? aroundOf() : store().around ?? { mode: 'theme' as const, color: '#3c3c3c' };
    const row = (k: 'page' | 'desk', label: string, title: string) => checkRow(label, title, { color: colors, get: () => (mine ? checksOf(k) : defaultChecksOf(k)), set: (c: Checks, f) => put({ [k]: c }, f), isSet: () => !!store()[k], reset: () => put({ [k]: undefined }, true) });
    const mode = new Dropdown({
      options: [...(mine ? [{ value: 'app', label: 'From Preferences' }] : []), { value: 'theme', label: 'Theme gray' }, { value: 'checker', label: 'Checkerboard' }, { value: 'color', label: 'Color' }],
      value: mine && !store().around ? 'app' : around.mode, editable: false, cls: 'gset-kind', title: 'What the canvas shows around the composition',
      onChange: (v) => put({ around: v === 'app' ? undefined : { mode: v as 'theme', color: around.color } }, true),
    });
    const line = (label: string, kid: HTMLElement) => h('div', { class: 'gset-row' }, h('span', { class: 'gset-lab' }, label), h('div', { class: 'gset-ctl' }, kid));
    el.replaceChildren(...[
      row('page', 'Page', 'The checks behind a transparent composition'),
      line('Around it', mode.el),
      around.mode === 'checker' || !mine ? row('desk', 'Canvas', 'The checks around the composition, when it is set to Checkerboard') : null,
      store().around?.mode === 'color' ? line('Color', colors('Canvas color', () => ({ color: store().around!.color, alpha: 1 }), (c, _a, f) => put({ around: { mode: 'color', color: c } }, f), { noAlpha: true })) : null,
    ].filter(Boolean) as HTMLElement[]);
  };
  draw();
  return el;
}
