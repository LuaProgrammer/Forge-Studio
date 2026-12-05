import { ControlBar } from '../control-bar';
import { setValue } from '../../anim/keyframes';
import { setTime } from '../../anim/playback';
import { runCmd } from '../../app/commands';
import { css, hex2rgba, lerpColor, rgba2hex } from '../../core/color';
import { ancestorsOf, descendantsOf } from '../../core/groups';
import { commit } from '../../core/history';
import { centerAnchor, setTool } from '../../core/layer-ops';
import { isAnimated } from '../../core/model/interp';
import { MOD_DEFS, evalProp } from '../../core/model/motion';
import { Assets, P } from '../../core/model/project';
import { BOX_SHAPES, roundable } from '../../core/geometry/live-shapes';
import { ARC_TYPES, BLENDS, KIND_PROPS, PD, SHAPE_KINDS, TEXT_ANIM, TRANSFORM, layerPropNames } from '../../core/model/schema';
import { $, deep, fmtNum, h, store } from '../../core/util';
import { SYSTEM_UI, FontList } from '../../io/fonts';
import { fontField } from '../components/font-field';
import { Importer } from '../../io/importer';
import { ARROW_TYPES, arrowType } from '../../render/draw';
import { GRADIENT_PRESETS, presetStops } from '../../render/paint';
import { BEZ_LEN, WARP_TYPES } from '../../render/warp';
import { EPS, S, frames, layerById, selLayer, selLayers } from '../../state/app-state';
import { Prefs, savePrefs } from '../../state/prefs';
import { bakeWarp } from '../../tools/bake-warp';
import { enterNodeEdit } from '../../tools/node-editor';
import { Pick } from '../../tools/pick';
import { TextEdit, richOptions } from '../../tools/text-edit';
import { setLayerText } from '../../core/text';
import { RichText } from '../components/richtext';
import { LetterStyle } from '../text-style';
import { textToShapesDialog } from '../../tools/text-shapes';
import { ColorPop, pickColor } from '../components/color-popup';
import { gradDragging, gradientBar } from '../components/gradient-bar';
import { paintFxRows, pathFxSection, vfPaintBody, vfPaintName } from './vf-effects';
import { addPaint, extras, movePaint, paintProp, parseDash, removePaint, widthProp } from '../../core/model/paints';
import { dd } from '../components/dropdown-field';
import { Menu } from '../components/menu';
import { numInput, numScrubbing } from '../components/number-input';
import { makeScrub } from '../components/scrub';
import { toast } from '../components/toast';
import { compSettingsDialog } from '../dialogs/composition';
import { LAYER_ICON, icon } from '../icons';
import { pickAssetFor } from './asset-pickers';
import { secCorners } from './corners';
import { setGradAngle } from './gradient';
import { addHelper } from './section-helpers';
import { KdPaint, MIXED, keyState, normFor, normOn, setKeyState, sig } from './state';
import { applyTextPreset, importPathDialog } from './text-presets';
import { Timeline } from '../timeline/timeline';
import { UI } from '../ui';
import { View } from '../../view/viewport';
import { KINDS } from '../../io/files';
import { importFiles } from '../../app/import-files';


