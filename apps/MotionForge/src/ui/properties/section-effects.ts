import { isGroup } from '@forge/motion/core/groups';
import { commit } from '../../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { setStatic } from '@forge/motion/core/model/project';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { deep, h } from '@forge/motion/core/util';
import { FX_DEFS, REP_PROPS } from '@forge/motion/render/effects';
import { DISPLACE_DEFAULT, NOISE_DEFAULT, NOISE_MODES, NOISE_TYPES } from '@forge/motion/render/glfx';
import { layerBounds } from '@forge/motion/render/geometry';
import { S } from '../../state/app-state';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { icon } from '../icons';
import { FX_PRESETS, applyFxPreset, fillColorOf } from './asset-pickers';
import { Props } from './panel';
import { MIXED } from './state';
import { UI } from '../ui';
import { halftoneRows } from './vf-effects';
import { View } from '../../view/viewport';


// A new glow takes the layer's own fill color (white when it has none).
export const ensureProps = L => { for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: n === 'glowColor' ? fillColorOf(L, deep(PD[n].def)) : deep(PD[n].def) }; };
const DISSOLVE_ONLY = new Set(['nzLevel', 'nzSoft', 'nzEdge']);
/** A checkbox for a plain (not keyframed) setting of an effect. */
function tickRow(Ls, obj: string, key: string, label: string, title: string, def: boolean) {
  const cb = h('input', { type: 'checkbox', checked: Ls.every(l => (l[obj] || {})[key] ?? def) });
  cb.onchange = () => { for (const l of Ls) { l[obj] = l[obj] || {}; l[obj][key] = cb.checked; } commit(label); View.request(); };
  return Props.prow('', [h('label', { class: 'chkl', title }, cb, label)]);
}
function noiseRows(Ls, obj: 'noise' | 'displace') {
  const def = obj === 'noise' ? NOISE_DEFAULT : DISPLACE_DEFAULT;
  const num = (key: string, o: any) => { const put = v => { for (const l of Ls) { l[obj] = l[obj] || {}; l[obj][key] = v; } View.request(); }; return numInput({ value: (Ls[0][obj] || {})[key] ?? def[key], int: true, dec: 0, width: 46, live: put, onChange: v => { put(v); commit('Noise'); }, ...o }); };
  return [Props.prow('Detail', [num('octaves', { min: 1, max: 6, title: 'Layers of finer noise' }), h('span', { class: 'unit' }, 'seed'), num('seed', { min: 1, max: 255, title: 'A different pattern for every number' })]),
    tickRow(Ls, obj, 'loop', 'Seamless loop', 'The noise at the end of the composition runs into its start, for looping sprite sheets', true)];
}
export const tipBox = (title, body) => h('div', { class: 'tipline' }, h('b', null, title), ' ', body);

