// Properties: the content effects of a paint or fill layer (filters on its own paint, applied before blending).
import { Layer, CH, CH_LABEL } from '../engine/state';
import { markAll } from '../engine/core';
import { editLayer, commitParamEdit } from '../engine/layers';
import { CFX_ORDER, CFX_LABEL, CFX_DEFAULTS, userCfxOf, ContentFx } from '../engine/contentfx';
import { h } from '../util';
import { slider, section, note, selectRow, btn } from './widgets';
import { icon } from './icons';
import * as C from './commands';
import { cfxLabel } from '../engine/fxassets';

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
    if (e.type === 'levels') kids.push(chSel(e), S1(e, 'Input black', 'inLo', { min: 0, max: 1, fmt: pct }), S1(e, 'Input white', 'inHi', { min: 0, max: 1, fmt: pct }), S1(e, 'Gamma', 'gamma', { min: 0.1, max: 4, fmt: (v) => v.toFixed(2) }), S1(e, 'Output black', 'outLo', { min: 0, max: 1, fmt: pct }), S1(e, 'Output white', 'outHi', { min: 0, max: 1, fmt: pct }));
    if (e.type === 'bc') kids.push(chSel(e), S1(e, 'Brightness', 'bright', { min: -1, max: 1, fmt: pct }), S1(e, 'Contrast', 'contrast', { min: 0, max: 3, fmt: (v) => v.toFixed(2) }));
    if (e.type === 'blur') kids.push(chSel(e), S1(e, 'Radius', 'radius', { min: 0.5, max: 64, step: 0.5, fmt: (v) => v.toFixed(1) + ' px' }));
    if (e.type === 'sharpen') kids.push(chSel(e), S1(e, 'Amount', 'amount', { min: 0, max: 4, fmt: (v) => v.toFixed(2) }), S1(e, 'Radius', 'radius', { min: 0.5, max: 6, step: 0.1, fmt: (v) => v.toFixed(1) + ' px' }));
    if (e.type === 'warp') kids.push(chSel(e), S1(e, 'Amount', 'amount', { min: 0, max: 0.2, step: 0.001, fmt: (v) => (v * 100).toFixed(1) }), S1(e, 'Scale', 'scale', { min: 1, max: 60, step: 0.5, fmt: (v) => v.toFixed(1) }), S1(e, 'Seed', 'seed', { min: 0, max: 100, step: 1, fmt: (v) => String(v) }));
    if (e.type === 'invert') kids.push(chSel(e), S1(e, 'Amount', 'amount', { min: 0, max: 1, fmt: pct }));
    return h('div.cfx-card' + (e.on ? '' : '.off'), {}, head, ...kids);
  });
  return [section('Layer effects', [
    note(list.length ? 'Applied top to bottom to this layer’s own paint or fill, before it blends with the layers below.' : 'Filters on this layer’s own content: colour correction, levels, blur, sharpen, warp. They do not touch the mask.', 'dim'),
    ...cards,
    addFilterBtn(L, rerender),
  ], { id: 'cfx' })];
}

/** "Add filter…": the Library's layer filters in a picker (Substance style). */
function addFilterBtn(L: Layer, rerender: () => void) {
  const b = h('button.btn.small.pk-add', { type: 'button', title: 'Choose a filter from the Library', html: icon('filter', 13) + '<span>Add filter…</span>' });
  b.addEventListener('click', () => C.pickContentFilter(b, L, rerender));
  return b;
}