const CORNER_HINT = 'Drag a ○ corner widget to round every corner. Click one to pick it (Shift adds), Ctrl+click changes its style, double-click opens the Corners window.';
export const Props = {
  updaters: [], pane: null,
  // filled in by the section modules (setup functions called from main.ts)
  alignBar: null as any, colorRow: null as any, anyRow: null as any, secEffects: null as any, fieldDDDeep: null as any, secHelpers: null as any, secParticles: null as any,
  build() {
    ControlBar.refresh();
    const pane = this.pane = $('#pane-props'); pane.innerHTML = ''; this.updaters = [];
    const L0 = selLayer(); if (!L0) { pane.append(this.emptyState()); return; }
    const Ls = [L0, ...selLayers().filter(l => l !== L0)], multi = Ls.length > 1, all = f => Ls.every(f);
    if (multi) pane.append(h('div', { class: 'multihead' }, h('b', null, `${Ls.length} layers selected`), h('span', { class: 'unit' }, ' — edits apply to all · ', h('span', { class: 'mixdot' }, '≠'), ' marks values that differ')));
    pane.append(this.alignBar(Ls));
    pane.append(this.secLayer(Ls));
    const units = dd([['norm', '0 – 1'], ['px', 'Pixels']], Prefs.units === 'px' ? 'px' : 'norm', v => { Prefs.units = v; savePrefs(); Props.build(); Timeline.build(); }, { title: 'Show position, anchor, scale and opacity as 0–1 values (like DaVinci Resolve) or as pixels / percent', style: 'height:20px;font-size:11px' });
    units.onclick = e => e.stopPropagation();
    const models = all(l => l.type === 'model');
    // A 3D model turns on all three axes: its Rotation is Z.
    const transform = TRANSFORM.flatMap(n => models && n === 'rotation' ? [this.row(Ls, 'rotX'), this.row(Ls, 'rotY'), this.row(Ls, 'rotation', 'Rotation Z')] : [this.row(Ls, n)]);
    pane.append(this.section('Transform', 'transform', transform, h('span', { class: 'act' }, units, h('button', { class: 'btn sm', title: 'Move the anchor to the center of the layer', onclick: e => { e.stopPropagation(); Ls.forEach(centerAnchor); commit('Center anchor'); UI.live(); } }, 'Center anchor'))));
    if (!multi && WARP_TYPES.includes(L0.type)) {
      const len = L0.warpOn && L0.props.warp ? (L0.props.warp.v || []).length : 0, bez = len === BEZ_LEN, tool = bez ? 'envelope' : 'warp';
      const rows = len >= 8 ? [h('div', { class: 'prow' }, this.kd(L0, 'warp'), h('div', { class: 'pl' }, len === 8 ? 'Corners' : 'Grid'), h('div', { class: 'pv', style: 'gap:4px;flex-wrap:wrap' }, h('button', { class: 'btn sm primary', onclick: () => setTool(tool) }, bez ? 'Edit' : 'Edit (W)'), h('button', { class: 'btn sm', onclick: () => { L0.warpOn = false; delete L0.props.warp; delete L0.warpMode; commit('Remove warp'); UI.refreshAll(); View.request(); } }, 'Remove'), (L0.type === 'shape' || L0.type === 'path') ? h('button', { class: 'btn sm', onclick: () => bakeWarp(L0) }, 'Bake') : null)), h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.4' }, 'Click ◆ to keyframe the warp — it animates between keys.')]
        : [h('div', { style: 'padding:2px 0 4px 40px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => setTool('warp') }, 'Perspective warp (W)'), h('button', { class: 'btn sm', onclick: () => setTool('envelope') }, 'Envelope warp'))];
      pane.append(this.section(len > 8 ? 'Warp (envelope)' : len ? 'Warp (perspective)' : 'Warp', 'warp', rows));
    }
    if (all(l => l.type === 'shape' && l.kind === L0.kind)) pane.append(this.secShape(Ls));
    else if (multi && all(l => l.type === 'shape')) pane.append(h('div', { class: 'empty', style: 'padding:10px' }, 'Shapes of different types — shape settings are hidden.'));
    if (!multi && L0.type === 'path') pane.append(this.secPath(L0));
    const corners = secCorners(Ls);
    if (corners) pane.append(corners);
    if (all(l => l.type === 'text')) pane.append(this.secText(Ls));
    if (!multi && L0.type === 'image') pane.append(this.secImage(L0));
    if (models) pane.append(this.secModel(Ls));
    if (!multi && L0.type === 'particles') pane.append(this.secParticles(L0));
    if (all(l => l.type !== 'image' && l.type !== 'model' && l.type !== 'null' && l.type !== 'particles')) { pane.append(this.secPaint(Ls, 'fill', 'Fill')); pane.append(this.secStroke(Ls)); }
    if (!multi && (L0.type === 'shape' || L0.type === 'path')) pane.append(pathFxSection(L0));
    pane.append(this.secEffects(Ls));
    pane.append(this.secHelpers(Ls));
    if (!multi && L0.type === 'null') pane.append(h('div', { class: 'empty' }, 'A group (folder). Moving, rotating, scaling or fading it changes everything inside. Drag layers onto it in the Layers panel to put them inside, or drag one layer onto another to make a new group (Alt+G groups the selection).'));
    this.update();
  },
  update() { ControlBar.refresh(); for (const f of this.updaters) try { f(); } catch (e) { console.error(e); } },
  emptyState() {
    return h('div', null,
      this.section('Composition', 'comp', [
        h('div', { class: 'empty', style: 'padding:6px 0 4px;text-align:left' },
          h('div', null, `${P.w} × ${P.h} px · ${P.fps} fps · ${fmtNum(P.duration, 2)} s (${frames()} frames)`),
          h('div', null, `${P.layers.length} layer${P.layers.length === 1 ? '' : 's'}`)),
        h('button', { class: 'btn sm', onclick: () => compSettingsDialog() }, 'Composition settings…')]),
      h('div', { class: 'empty' }, 'Pick a tool on the left and drag on the canvas to create a layer, or select a layer to edit it here. Shift+click or drag a box to select several.', h('br'), h('br'),
        h('b', null, 'Double-click'), ' a path or shape (or press ', h('b', null, 'N'), ') to edit its nodes. Double-click text to type on the canvas.', h('br'), h('br'),
        h('b', null, 'Auto-key'), ' (K) records every change as a keyframe at the playhead. Click a ◆ to add a keyframe — keep the mouse down and sweep over other ◆ to set them the same way.'));
  },
  section(title, id, kids, act?: any) {
    const closed = (store.get('secClosed', {}))[id];
    const s = h('div', { class: 'sec' + (closed ? ' closed' : '') });
    const hd = h('div', { class: 'sech' }, h('span', { class: 'tw', html: icon('chevronDown', 10) }), title, act || null);
    hd.onclick = e => { if (e.target.closest('.act')) return; s.classList.toggle('closed'); const o = store.get('secClosed', {}); o[id] = s.classList.contains('closed'); store.set('secClosed', o); };
    s.append(hd, h('div', { class: 'secb' }, kids)); return s;
  },
  mixedOf(Ls, name) { if (Ls.length < 2) return false; const a = sig(evalProp(Ls[0], name, S.t)); return Ls.some(l => sig(evalProp(l, name, S.t)) !== a); },
  /* keyframe diamond with prev/next arrows (acts on every selected layer) */
  kd(Ls, name) {
    Ls = [].concat(Ls); const L = Ls[0];
    const wrap = h('div', { style: 'display:flex;align-items:center;margin-left:-6px' });
    const prev = h('div', { class: 'kd', style: 'width:10px', title: 'Previous keyframe', html: icon('kprev', 9) });
    const dia = h('div', { class: 'kd', title: 'Add / remove keyframe at the playhead — drag across others to set them too' });
    const next = h('div', { class: 'kd', style: 'width:10px', title: 'Next keyframe', html: icon('knext', 9) });
    KdPaint.bind(dia, () => Ls.every(l => keyState(l, name)), on => Ls.forEach(l => setKeyState(l, name, on)));
    const jump = d => { const ts = Ls.flatMap(l => (l.props[name] && l.props[name].k || []).map(k => k.t)).sort((a, b) => a - b); const t = d < 0 ? [...ts].reverse().find(t => t < S.t - EPS()) : ts.find(t => t > S.t + EPS()); if (t != null) setTime(t); };
    prev.onclick = () => jump(-1); next.onclick = () => jump(1);
    wrap.append(prev, dia, next);
    this.updaters.push(() => {
      const an = Ls.some(l => isAnimated(l, name)), on = Ls.every(l => keyState(l, name)), some = !on && Ls.some(l => keyState(l, name));
      dia.className = 'kd' + (on ? ' on' : some ? ' some' : an ? ' anim' : ' none'); dia.innerHTML = icon(on ? 'diamond' : 'diamondO', 11);
      prev.style.visibility = next.style.visibility = an ? 'visible' : 'hidden';
      wrap.closest('.prow') && wrap.closest('.prow').classList.toggle('anim', an);
    });
    return wrap;
  },
  row(Ls, name, labelOverride) {
    Ls = [].concat(Ls); const L = Ls[0];
    const d = PD[name], label = labelOverride || d.label;
    const pl = h('div', { class: 'pl', title: label }, label), pv = h('div', { class: 'pv' });
    const r = h('div', { class: 'prow' }, this.kd(Ls, name), pl, pv);
    if (d.type === 'num' || d.type === 'vec2') { pl.oncontextmenu = e => { e.preventDefault(); Menu.context([{ header: label + ' — motion helpers' }, ...Object.entries(MOD_DEFS).map(([k, md]) => ({ label: 'Add ' + md.label.toLowerCase(), run: () => addHelper(Ls, name, k) }))], e); }; if (Ls.some(l => l.mods && l.mods[name] && l.mods[name].length)) pl.append(h('span', { class: 'modtag', title: 'Has a motion helper (see Motion helpers below)', html: icon('wiggle', 10) })); }
    const cur = (l = L) => evalProp(l, name, S.t);
    const commitL = () => commit(label);
    const nm = normOn(name), N = normFor(name);
    if (d.type === 'num' && d.toggle) {
      const cb = h('input', { type: 'checkbox' });
      cb.onchange = () => { for (const l of Ls) setValue(l, name, cb.checked ? 1 : 0); commitL(); UI.live(); };
      pv.append(cb);
      this.updaters.push(() => { cb.checked = cur() > 0.5; cb.indeterminate = this.mixedOf(Ls, name); });
    } else if (d.type === 'num') {
      const toRaw = u => nm ? N.f(0, u, L) : u, toDisp = v => nm ? N.c(0, v, L) : v;
      const setAll = u => { const v = toRaw(u); for (const l of Ls) setValue(l, name, v); UI.live(); };
      const inp = numInput({ value: toDisp(cur()), min: d.min != null ? toDisp(d.min) : null, max: d.max != null ? toDisp(d.max) : null, int: d.int && !nm, step: nm ? 0.01 : 1, dec: nm ? 3 : 2, live: setAll, onChange: v => { setAll(v); commitL(); } });
      pv.append(inp); if (d.unit && !nm) pv.append(h('span', { class: 'unit' }, d.unit));
      makeScrub(pl, { get: () => cur(), set: v => { if (d.min != null) v = Math.max(d.min, v); if (d.max != null) v = Math.min(d.max, v); if (d.int) v = Math.round(v); for (const l of Ls) setValue(l, name, v); UI.live(); }, done: commitL, step: d.int ? 0.1 : 1 });
      this.updaters.push(() => { const mx = this.mixedOf(Ls, name); r.classList.toggle('mixed', mx); if (document.activeElement !== inp) { inp.value = mx ? '' : fmtNum(toDisp(cur()), nm ? 3 : 2); inp.placeholder = mx ? '—' : ''; } });
    } else if (d.type === 'vec2') {
      const lockKey = 'link_' + name, locked = () => name === 'scale' ? L.linkScale !== false : !!L[lockKey];
      const apply = (l, i, v) => { const c = cur(l).slice(); if (locked() && c[i]) { const f = v / c[i]; c[1 - i] = Math.round(c[1 - i] * f * 100) / 100; } c[i] = v; if (d.min != null) { c[0] = Math.max(d.min, c[0]); c[1] = Math.max(d.min, c[1]); } return c; };
      const setAll = (i, u) => { for (const l of Ls) setValue(l, name, apply(l, i, nm ? N.f(i, u, l) : u)); UI.live(); };
      const mk = (i) => {
        const disp = l => nm ? N.c(i, cur(l)[i], l) : cur(l)[i];
        const inp = numInput({ value: disp(L), min: nm ? null : d.min, width: 58, step: nm ? 0.01 : 1, dec: nm ? 3 : 2, live: u => setAll(i, u), onChange: u => { setAll(i, u); commitL(); } });
        this.updaters.push(() => { const mx = Ls.length > 1 && Ls.some(l => Math.abs(cur(l)[i] - cur()[i]) > 1e-6); inp.classList.toggle('mixedinp', mx); if (document.activeElement !== inp) { inp.value = mx ? '' : fmtNum(disp(L), nm ? 3 : 2); inp.placeholder = mx ? '—' : ''; } });
        return inp;
      };
      if (name === 'size' || name === 'scale') {
        const lk = h('div', { class: 'linkbtn' + (locked() ? ' on' : ''), title: 'Lock aspect ratio', html: icon('link', 13) });
        lk.onclick = () => { const v = !locked(); for (const l of Ls) { if (name === 'scale') l.linkScale = v; else l[lockKey] = v; } lk.classList.toggle('on', v); commit('Aspect lock'); };
        pv.append(mk(0), lk, mk(1));
      } else pv.append(h('span', { class: 'unit' }, 'X'), mk(0), h('span', { class: 'unit' }, 'Y'), mk(1));
      if (d.unit && !nm) pv.append(h('span', { class: 'unit' }, d.unit));
      this.updaters.push(() => r.classList.toggle('mixed', this.mixedOf(Ls, name)));
    }
    return r;
  },
  /* static (non-keyframed) layer field shared by all selected layers, as a dropdown */
  fieldDD(Ls, key, opts, label, after) {
    const vals = new Set(Ls.map(l => String(l[key] ?? ''))), mixed = vals.size > 1;
    const sel = dd(mixed ? [[MIXED, '— mixed —'], ...opts] : opts, mixed ? MIXED : String(Ls[0][key] ?? ''), v => { if (v === MIXED) return; for (const l of Ls) l[key] = v; commit(label); after ? after() : (Props.build(), View.request()); });
    return sel;
  },
  prow(label, kids, cls?: string, icn?: string) { return h('div', { class: 'prow' + (cls || '') }, icn ? h('span', { class: 'lt', html: icon(icn, 13), style: 'color:var(--dim)' }) : h('span'), h('div', { class: 'pl', title: label }, label), h('div', { class: 'pv' }, kids)); },
  secLayer(Ls) {
    const L = Ls[0], multi = Ls.length > 1, ids = new Set(Ls.map(l => l.id));
    const kids: any[] = [];
    if (!multi) { const name = h('input', { class: 'inp', value: L.name, style: 'flex:1', spellcheck: 'true' }); name.onchange = () => { L.name = name.value.trim() || L.name; commit('Rename layer'); UI.refreshTimeline(); }; kids.push(h('div', { class: 'prow' }, h('span', { class: 'lt', html: icon(LAYER_ICON(L), 13) }), h('div', { class: 'pl' }, 'Name'), h('div', { class: 'pv' }, name))); }
    // group membership (groups replace parenting)
    const par = !multi && L.parent ? layerById(L.parent) : null;
    if (par) kids.push(this.prow('In group', [h('span', { class: 'unit', style: 'flex:1;color:var(--text)', html: icon('folder', 12) + ' ' + par.name.replace(/</g, '&lt;') }), h('button', { class: 'btn sm', onclick: () => runCmd('layer.unparent') }, 'Move out')], '', 'folder'));
    {
      kids.push(this.prow('Blend', [this.fieldDD(Ls, 'blend', Object.keys(BLENDS).map(b => [b, b[0].toUpperCase() + b.slice(1)]), 'Blend mode')], new Set(Ls.map(l => l.blend)).size > 1 ? ' mixed' : ''));
      const mOpts = [['', 'None'], ['__below', '↓ Layer below'], ['-'], ...P.layers.filter(l => !ids.has(l.id) && !Ls.some(s => l.matte === s.id || ancestorsOf(s).includes(l) || ancestorsOf(l).includes(s))).map(l => [l.id, (l.type === 'null' ? 'Group: ' : '') + l.name])];
      const mvals = new Set(Ls.map(l => l.matte || '')), mmixed = mvals.size > 1;
      const mask = dd(mmixed ? [[MIXED, '— mixed —'], ...mOpts] : mOpts, mmixed ? MIXED : (L.matte || ''), v => {
        if (v === MIXED) return;
        for (const l of Ls) {
          let id = v || null; if (v === '__below') { const below = P.layers[P.layers.indexOf(l) + 1 + descendantsOf(l).length]; id = below && below.id !== l.id && !ids.has(below.id) ? below.id : null; if (!id) { toast(`“${l.name}” has no layer below it`); continue; } }
          l.matte = id; if (id) { const src = layerById(id); if (src && src.visible) { src.visible = false; toast(`“${src.name}” hidden — it now works as a mask`); } }
        }
        commit('Mask'); UI.refreshAll();
      }, { title: 'Show this layer only where another layer is (alpha mask)' });
      const mdrop = h('div', { class: 'ibtn pickbtn', title: 'Pick the mask layer on the canvas or timeline', html: icon('drop', 13) }); mdrop.onclick = () => Pick.start('mask', Ls);
      kids.push(this.prow('Mask', [mask, mdrop], mmixed ? ' mixed' : '', 'matte'));
      if (Ls.some(l => l.matte)) kids.push(this.prow('Mask mode', [this.fieldDD(Ls.filter(l => l.matte), 'matteMode', [['alpha', 'Show inside the mask'], ['inverted', 'Show outside the mask']], 'Mask mode')]));
    }
    if (!multi) {
      const users = P.layers.filter(l => l.matte === L.id), kids0 = P.layers.filter(l => l.parent === L.id);
      if (users.length) kids.push(h('div', { class: 'unit', style: 'padding:4px 0 0 40px' }, 'Used as mask by: ' + users.map(u => u.name).join(', ')));
      if (kids0.length) kids.push(h('div', { class: 'unit', style: 'padding:4px 0 0 40px' }, 'Children: ' + kids0.map(u => u.name).join(', ')));
    }
    return this.section(multi ? `Layers (${Ls.length})` : 'Layer', 'layer', kids);
  },
  secShape(Ls) {
    const L = Ls[0];
    const kind = this.fieldDD(Ls, 'kind', Object.entries(SHAPE_KINDS), 'Shape type', () => { for (const l of Ls) for (const n of layerPropNames(l)) if (!l.props[n]) l.props[n] = { v: deep(PD[n].def) }; UI.refreshAll(); });
    const rows = [this.prow('Type', [kind]), ...KIND_PROPS[L.kind].filter(n => !PD[n].hidden && !['radius', 'roundness', 'iroundness'].includes(n)).map(n => { const r = this.row(Ls, n); if (PD[n].tip) r.title = PD[n].tip; return r; })];
    if (L.kind === 'burst') rows.push(this.prow('Ray tips', [this.fieldDD(Ls, 'rayTip', [['flat', 'Flat'], ['round', 'Rounded'], ['point', 'Pointed']], 'Ray tips')]));
    if (L.kind === 'ellipse') rows.push(this.prow('Arc type', [dd(Object.entries(ARC_TYPES), L.arcType || 'slice', (v) => { for (const l of Ls) l.arcType = v; commit('Arc type'); UI.live(); View.request(); }, {})]));
    if (Ls.length === 1) rows.push(h('div', { style: 'padding:6px 0 0 40px;display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => runCmd('layer.toPath'), title: 'Make the outline editable node by node (the shape’s keyframes become path keyframes)' }, 'Object to Path')));
    rows.push(h('div', { class: 'unit', style: 'padding:6px 0 0 40px;line-height:1.4' }, BOX_SHAPES[L.kind] ? (roundable(L.kind) ? CORNER_HINT : 'Every setting here can be keyframed.') : L.kind === 'wave' ? 'Drag the ◆ handles on the canvas. Keyframe Phase 0 → 360° (×N) for a seamless loop, and Position Y to fill or drain.' : ['rect', 'polygon', 'star'].includes(L.kind) ? CORNER_HINT + (L.kind === 'rect' ? '' : ' ◆ handles change size.') : L.kind === 'ellipse' ? 'With the Ellipse or Node tool: drag the round knots for a pie or arc, the square ones for the radii.' : 'Drag the ◆ handles on the canvas.'));
    return this.section(SHAPE_KINDS[L.kind] + (Ls.length > 1 ? ` (${Ls.length})` : ''), 'shape', rows);
  },
  secPath(L) {
    const info = h('div', { class: 'unit', style: 'padding:2px 0 6px 40px' });
    this.updaters.push(() => { const v = evalProp(L, 'path', S.t); info.textContent = v.length ? v.map((s, i) => `${v.length > 1 ? 'Shape ' + (i + 1) + ': ' : ''}${s.p.length} nodes, ${s.c ? 'closed (filled)' : 'open (stroke only)'}`).join(' · ') : 'Empty'; });
    const edit = h('button', { class: 'btn sm primary', onclick: () => enterNodeEdit(L) }, 'Edit nodes (N)');
    const imp = h('button', { class: 'btn sm', onclick: () => importPathDialog(L) }, 'Paste SVG path…');
    return this.section('Path', 'path', [h('div', { class: 'prow' }, this.kd(L, 'path'), h('div', { class: 'pl' }, 'Path'), h('div', { class: 'pv', style: 'flex-wrap:wrap' }, edit)), info, h('div', { style: 'padding-left:40px;display:flex;gap:6px' }, imp),
      h('div', { class: 'unit', style: 'padding:8px 0 0 40px;line-height:1.45' }, 'Keyframing the Path animates every node. Adding or deleting nodes updates all keyframes so they stay matched.')]);
  },
  secText(Ls) {
    const L = Ls[0], multi = Ls.length > 1, kids: any[] = [];
    if (!multi) {
      // The same rich text box as on the canvas: select letters here and style them.
      const rich = new RichText({
        ...richOptions(() => L.id), id: 'textedit', key: L.id, placeholder: 'Text',
        set: (v, final) => { const l = layerById(L.id); if (!l) return; setLayerText(l, v.text, v.runs ?? null); View.request(); if (final) { commit('Edit text'); UI.refreshTimeline(); } },
        onKey: (e) => { if (e.key !== 'Escape') return false; e.preventDefault(); rich.el.blur(); return true; },
      });
      LetterStyle.panel = { id: L.id, rich };
      rich.onSel(() => this.update());
      const seen = () => JSON.stringify([L.text, L.runs, L.weight, L.italic, L.props.fill.v]);
      let last = seen();
      this.updaters.push(() => { const l = layerById(L.id); if (!l) return; const now = seen(); if (now !== last) { last = now; if (document.activeElement !== rich.el) rich.refresh(); } });
      kids.push(h('div', { style: 'padding:2px 0 6px' }, rich.el), h('div', { style: 'display:flex;gap:6px;margin-bottom:6px;flex-wrap:wrap' }, h('button', { class: 'btn sm', onclick: () => TextEdit.start(L) }, 'Edit on canvas'), h('button', { class: 'btn sm primary', onclick: () => textToShapesDialog(L) }, 'Text to shapes…')));
    }
    const fam = fontField({
      get: () => (new Set(Ls.map(l => l.font || SYSTEM_UI)).size > 1 ? null : L.font || SYSTEM_UI),
      set: (v) => { for (const l of Ls) { l.font = v; FontList.fitWeight(l); } commit('Font'); UI.refreshProps(); UI.live(); TextEdit.position(); View.request(); },
    });
    this.updaters.push(() => fam.sync());
    const wsel = this.fieldDD(Ls, 'weight', FontList.weightChoices(Ls), 'Font weight', () => { for (const l of Ls) l.weight = +l.weight; View.request(); Props.build(); });
    const letters = LetterStyle.controls(Ls, 'ibtn');
    this.updaters.push(letters.sync);
    const al = this.fieldDD(Ls, 'align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], 'Align');
    kids.push(this.prow('Font', [fam.el]), this.prow('Weight', [wsel]), this.prow('Style', letters.els), this.prow('Align', [al]), this.row(Ls, 'fontSize'), this.row(Ls, 'tracking'),
      this.prow('Line spacing', [numInput({ value: Math.round((L.lineHeight || 1.2) * 100), min: 50, max: 500, step: 1, dec: 0, width: 56, live: (v) => { for (const l of Ls) l.lineHeight = v / 100; TextEdit.position(); View.request(); }, onChange: (v) => { for (const l of Ls) l.lineHeight = v / 100; commit('Line spacing'); TextEdit.position(); View.request(); ControlBar.refresh(); } }), h('span', { class: 'unit' }, '%')]));
    const out = [this.section('Text', 'text', kids)];
    if (!multi) out.push(this.secTextAnim(L));
    return h('div', null, out);
  },
  secTextAnim(L) {
    const ta = L.textAnim, kids: any[] = [];
    const preset = dd([['', ta ? 'Apply a preset…' : 'Add an animator…'], ['typewriter', 'Typewriter'], ['fade', 'Fade in letters'], ['slide', 'Slide up letters'], ['pop', 'Pop in letters'], ['drop', 'Drop in letters'], ['wave', 'Wave (loop)'], ['spin', 'Spin in letters'], ['blank', 'Empty animator']], '', v => { if (v) { applyTextPreset(L, v); } });
    kids.push(h('div', { style: 'display:flex;gap:6px;align-items:center;margin:2px 0 6px' }, preset, ta ? h('button', { class: 'btn sm', onclick: () => { delete L.textAnim; for (const n of TEXT_ANIM) delete L.props[n]; commit('Remove text animator'); UI.refreshAll(); } }, 'Remove') : null));
    if (!ta) { kids.push(h('div', { class: 'unit', style: 'line-height:1.45' }, 'Animate the text one character at a time — typewriter, fade, slide, pop, wave… A range selects which letters are affected; keyframe the range to sweep across the text.')); return this.section('Text animator', 'textanim', kids); }
    const on = h('input', { type: 'checkbox', checked: ta.on !== false }); on.onchange = () => { ta.on = on.checked; commit('Text animator'); View.request(); };
    kids.push(this.prow('', [h('label', { class: 'chkl' }, on, 'Enabled')]),
      this.prow('Shape', [dd([['square', 'Square (on / off)'], ['smooth', 'Smooth'], ['soft', 'Soft leading edge'], ['ramp', 'Ramp'], ['bump', 'Bump (wave)']], ta.shape || 'square', v => { ta.shape = v; commit('Range shape'); View.request(); })]),
      this.prow('Order', [dd([['forward', 'Left to right'], ['reverse', 'Right to left'], ['random', 'Random']], ta.order || 'forward', v => { ta.order = v; commit('Range order'); View.request(); })]),
      this.prow('Letter easing', [dd([['linear', 'Linear'], ['easeIn', 'Ease in'], ['easeOut', 'Ease out'], ['easeInOut', 'Ease in-out'], ['overshoot', 'Overshoot (bounce past)'], ['anticipate', 'Anticipate (dip first)'], ['custom', 'Custom (ease high / low)']], ta.ease || 'linear', v => { ta.ease = v; commit('Letter easing'); Props.build(); View.request(); }, { title: 'How each letter moves as the range passes over it (like After Effects ease high / low)' })]),
      ta.ease === 'custom' ? this.prow('Ease low / high', [numInput({ value: ta.easeLow ?? 50, min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { ta.easeLow = v; View.request(); }, onChange: v => { ta.easeLow = v; commit('Ease low'); } }), numInput({ value: ta.easeHigh ?? 50, min: 0, max: 100, int: true, width: 46, dec: 0, live: v => { ta.easeHigh = v; View.request(); }, onChange: v => { ta.easeHigh = v; commit('Ease high'); } }), h('span', { class: 'unit' }, '%')]) : null,
      h('div', { class: 'unit', style: 'padding:6px 0 2px 40px' }, 'Range (which letters)'), this.row(L, 'taStart'), this.row(L, 'taEnd'), this.row(L, 'taOffset'),
      h('div', { class: 'unit', style: 'padding:6px 0 2px 40px' }, 'Applied to the selected letters'), this.row(L, 'taOpacity'), this.row(L, 'taPos'), this.row(L, 'taScale'), this.row(L, 'taRot'));
    return this.section('Text animator', 'textanim', kids);
  },
  secImage(L) {
    const a = Assets[L.asset];
    const fitB = h('button', { class: 'btn sm', onclick: () => { if (!a) return; const f = Math.min(P.w / a.w, P.h / a.h) * 100; setValue(L, 'scale', [Math.round(f * 100) / 100, Math.round(f * 100) / 100]); setValue(L, 'position', [P.w / 2, P.h / 2]); commit('Fit image'); UI.live(); } }, 'Fit to canvas');
    const rep = h('button', { class: 'btn sm', onclick: () => { void importFiles('Replace the image', KINDS.pictures, L.id); } }, 'Replace…');
    return this.section('Image', 'image', [h('div', { class: 'unit', style: 'padding:2px 0 6px' }, a ? `${a.name} · ${a.w} × ${a.h}px` : 'Missing image'), h('div', { style: 'display:flex;gap:6px' }, fitB, rep)]);
  },
  secModel(Ls) {
    const L = Ls[0], a = Assets[L.asset], info = a?.model;
    const looks = this.fieldDD(Ls, 'look', [['original', 'Its own materials'], ['clay', 'Clay'], ['toon', 'Toon']], 'Materials');
    const flat = h('input', { type: 'checkbox', checked: !!L.flat });
    flat.onchange = () => { for (const l of Ls) l.flat = flat.checked; commit('Flat shading'); View.request(); };
    const row = (n) => { const r = this.anyRow(Ls, n); if (PD[n].tip) r.title = PD[n].tip; return r; };
    const face = h('button', { class: 'btn sm', title: 'Turn the model back to face the front', onclick: () => { for (const l of Ls) for (const n of ['rotX', 'rotY', 'rotation']) setValue(l, n, 0); commit('Face front'); UI.live(); } }, 'Face front');
    const rep = h('button', { class: 'btn sm', title: 'Pick another model (and its textures); the animation stays', onclick: () => { void importFiles('Replace the 3D model', KINDS.models, L.id); } }, 'Replace…');
    return this.section('3D model', 'model', [
      h('div', { class: 'unit', style: 'padding:2px 0 6px;line-height:1.45' }, info ? `${a.name} · ${info.triangles.toLocaleString('en-US')} triangles · ${info.textures} texture${info.textures === 1 ? '' : 's'}` : 'The model could not be read'),
      info?.missing.length ? h('div', { class: 'unit', style: 'padding:0 0 6px;line-height:1.45;color:#f2b234' }, `Missing: ${info.missing.join(', ')} (pick them together with the model)`) : null,
      row('modelSize'), row('fov'), this.prow('Materials', [looks]),
      Ls.some(l => l.look === 'clay') ? row('clayColor') : null,
      this.prow('Flat shading', [flat]),
      row('lightYaw'), row('lightPitch'), row('light'), row('ambient'), row('lightColor'),
      Ls.length === 1 ? h('div', { style: 'display:flex;gap:6px;padding-top:6px' }, face, rep) : null,
    ]);
  },
  secStroke(Ls) {
    const L = Ls[0], isShape = Ls.every(l => l.type !== 'text');
    const over = h('input', { type: 'checkbox', checked: L.strokeOver !== false }); over.onchange = () => { for (const l of Ls) l.strokeOver = over.checked; commit('Stroke order'); View.request(); };
    const kids = [...this.paintRows(Ls, 'stroke'), this.row(Ls, 'strokeWidth'),
      isShape ? this.prow('Position', [this.fieldDD(Ls, 'strokeAlign', [['', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']], 'Stroke position')]) : null,
      this.prow('Corners', [this.fieldDD(Ls, 'join', [['round', 'Round'], ['miter', 'Sharp (miter)'], ['bevel', 'Bevel']], 'Line join')]),
      L.join === 'miter' ? this.prow('Miter limit', [this.fieldNum(Ls, 'miter', 4, 'Miter limit', { min: 1, max: 100 })]) : null,
      isShape ? this.prow('Ends', [this.fieldDD(Ls, 'cap', [['round', 'Round'], ['butt', 'Flat'], ['square', 'Square']], 'Line cap')]) : null,
      this.prow('Dashes', [this.dashInput(Ls.map(l => l.dash || []), d => { for (const l of Ls) { if (d.length) l.dash = d; else delete l.dash; } })]),
      Ls.some(l => (l.dash || []).length) ? this.row(Ls, 'dashOffset') : null,
    ];
    if (Ls.some(l => l.type === 'path' || (l.type === 'shape' && l.kind === 'spiral'))) {
      const opts = [['', 'None'], ...ARROW_TYPES];
      for (const [key, label] of [['arrowStart', 'Start head'], ['arrowEnd', 'End head']]) {
        const vals = new Set(Ls.map(l => arrowType(l[key]) || '')), mixed = vals.size > 1, cur = mixed ? MIXED : [...vals][0];
        const sel = dd([...(mixed ? [[MIXED, '— mixed —']] : []), ...opts], cur, v => { if (v === MIXED) return; if (v === 'image') { pickAssetFor(a => { for (const l of Ls) { l[key] = 'image'; l[key + 'Img'] = a; } commit(label); Props.build(); View.request(); }); return; } for (const l of Ls) l[key] = v || false; commit(label); Props.build(); View.request(); });
        const row = [sel]; if (cur === 'image') { const a = Assets[Ls[0][key + 'Img']]; const th = h('div', { class: 'ptthumb', title: a ? a.name + ' — click to change' : 'Choose an image', style: 'cursor:pointer' + (a ? `;background-image:url(${a.data})` : '') }); th.onclick = () => pickAssetFor(id => { for (const l of Ls) l[key + 'Img'] = id; commit(label); Props.build(); View.request(); }); row.push(th); }
        kids.push(this.prow(label, row));
        if (cur && cur !== MIXED) {
          const ok = key + 'Opt', get = k2 => ((Ls[0][ok] || {})[k2] ?? (k2 === 'o' ? 0 : 100));
          const setO = (k2, v, done?: any) => { for (const l of Ls) { l[ok] = Object.assign({ l: 100, w: 100, o: 0 }, l[ok] || {}, { [k2]: v }); } View.request(); if (done) commit(label + ' shape'); };
          const ni = (k2, o2) => numInput(Object.assign({ value: get(k2), width: 46, dec: 0, live: v => setO(k2, v), onChange: v => setO(k2, v, true) }, o2));
          kids.push(h('div', { class: 'modrow' }, h('span', { class: 'unit', title: 'Length and width of the head, in % (100 = automatic size from the stroke width)' }, 'Length'), ni('l', { min: 5, max: 2000 }), h('span', { class: 'unit' }, 'Width'), ni('w', { min: 5, max: 2000 }), h('span', { class: 'unit' }, '%')), h('div', { class: 'modrow' }, h('span', { class: 'unit', title: 'Move the head along the line: + pushes it past the end, − pulls it back onto the line' }, 'Offset'), ni('o', { min: -500, max: 500, dec: 1 }), h('span', { class: 'unit' }, 'px from the line end')));
        }
      }
      if (Ls.some(l => arrowType(l.arrowStart) || arrowType(l.arrowEnd))) kids.push(this.prow('Overall size', [numInput({ value: (Ls[0].arrowSize || 1) * 100, min: 10, max: 1000, width: 56, dec: 0, live: v => { for (const l of Ls) l.arrowSize = v / 100; View.request(); }, onChange: v => { for (const l of Ls) l.arrowSize = v / 100; commit('Arrow size'); View.request(); } }), h('span', { class: 'unit' }, '%')]));
    }
    kids.push(h('div', { class: 'prow' }, h('span'), h('div', { class: 'pl' }, ''), h('div', { class: 'pv' }, h('label', { class: 'chkl' }, over, 'Stroke above fill'))));
    if (isShape) kids.push(h('div', { class: 'unit', style: 'padding:8px 0 2px 40px' }, 'Trim paths — animate these for spinners & progress rings'), this.row(Ls, 'trimStart', 'Start'), this.row(Ls, 'trimEnd', 'End'), this.row(Ls, 'trimOffset', 'Offset'));
    kids.push(...paintFxRows(Ls, 'stroke'), ...this.extraPaints(Ls, 'stroke'));
    return this.section('Stroke', 'stroke', kids, this.addPaintButton(Ls, 'stroke'));
  },
  secPaint(Ls, name, title) { return this.section(title, name, [...this.paintRows(Ls, name), ...paintFxRows(Ls, name), ...this.extraPaints(Ls, name)], this.addPaintButton(Ls, name)); },
  /** A number kept on the layer itself (not animated), shared by the selection. */
  fieldNum(Ls, key, def, label, o: any = {}) {
    const set = v => { for (const l of Ls) l[key] = v; View.request(); };
    return numInput({ value: Ls[0][key] ?? def, width: 56, ...o, live: set, onChange: v => { set(v); commit(label); } });
  },
  dashInput(values: number[][], set: (d: number[]) => void) {
    const texts = values.map(d => (d || []).join(' ')), mixed = new Set(texts).size > 1;
    const inp = h('input', { class: 'inp', style: 'flex:1;min-width:0', value: mixed ? '' : texts[0], placeholder: mixed ? '—' : 'Solid — e.g. 12 6', title: 'Dash and gap lengths in pixels, separated by spaces. Empty = a solid line.', spellcheck: 'false' });
    inp.onchange = () => { set(parseDash(inp.value)); commit('Dashes'); Props.build(); View.request(); };
    inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); };
    return inp;
  },
  addPaintButton(Ls, kind) {
    const label = kind === 'fill' ? 'Add another fill' : 'Add another stroke';
    const b = h('button', { class: 'btn sm', title: label + ' on top', onclick: e => { e.stopPropagation(); for (const l of Ls) addPaint(l, kind); commit(label); UI.refreshAll(); View.request(); } }, '+ ' + (kind === 'fill' ? 'Fill' : 'Stroke'));
    return h('span', { class: 'act' }, b);
  },
  /** The extra fills or strokes, each with its own header (show/hide, order, remove) and settings. */
  extraPaints(Ls, kind) {
    const ids = l => extras(l, kind).map(x => x.id).join();
    if (Ls.some(l => ids(l) !== ids(Ls[0]))) return [h('div', { class: 'unit', style: 'padding:8px 0 2px 40px;line-height:1.4' }, `The selected layers have different extra ${kind}s — select one layer to edit them.`)];
    const L = Ls[0], out: any[] = [], word = kind === 'fill' ? 'Fill' : 'Stroke';
    const redo = label => { commit(label); UI.refreshAll(); View.request(); };
    const each = (id, fn) => { for (const l of Ls) fn(extras(l, kind).find(x => x.id === id), l); };
    const mini = (ic, title, run) => { const b = h('div', { class: 'ibtn', title, html: icon(ic, 12) }); b.onclick = run; return b; };
    for (const x of extras(L, kind)) {
      out.push(h('div', { class: 'paintx' + (x.hidden ? ' off' : '') }, h('b', null, `${word} ${x.id}`),
        mini(x.hidden ? 'eyeOff' : 'eye', x.hidden ? 'Show' : 'Hide', () => { const v = !x.hidden; each(x.id, e => { e.hidden = v; }); redo(`${v ? 'Hide' : 'Show'} ${word.toLowerCase()}`); }),
        mini('mfChevronUp', 'Draw it higher', () => { for (const l of Ls) movePaint(l, kind, x.id, 1); redo(`Reorder ${word.toLowerCase()}s`); }),
        mini('chevronDown', 'Draw it lower', () => { for (const l of Ls) movePaint(l, kind, x.id, -1); redo(`Reorder ${word.toLowerCase()}s`); }),
        mini('x', `Remove this ${word.toLowerCase()}`, () => { for (const l of Ls) removePaint(l, kind, x.id); redo(`Remove ${word.toLowerCase()}`); })));
      out.push(...this.paintRows(Ls, paintProp(kind, x.id)));
      if (kind === 'stroke') {
        const opt = (key, label, opts) => {
          const vals = new Set(Ls.map(l => String(extras(l, kind).find(e => e.id === x.id)?.[key] ?? ''))), mixed = vals.size > 1;
          return this.prow(label, [dd([...(mixed ? [[MIXED, '— mixed —']] : []), ['', 'Same as main'], ...opts], mixed ? MIXED : [...vals][0], v => { if (v === MIXED) return; each(x.id, e => { if (v === '') delete e[key]; else e[key] = key === 'under' ? v === '1' : v; }); redo(label); })]);
        };
        const under = Ls.map(l => extras(l, kind).find(e => e.id === x.id));
        out.push(this.row(Ls, widthProp(x.id), 'Width'),
          Ls.every(l => l.type !== 'text') ? opt('align', 'Position', [['center', 'Center'], ['inside', 'Inside'], ['outside', 'Outside']]) : null,
          opt('join', 'Corners', [['round', 'Round'], ['miter', 'Sharp (miter)'], ['bevel', 'Bevel']]),
          Ls.every(l => l.type !== 'text') ? opt('cap', 'Ends', [['round', 'Round'], ['butt', 'Flat'], ['square', 'Square']]) : null,
          this.prow('Dashes', [this.dashInput(under.map((e, i) => e?.dash ?? Ls[i].dash ?? []), d => each(x.id, e => { e.dash = d; }))]),
          this.prow('Order', [dd([['', 'Same as main'], ['0', 'Above the fill'], ['1', 'Below the fill']], x.under == null ? '' : x.under ? '1' : '0', v => { each(x.id, e => { if (v === '') delete e.under; else e.under = v === '1'; }); redo('Stroke order'); })]));
      }
      out.push(...paintFxRows(Ls, kind, x.id));
    }
    return out;
  },
  paintRows(Ls, name) {
    Ls = [].concat(Ls); const L = Ls[0];
    const cur = () => deep(evalProp(L, name, S.t));
    const live = v => { for (const l of Ls) setValue(l, name, deep(v)); UI.live(); };
    const done = () => commit(PD[name].label);
    const head = h('div', { class: 'pv' });
    const body = h('div', { style: 'padding-left:40px' });
    const isGrad = t => ['linear', 'radial', 'angular', 'diamond'].includes(t);
    const rebuildBody = () => {
      const v = cur(); body.innerHTML = ''; head.innerHTML = '';
      // A fill of VectorForge's own kind (pattern, picture…) is listed while it is one; picking another kind replaces it.
      const own = v.type === 'vf' ? [['vf', vfPaintName(v.vf)]] : [];
      head.append(dd([['none', 'None'], ['solid', 'Solid color'], ['linear', 'Linear gradient'], ['radial', 'Radial gradient'], ['angular', 'Angular gradient'], ['diamond', 'Diamond gradient'], ...own], v.type, t => { const n = cur(); if (t === 'vf') return; if (n.type === 'vf') { delete n.vf; n.stops = [[0, n.color.slice()], [1, [0, 0, 0, 1]]]; } if (isGrad(t) && !isGrad(n.type)) { if (!n.stops || n.stops.length < 2) n.stops = [[0, n.color], [1, [0, 0, 0, 1]]]; else n.stops[0][1] = n.color.slice(); } n.type = t; live(n); done(); rebuildBody(); }));
      if (v.type === 'solid') {
        const sw = h('div', { class: 'cswatch' }, h('i', { style: `background:${css(v.color)}` }));
        sw.onclick = () => pickColor(cur().color, c => { const n = cur(); n.color = c; live(n); sw.firstChild.style.background = css(c); }, () => { done(); rebuildBody(); });
        const hex = h('input', { class: 'inp', value: rgba2hex(v.color), style: 'width:72px' });
        hex.onchange = () => { const s = hex.value.trim().replace('#', ''); if (/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) { const n = cur(), c = hex2rgba(s); n.color = [c[0], c[1], c[2], n.color[3]]; live(n); done(); rebuildBody(); } };
        const al = numInput({ value: Math.round(v.color[3] * 100), min: 0, max: 100, width: 44, dec: 0, live: a => { const n = cur(); n.color[3] = a / 100; live(n); }, onChange: a => { const n = cur(); n.color[3] = a / 100; live(n); done(); rebuildBody(); } });
        body.append(h('div', { style: 'display:flex;gap:6px;align-items:center;margin:4px 0' }, sw, hex, al, h('span', { class: 'unit' }, '%')));
      }
      if (v.type === 'vf') body.append(...vfPaintBody(v, (vf, finished) => { const n = cur(); n.vf = vf; live(n); if (finished) done(); }));
      else if (v.type !== 'none') {
        const pre = dd([['', 'Gradient presets…'], ...Object.keys(GRADIENT_PRESETS).map(k => [k, k])], '', k => { if (!k) return; const n = cur(); n.stops = presetStops(k); delete n.vf; if (!isGrad(n.type)) { n.type = 'linear'; n.color = n.stops[0][1].slice(); } live(n); done(); rebuildBody(); }, { style: 'margin:2px 0 6px' });
        body.append(pre);
      }
      if (isGrad(v.type)) {
        body.append(gradientBar({ stops: () => cur().stops, live: s => { const n = cur(); n.stops = s.map(x => [x[0], x[1].slice()]); live(n); }, done: () => { done(); rebuildBody(); } }));
        if (v.type !== 'radial') {
          const ang = numInput({ value: Math.round(v.angle), width: 50, title: 'Angle', live: a => { const n = cur(); setGradAngle(n, a); live(n); }, onChange: a => { const n = cur(); setGradAngle(n, a); live(n); done(); rebuildBody(); } });
          const quick = dd([['', 'Direction…'], [0, '↑ Up'], [90, '→ Right'], [180, '↓ Down'], [270, '← Left'], [45, '↗ Up-right'], [135, '↘ Down-right']], '', a => { if (a === '') return; const n = cur(); setGradAngle(n, +a); live(n); done(); rebuildBody(); });
          body.append(h('div', { style: 'display:flex;gap:6px;align-items:center;margin-bottom:4px' }, h('span', { class: 'unit' }, v.type === 'linear' ? 'Angle' : 'Rotate'), ang, h('span', { class: 'unit' }, '°'), quick));
          ang.style.flex = 'none'; Object.assign(quick.style, { flex: '1 1 0', width: '0', minWidth: '0' });
        }
        v.stops.forEach((s, i) => {
          const sw = h('div', { class: 'cswatch', style: 'width:26px' }, h('i', { style: `background:${css(s[1])}` }));
          sw.onclick = () => pickColor(cur().stops[i][1], c => { const n = cur(); n.stops[i][1] = c; live(n); sw.firstChild.style.background = css(c); }, () => { done(); rebuildBody(); });
          const pos = numInput({ value: Math.round(s[0] * 100), min: 0, max: 100, width: 46, dec: 0, live: p => { const n = cur(); n.stops[i][0] = p / 100; live(n); }, onChange: p => { const n = cur(); n.stops[i][0] = p / 100; live(n); done(); rebuildBody(); } });
          const al = numInput({ value: Math.round(s[1][3] * 100), min: 0, max: 100, width: 42, dec: 0, live: a => { const n = cur(); n.stops[i][1][3] = a / 100; live(n); }, onChange: a => { const n = cur(); n.stops[i][1][3] = a / 100; live(n); done(); rebuildBody(); } });
          const del = h('div', { class: 'ibtn', style: 'width:20px;height:20px', title: 'Remove stop', html: icon('x', 11) });
          del.onclick = () => { const n = cur(); if (n.stops.length <= 2) return toast('A gradient needs at least 2 stops'); n.stops.splice(i, 1); live(n); done(); rebuildBody(); };
          body.append(h('div', { class: 'stoprow' }, sw, h('span', { class: 'unit' }, 'at'), pos, h('span', { class: 'unit' }, '%  α'), al, del));
        });
        body.append(h('div', { style: 'display:flex;gap:6px;margin-top:4px' },
          h('button', { class: 'btn sm', onclick: () => { const n = cur(); const s = [...n.stops].sort((a, b) => a[0] - b[0]); const a = s[s.length - 2], b = s[s.length - 1]; n.stops.push([(a[0] + b[0]) / 2, lerpColor(a[1], b[1], 0.5)]); live(n); done(); rebuildBody(); } }, '+ Stop'),
          h('button', { class: 'btn sm', onclick: () => { const n = cur(); n.stops = n.stops.map(s => [1 - s[0], s[1]]); live(n); done(); rebuildBody(); } }, 'Reverse')));
        body.append(h('div', { class: 'unit', style: 'margin-top:4px;line-height:1.4' }, 'Keyframed gradients blend smoothly when the stop count matches.'));
      }
    };
    rebuildBody();
    const row = h('div', { class: 'prow' }, this.kd(Ls, name), h('div', { class: 'pl' }, PD[name].label), head);
    let lastSig = '';
    this.updaters.push(() => { row.classList.toggle('mixed', this.mixedOf(Ls, name)); const v = evalProp(L, name, S.t), sg = JSON.stringify(v); if (sg !== lastSig && !numScrubbing && !gradDragging && !ColorPop.el) { lastSig = sg; if (!body.contains(document.activeElement) && !head.contains(document.activeElement)) rebuildBody(); } });
    return [row, body];
  },
};