/** Load-time wiring that touches other modules; called once from main.ts. */
export function setupEffectsSection() {
  Props.secEffects = function (Ls) {
    const L = Ls[0], kids: any[] = [];
    const addOpts = [['', '+ Add…'], ...Object.entries(FX_DEFS).filter(([k]) => !Ls.every(l => l.fx && l.fx[k])).map(([k, d]) => [k, d.label]), ...(Ls.every(l => l.rep && l.rep.on) || Ls.some(isGroup) ? [] : [['-'], ['repeat', 'Repeater (copies)']])];
    const add = dd(addOpts, '', v => {
      if (!v) return;
      for (const l of Ls) { if (v === 'repeat') l.rep = Object.assign({ mode: 'linear', cols: 4, order: 'below' }, l.rep || {}, { on: true }); else { l.fx = l.fx || {}; l.fx[v] = true; } ensureProps(l); }
      if (v === 'repeat' && Ls.length === 1) { const ev = evalLayer(L, S.t), b = layerBounds(L, ev); setStatic(L, 'repOffset', [Math.round(b.w * 1.25) || 40, 0]); setStatic(L, 'repRadius', Math.round(Math.max(b.w, b.h) * 1.6) || 60); }
      commit('Add ' + (v === 'repeat' ? 'repeater' : FX_DEFS[v].label)); UI.refreshAll(); View.request();
    }, { style: 'width:120px;height:22px;font-size:11px', title: 'Add an effect to the selected layers' });
    add.onclick = e => e.stopPropagation();
    const pre = dd([['', 'Presets…'], ...Object.entries(FX_PRESETS).map(([k, p]) => [k, p.label]), ['-'], ['__clear', 'Remove all effects']], '', v => { if (!v) return; for (const l of Ls) applyFxPreset(l, v); commit(v === '__clear' ? 'Remove effects' : 'Effect preset'); UI.refreshAll(); View.request(); }, { style: 'width:92px;height:22px;font-size:11px', title: 'Apply a ready-made look (replaces the current effects)' });
    pre.onclick = e => e.stopPropagation();
    const head = (title, tip, offKey, onRemove) => {
      const eye = offKey ? h('div', { class: 'ibtn', title: 'Turn on / off (keeps the settings)', html: icon('eye', 13) }) : null;
      if (eye) { const off = () => Ls.every(l => l.fxOff && l.fxOff[offKey]); eye.style.opacity = off() ? .35 : 1; eye.onclick = () => { const v = !off(); for (const l of Ls) { l.fxOff = l.fxOff || {}; l.fxOff[offKey] = v; } commit('Toggle effect'); Props.build(); View.request(); }; }
      const x = h('div', { class: 'ibtn', title: 'Remove', html: icon('x', 11) }); x.onclick = () => { onRemove(); commit('Remove ' + title); UI.refreshAll(); View.request(); };
      return h('div', { class: 'fxhead', title: tip }, h('span', null, title), h('span', { style: 'flex:1' }), eye, x);
    };
    for (const [k, d] of Object.entries(FX_DEFS)) {
      if (!Ls.every(l => l.fx && l.fx[k])) continue;
      kids.push(head(d.label, d.tip, k, () => { for (const l of Ls) delete l.fx[k]; }));
      if (k === 'noise') kids.push(this.prow('Use it to', [this.fieldDDDeep(Ls, 'noise', 'mode', Object.entries(NOISE_MODES), 'Noise mode', () => Props.build())]), this.prow('Look', [this.fieldDDDeep(Ls, 'noise', 'type', Object.entries(NOISE_TYPES), 'Noise look')]));
      const mode = L.noise?.mode || NOISE_DEFAULT.mode;
      for (const n of d.props) {
        if (DISSOLVE_ONLY.has(n) && mode !== 'dissolve' || n === 'nzAmt' && mode === 'dissolve') continue;
        const r = this.anyRow(Ls, n, PD[n].label.replace(/^(Glow|Inner glow|Shadow|Displace|Noise|Echo|Split|Adjust|Map|Tint) /, '').replace(/^./, c => c.toUpperCase())); if (PD[n].tip) r.title = PD[n].tip; kids.push(r);
      }
      if (k === 'displace' || k === 'noise') kids.push(...noiseRows(Ls, k));
      if (k === 'echo') kids.push(tickRow(Ls, 'echo', 'loop', 'Seamless loop', 'The trail carries over from the end of the composition to its start', false), tickRow(Ls, 'echo', 'add', 'Add up the light', 'Copies brighten each other where they overlap', false));
      if (k === 'halftone') kids.push(...halftoneRows(Ls));
    }
    if (Ls.every(l => l.rep && l.rep.on)) {
      const mode = L.rep.mode || 'linear';
      kids.push(head('Repeater', 'Draws extra copies of this layer — rows, grids or rings', null, () => { for (const l of Ls) l.rep.on = false; }));
      kids.push(this.prow('Layout', [dd([['linear', 'Row (line)'], ['grid', 'Grid'], ['radial', 'Ring (radial)']], mode, v => { for (const l of Ls) { l.rep.mode = v; ensureProps(l); } commit('Repeater layout'); Props.build(); View.request(); })]));
      if (mode === 'grid') kids.push(this.prow('Columns', [numInput({ value: L.rep.cols || 4, min: 1, max: 100, int: true, dec: 0, width: 50, live: v => { for (const l of Ls) l.rep.cols = v; View.request(); }, onChange: v => { for (const l of Ls) l.rep.cols = v; commit('Repeater columns'); View.request(); } })]));
      for (const n of REP_PROPS[mode]) kids.push(this.row(Ls, n));
      kids.push(this.prow('Stacking', [this.fieldDDDeep(Ls, 'rep', 'order', [['below', 'Original on top'], ['above', 'Last copy on top']], 'Repeater order')]));
      kids.push(tipBox('Tip:', mode === 'radial' ? 'The ring is centered below the original by “Ring radius”. Animate Rotation on the layer, or set Last opacity to 0 for a fading spinner tail.' : 'Spacing is in the layer’s own direction — rotate the layer to angle the row. Animate Copies for a “filling up” effect.'));
    }
    if (!kids.length) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.45' }, 'Glow, shadow, blur, displace, noise, echo trails, color effects and the repeater. Their settings can be keyframed. The Library panel has ready-made ones.'));
    return this.section('Effects', 'effects', kids, h('span', { class: 'act', style: 'display:flex;gap:4px' }, pre, add));
  };
  Props.fieldDDDeep = function (Ls, obj, key, opts, label, after?: any) {
    const vals = new Set(Ls.map(l => String((l[obj] || {})[key] ?? opts[0][0]))), mixed = vals.size > 1;
    return dd(mixed ? [[MIXED, '— mixed —'], ...opts] : opts, mixed ? MIXED : [...vals][0], v => { if (v === MIXED) return; for (const l of Ls) { l[obj] = l[obj] || {}; l[obj][key] = v; } commit(label); View.request(); after?.(); });
  };
}
