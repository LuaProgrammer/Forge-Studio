// Properties: the content effects of a paint or fill layer (filters on its own paint, applied before blending).
import { Layer, CH, CH_LABEL } from '../core/state';
import { markAll } from '../core/core';
import { editLayer, commitParamEdit } from './layers';
import { CFX_ORDER, CFX_LABEL, CFX_DEFAULTS, userCfxOf, ContentFx, FILTER_CTLS } from './contentfx';
import { h } from '../util';
import { slider, section, note, selectRow, btn, seg, toggleRow } from '../ui/widgets';
import { levelsEditor } from '../ui/levelswidget';
import { levelsHistogram, levelsInputRev } from './levelshist';
import { icon } from '../ui/icons';
import * as C from '../ui/commands';
import { cfxLabel } from '../library/fxassets';

const pct = (v: number) => Math.round(v * 100) + '';
export function cfxSections(L: Layer, rerender: () => void): HTMLElement[] {
  const list = userCfxOf(L);
  const S1 = (e: ContentFx, label: string, key: string, o: { min: number; max: number; step?: number; fmt?: (v: number) => string; title?: string }) =>
    slider({ label, ...o, def: CFX_DEFAULTS[e.type]()[key], onStart: () => editLayer(L, 'layer effect'), get: () => e.p[key], set: (v) => { e.p[key] = v; markAll(); } });
  const chSel = (e: ContentFx) => selectRow('Channels', [{ v: 'all', l: 'All channels' }, ...CH.filter((c) => c !== 'normal').map((c) => ({ v: c, l: CH_LABEL[c] }))], () => e.p.ch || 'all', (v) => { editLayer(L, 'layer effect'); e.p.ch = v; commitParamEdit(); markAll(); });
  const cards = list.map((e, i) => {
    const head = h('div.cfx-head', {},
      h('button.eye', { type: 'button', title: e.on ? 'Turn off' : 'Turn on', html: icon(e.on ? 'eye' : 'eyeOff', 13), onclick: () => { editLayer(L, 'layer effect'); e.on = !e.on; commitParamEdit(); markAll(); rerender(); } }),
      h('b', { text: cfxLabel(e.type, e.p), title: CFX_LABEL[e.type] }), h('span.grow'),
      h('button.ib.mini', { type: 'button', title: 'Save these settings as a filter preset (Library › Custom Imports › Filters)', html: icon('save', 12), onclick: () => C.saveContentFilterPreset(e.type, e.p) }),
      h('button.ib.mini', { type: 'button', title: 'Move up (applied earlier)', disabled: i === 0, html: icon('chevron', 11), style: { transform: 'rotate(-90deg)' }, onclick: () => { C.moveCfx(L, e.id, -1); rerender(); } }),
      h('button.ib.mini', { type: 'button', title: 'Move down (applied later)', disabled: i === list.length - 1, html: icon('chevron', 11), style: { transform: 'rotate(90deg)' }, onclick: () => { C.moveCfx(L, e.id, 1); rerender(); } }),
      h('button.ib.mini', { type: 'button', title: 'Remove', html: icon('trash', 12), onclick: () => { C.removeCfx(L, e.id); rerender(); } }));
    const kids: HTMLElement[] = [];
    if (e.type === 'hsl') kids.push(S1(e, 'Hue', 'hue', { min: -0.5, max: 0.5, step: 0.005, fmt: (v) => Math.round(v * 360) + '°' }), S1(e, 'Saturation', 'sat', { min: 0, max: 2, fmt: pct }), S1(e, 'Lightness', 'light', { min: -1, max: 1, fmt: pct }));
    if (e.type === 'levels') {
      // which part of the color: all of it, or only red, green or blue (the histogram shows that part)
      const comp = () => (e.p.comp || 'rgb') as 'rgb' | 'r' | 'g' | 'b';
      kids.push(chSel(e),
        seg([{ v: 'rgb', l: 'RGB' }, { v: 'r', l: 'R' }, { v: 'g', l: 'G' }, { v: 'b', l: 'B' }], comp, (v) => { editLayer(L, 'layer effect'); e.p.comp = v; commitParamEdit(); markAll(); rerender(); }, 'Component'),
        levelsEditor({
          get: () => ({ inMin: e.p.inLo, gamma: e.p.gamma, inMax: e.p.inHi, outMin: e.p.outLo, outMax: e.p.outHi }),
          set: (v) => { if (v.inMin !== undefined) e.p.inLo = v.inMin; if (v.inMax !== undefined) e.p.inHi = v.inMax; if (v.gamma !== undefined) e.p.gamma = v.gamma; if (v.outMin !== undefined) e.p.outLo = v.outMin; if (v.outMax !== undefined) e.p.outHi = v.outMax; markAll(); },
          start: () => editLayer(L, 'layer effect'), end: () => commitParamEdit(),
          hist: () => { const c = comp(); return levelsHistogram(e, c === 'rgb' ? 'lum' : c); }, rev: () => levelsInputRev(e) * 4 + ['rgb', 'r', 'g', 'b'].indexOf(comp()),
        }));
    }
    if (e.type === 'bc') kids.push(chSel(e), S1(e, 'Brightness', 'bright', { min: -1, max: 1, fmt: pct }), S1(e, 'Contrast', 'contrast', { min: 0, max: 3, fmt: (v) => v.toFixed(2) }));
    if (e.type === 'blur') kids.push(chSel(e), S1(e, 'Radius', 'radius', { min: 0.5, max: 64, step: 0.5, fmt: (v) => v.toFixed(1) + ' px' }));
    if (e.type === 'sharpen') kids.push(chSel(e), S1(e, 'Amount', 'amount', { min: 0, max: 4, fmt: (v) => v.toFixed(2) }), S1(e, 'Radius', 'radius', { min: 0.5, max: 6, step: 0.1, fmt: (v) => v.toFixed(1) + ' px' }));
    if (e.type === 'invert') kids.push(chSel(e), S1(e, 'Amount', 'amount', { min: 0, max: 1, fmt: pct }));
    if (FILTER_CTLS[e.type] && e.type !== 'sharpen') kids.push(chSel(e), ...FILTER_CTLS[e.type].filter((c) => !c.show || c.show(e.p)).map((c) => c.opts
      // a choice: the panel is drawn again, as it may show or hide other settings
      ? selectRow(c.label, c.opts, () => e.p[c.k] ?? 0, (v) => { editLayer(L, 'layer effect'); e.p[c.k] = +v; commitParamEdit(); markAll(); rerender(); }, c.title || '')
      : c.toggle
      ? toggleRow(c.label, () => !!e.p[c.k], (v) => { editLayer(L, 'layer effect'); e.p[c.k] = v; commitParamEdit(); markAll(); if (FILTER_CTLS[e.type].some((x) => x.show)) rerender(); })
      : S1(e, c.label, c.k, { min: c.min!, max: c.max!, step: c.step, fmt: c.fmt, title: c.title })));
    return h('div.cfx-card' + (e.on ? '' : '.off'), {}, head, ...kids);
  });
  return [section('Layer effects', [
    note(list.length ? 'Applied top to bottom to this layer’s own paint or fill, before it blends with the layers below.' : 'Filters on this layer’s own content: color correction, levels, blur, sharpen, warp. They do not touch the mask.', 'dim'),
    ...cards,
    addFilterBtn(L, rerender),
  ], { id: 'cfx', summary: () => { const n = userCfxOf(L).length; return n ? `${n} effect${n === 1 ? '' : 's'}` : 'none'; } })];
}

/** "Add filter…": the Library's layer filters in a picker (Substance style). */
function addFilterBtn(L: Layer, rerender: () => void) {
  const b = h('button.btn.small.pk-add', { type: 'button', title: 'Choose a filter from the Library', html: icon('filter', 13) + '<span>Add filter…</span>' });
  b.addEventListener('click', () => C.pickContentFilter(b, L, rerender));
  return b;
}
