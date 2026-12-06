// The fill and stroke editor, as VectorForge's color selector: None and the four kinds along the top (Color,
// Gradient, Pattern, Image), then the kind's own settings.
//   Gradient offers every kind VectorForge has. Linear, radial, conic and diamond are MotionForge's own (keyframes
//   blend between them, the Gradient tool edits them on the canvas); reflected, mesh, freeform, aurora, diffusion,
//   repeating, stacked, hard-stop, duotone and grainy are VectorForge's, drawn by its code (src/vforge).
//   Pattern: VectorForge's presets in two colors, with their tiling settings. Image: a picture laid into the shape.
// Switching kinds keeps the colors (stops become color points and back), and each kind remembers its last paint
// while the panel is open, so trying another kind and coming back loses nothing.
import { setValue } from '../../anim/keyframes';
import { css, hex2rgba, lerpColor, rgba2hex } from '../../core/color';
import { commit } from '../../core/history';
import { evalProp } from '../../core/model/motion';
import { evalLayer } from '../../core/model/interp';
import { Assets } from '../../core/model/project';
import { PD } from '../../core/model/schema';
import { deep, h } from '../../core/util';
import { GRADIENT_PRESETS, presetStops } from '../../render/paint';
import { gradPoints, rawBounds } from '../../render/geometry';
import { S } from '../../state/app-state';
import { GRADIENT_KINDS, POINT_KINDS, kindOf } from '../../vforge/core/paint/gradx';
import { convertGradient, stopsOf } from '../../vforge/core/paint/gradconvert';
import { createMesh, meshColorAt } from '../../vforge/core/paint/mesh';
import { PATTERN_PRESETS, presetPattern } from '../../vforge/core/paint/patterns';
import { paintPreview } from '../../vforge/core/renderer/paint';
import { pickColor } from '../components/color-popup';
import { dd } from '../components/dropdown-field';
import { gradientBar } from '../components/gradient-bar';
import { numInput } from '../components/number-input';
import { toast } from '../components/toast';
import { icon } from '../icons';
import { UI } from '../ui';
import { pickAssetFor } from './asset-pickers';
import { setGradAngle } from './gradient';
import { vfPaintBody } from './vf-effects';

export type PaintMode = 'color' | 'gradient' | 'pattern' | 'image';
const MODES: [PaintMode, string, string][] = [['color', 'paintSolid', 'Color'], ['gradient', 'gradient', 'Gradient'], ['pattern', 'pattern', 'Pattern'], ['image', 'image', 'Image']];
/** Gradient kinds MotionForge draws itself, and its paint type for each. */
const NATIVE: Record<string, string> = { linear: 'linear', radial: 'radial', conic: 'angular', diamond: 'diamond' };
const NATIVE_TYPES = ['linear', 'radial', 'angular', 'diamond'];
/** Kinds whose line the Rotation box turns. */
const TURNS = new Set(['reflected', 'repeating', 'hardstop', 'duotone', 'grainy', 'stacked']);

export const paintMode = (p: any): PaintMode | null => !p || p.type === 'none' ? null : p.type === 'solid' ? 'color' : p.type === 'vf' ? (p.vf?.type === 'pattern' ? 'pattern' : p.vf?.type === 'image' ? 'image' : 'gradient') : 'gradient';
export const gradKind = (p: any): string => p.type === 'vf' ? kindOf(p.vf) ?? 'linear' : p.type === 'angular' ? 'conic' : p.type;

/* ---------- MotionForge's paints and VectorForge's ---------- */
const vfStops = (stops: any[]) => stops.map(([o, c]) => ({ offset: o, color: rgba2hex(c), alpha: c[3] ?? 1 }));
const mfStops = (stops: any[]): any[] => { const s = stops.map((x) => [x.offset, hex2rgba(x.color, x.alpha ?? 1)]); if (s.length < 2) s.push([1, (s[0]?.[1] ?? [128, 128, 128, 1]).slice()]); return s; };
/** The gradient stops a paint remembers (a solid color's, from its last gradient, start with its color). */
function stopsFor(p: any) {
  if (p.type === 'vf' && p.vf.type !== 'pattern' && p.vf.type !== 'image') return mfStops(stopsOf(p.vf));
  const s = p.stops && p.stops.length >= 2 ? deep(p.stops) : [[0, p.color.slice()], [1, [0, 0, 0, 1]]];
  if (!NATIVE_TYPES.includes(p.type)) s[0][1] = p.color.slice();
  return s;
}
/** A paint as VectorForge keeps it, in the layer's own units (`b`: the layer's box). */
function asVf(p: any, b: any): any {
  if (p.type === 'vf' && p.vf.type !== 'pattern' && p.vf.type !== 'image') return deep(p.vf);
  const stops = vfStops(stopsFor(p));
  if (!NATIVE_TYPES.includes(p.type)) return { type: 'linear', x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops };
  const { p0, p1 } = gradPoints(p, b);
  if (p.type === 'radial') return { type: 'radial', cx: p0[0], cy: p0[1], fx: p0[0], fy: p0[1], r: Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 50, stops };
  return { type: 'linear', x1: p0[0], y1: p0[1], x2: p1[0], y2: p1[1], stops, ...(p.type === 'angular' ? { kind: 'conic' } : {}) };
}
/** A VectorForge paint wrapped as a MotionForge one; its first color stays the paint's color (for Color mode). */
export function wrapVf(vf: any, base: any) {
  const grad = vf.type !== 'pattern' && vf.type !== 'image', stops = grad ? mfStops(stopsOf(vf)) : stopsFor(base);
  const color = grad ? stops[0][1].slice() : (base.color ?? [255, 255, 255, 1]).slice();
  return { ...deep(PD.fill.def), angle: base.angle ?? 90, type: 'vf', vf, color, stops };
}
/** The paint turned into a gradient kind, keeping its colors. */
export function toGradKind(cur: any, kind: string, b: any) {
  if (NATIVE[kind]) {
    const n = deep(cur), stops = stopsFor(cur);
    delete n.vf; n.type = NATIVE[kind]; n.stops = stops; n.color = stops[0][1].slice();
    if (n.angle == null) n.angle = 90;
    return n;
  }
  return wrapVf(convertGradient(asVf(cur, b), kind as any, b), cur);
}
/** A new pattern's color: the plain color it replaces, else white. */
const patternColor = (p: any) => (p.type === 'solid' ? rgba2hex(p.color) : '#ffffff');
const newPicture = (id: string) => ({ type: 'image', asset: id, name: Assets[id]?.name || 'Picture', mode: 'fill', crop: { x: 0, y: 0, w: 1, h: 1 }, fx: {}, scale: 100 });

/* ---------- small parts ---------- */
/** Mark a box so a rebuilt body can give the focus back to its new copy. */
const keyed = <T extends HTMLElement>(el: T, key: string) => { el.dataset.pe = key; return el; };
/** The preset whose stops these are (same colors at the same places), if any. */
function presetOf(stops: any[]) {
  const same = (a: any[], b: any[]) => a.length === b.length && a.every((x, i) => Math.abs(x[0] - b[i][0]) < 0.005 && x[1].every((c: number, j: number) => Math.abs(c - b[i][1][j]) < (j === 3 ? 0.01 : 1.5)));
  const s = [...stops].sort((a, b) => a[0] - b[0]);
  return Object.keys(GRADIENT_PRESETS).find((k) => same(s, presetStops(k)));
}
const swatch = (c: number[], title: string, onPick: () => void) => { const s = h('div', { class: 'cswatch', title }, h('i', { style: `background:${css(c)}` })); s.onclick = onPick; return s; };
const line = (...kids: any[]) => h('div', { style: 'display:flex;gap:6px;align-items:center;margin:4px 0;flex-wrap:wrap' }, kids.flat().filter(Boolean));
const lab = (t: string) => h('span', { class: 'unit' }, t);

/**
 * The editor of one paint property (`fill`, `stroke`, or an extra one) of the layers: the row with the kind buttons
 * and the body with the kind's settings. `props` is the Properties panel (keyframe diamond, mixed values, updaters).
 */
export function paintEditor(props: any, Ls: any[], name: string) {
  const L = Ls[0];
  const cur = () => deep(evalProp(L, name, S.t));
  const live = (v: any) => { for (const l of Ls) setValue(l, name, deep(v)); UI.live(); };
  const done = () => commit(PD[name].label);
  const head = h('div', { class: 'pv pe-modes' });
  const body = h('div', { class: 'pe-body', style: 'padding-left:40px' });
  const memory: Partial<Record<PaintMode, any>> = {};
  /** Image was picked but no picture yet: its tab stays open with the pictures to choose from. */
  let choosing = false;
  let stackLayer = 0;

  const bounds = () => {
    // The layer's own box (where gradients, patterns and pictures are laid), as the renderer uses it.
    let b: any = null; try { b = rawBounds(L, evalLayer(L, S.t)); } catch { b = null; }
    return b && b.w > 0 && b.h > 0 ? b : { x: -50, y: -50, w: 100, h: 100 };
  };
  const set = (v: any, finished = true) => { choosing = false; live(v); if (finished) { done(); rebuild(); } };

  const switchTo = (m: PaintMode | null) => {
    const p = cur(), now = paintMode(p);
    if (now) memory[now] = deep(p);
    if (m === null) { const n = deep(p); n.type = 'none'; set(n); return; }
    if (now === m) { choosing = false; rebuild(); return; }
    if (memory[m]) { set(deep(memory[m])); return; }
    if (m === 'color') { const n = deep(p); n.color = (n.color ?? [255, 255, 255, 1]).slice(); n.color[3] = n.color[3] || 1; delete n.vf; n.type = 'solid'; set(n); return; }
    if (m === 'gradient') { set(toGradKind(p.type === 'none' ? { ...p, type: 'solid' } : p, 'linear', bounds())); return; }
    if (m === 'pattern') { set(wrapVf(presetPattern('dots', patternColor(p), 'none'), p)); return; }
    // Image waits for a picture to be chosen.
    choosing = true; rebuild();
  };

  const modeBar = () => {
    head.innerHTML = '';
    const p = cur(), now = paintMode(p);
    const none = h('div', { class: 'pe-mode' + (p.type === 'none' ? ' on' : ''), title: 'None (no paint)', html: icon('none', 15) });
    if (choosing) none.classList.remove('on');
    none.onclick = () => switchTo(null);
    head.append(none, h('span', { class: 'pe-sep' }));
    for (const [m, ic, title] of MODES) {
      const b = h('div', { class: 'pe-mode' + ((choosing ? m === 'image' : p.type !== 'none' && now === m) ? ' on' : ''), title, html: icon(ic, 15) });
      b.onclick = () => switchTo(m);
      head.append(b);
    }
  };

  /* ---- Color ---- */
  const colorBody = (v: any) => {
    const sw = swatch(v.color, 'Color', () => pickColor(cur().color, (c) => { const n = cur(); n.color = c; live(n); (sw.firstChild as HTMLElement).style.background = css(c); }, () => { done(); rebuild(); }));
    const hex = h('input', { class: 'inp', value: rgba2hex(v.color), style: 'width:72px' }) as HTMLInputElement;
    hex.onkeydown = (e) => e.stopPropagation();
    hex.onchange = () => { const s = hex.value.trim().replace('#', ''); if (/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) { const n = cur(), c = hex2rgba(s); n.color = [c[0], c[1], c[2], n.color[3]]; set(n); } };
    const al = numInput({ value: Math.round(v.color[3] * 100), min: 0, max: 100, width: 44, dec: 0, live: (a) => { const n = cur(); n.color[3] = a / 100; live(n); }, onChange: (a) => { const n = cur(); n.color[3] = a / 100; set(n); } });
    body.append(line(sw, hex, al, lab('%')));
  };

  /* ---- Gradient ---- */
  const gradientBody = (v: any) => {
    const kind = gradKind(v);
    const kinds = keyed(dd(GRADIENT_KINDS.map((k) => [k.id, k.name + (NATIVE[k.id] ? '' : '  ·  VectorForge')]), kind, (k) => { if (k === kind) return; stackLayer = 0; set(toGradKind(cur(), k, bounds())); }, { title: GRADIENT_KINDS.find((k) => k.id === kind)?.hint ?? 'Gradient type', style: 'flex:1 1 0;min-width:0' }), 'kind');
    body.append(line(lab('Type'), kinds));
    if (v.type !== 'vf') nativeGradient(v); else specialGradient(v);
  };
  // The box shows the preset the stops are now (or its prompt when they are no preset), so picking one, or stepping
  // through them with the wheel or ↑ ↓, always shows where you are.
  const presets = (stops: any[], apply: (stops: any[]) => void) => keyed(dd([['__mixed', 'Gradient presets…'], ...Object.keys(GRADIENT_PRESETS).map((k) => [k, k])], presetOf(stops) ?? '__mixed', (k) => { if (GRADIENT_PRESETS[k]) apply(presetStops(k)); }, { style: 'margin:2px 0 6px' }), 'presets');

  // MotionForge's own kinds: stops with positions and opacities, an angle, presets, reverse.
  const nativeGradient = (v: any) => {
    body.append(presets(v.stops, (stops) => { const n = cur(); n.stops = stops; n.color = stops[0][1].slice(); set(n); }));
    body.append(gradientBar({ stops: () => cur().stops, live: (s) => { const n = cur(); n.stops = s.map((x) => [x[0], x[1].slice()]); live(n); }, done: () => { done(); rebuild(); } }));
    if (v.type !== 'radial') {
      const ang = numInput({ value: Math.round(v.angle), width: 50, title: 'Angle', live: (a) => { const n = cur(); setGradAngle(n, a); live(n); }, onChange: (a) => { const n = cur(); setGradAngle(n, a); set(n); } });
      const dirs = [0, 90, 180, 270, 45, 135], at = ((Math.round(v.angle) % 360) + 360) % 360;
      const quick = keyed(dd([['__mixed', 'Direction…'], [0, '↑ Up'], [90, '→ Right'], [180, '↓ Down'], [270, '← Left'], [45, '↗ Up-right'], [135, '↘ Down-right']], dirs.includes(at) ? at : '__mixed', (a) => { if (a === '__mixed') return; const n = cur(); setGradAngle(n, +a); set(n); }), 'dir');
      ang.style.flex = 'none'; Object.assign(quick.style, { flex: '1 1 0', width: '0', minWidth: '0' });
      body.append(h('div', { style: 'display:flex;gap:6px;align-items:center;margin-bottom:4px' }, lab(v.type === 'linear' ? 'Angle' : 'Rotate'), ang, lab('°'), quick));
    }
    v.stops.forEach((s: any, i: number) => {
      const sw = swatch(s[1], 'Stop color', () => pickColor(cur().stops[i][1], (c) => { const n = cur(); n.stops[i][1] = c; live(n); (sw.firstChild as HTMLElement).style.background = css(c); }, () => { done(); rebuild(); }));
      sw.style.width = '26px';
      const pos = numInput({ value: Math.round(s[0] * 100), min: 0, max: 100, width: 46, dec: 0, live: (p) => { const n = cur(); n.stops[i][0] = p / 100; live(n); }, onChange: (p) => { const n = cur(); n.stops[i][0] = p / 100; set(n); } });
      const al = numInput({ value: Math.round(s[1][3] * 100), min: 0, max: 100, width: 42, dec: 0, live: (a) => { const n = cur(); n.stops[i][1][3] = a / 100; live(n); }, onChange: (a) => { const n = cur(); n.stops[i][1][3] = a / 100; set(n); } });
      const del = h('div', { class: 'ibtn', style: 'width:20px;height:20px', title: 'Remove stop', html: icon('x', 11) });
      del.onclick = () => { const n = cur(); if (n.stops.length <= 2) return toast('A gradient needs at least 2 stops'); n.stops.splice(i, 1); set(n); };
      body.append(h('div', { class: 'stoprow' }, sw, lab('at'), pos, lab('%  α'), al, del));
    });
    body.append(h('div', { style: 'display:flex;gap:6px;margin-top:4px' },
      h('button', { class: 'btn sm', onclick: () => { const n = cur(); const s = [...n.stops].sort((a, b) => a[0] - b[0]); const a = s[s.length - 2], b = s[s.length - 1]; n.stops.push([(a[0] + b[0]) / 2, lerpColor(a[1], b[1], 0.5)]); set(n); } }, '+ Stop'),
      h('button', { class: 'btn sm', onclick: () => { const n = cur(); n.stops = n.stops.map((s: any) => [1 - s[0], s[1]]); set(n); } }, 'Reverse')));
    body.append(h('div', { class: 'unit', style: 'margin-top:4px;line-height:1.4' }, 'Keyframed gradients blend smoothly when the stop count matches.'));
  };

  // VectorForge's kinds: the kind's own settings, its stops (line kinds) or color points, rotation and opacity.
  const specialGradient = (v: any) => {
    const putVf = (patch: any, finished: boolean) => { const n = cur(); n.vf = { ...n.vf, ...patch }; const w = wrapVf(n.vf, n); w.angle = n.angle; set(w, finished); };
    const vf = v.vf, kind = gradKind(v);
    const num = (label: string, val: number, o: any, apply: (x: number) => any) => [lab(label), numInput({ value: val, width: 52, dec: o.dec ?? 0, min: o.min, max: o.max, step: o.step, title: o.title ?? label, live: (x) => putVf(apply(x), false), onChange: (x) => putVf(apply(x), true) }), o.unit ? lab(o.unit) : null];
    const pct = (x: number) => Math.max(0, Math.min(100, x)) / 100;
    switch (kind) {
      case 'repeating': { const c = h('input', { type: 'checkbox', checked: !!vf.mirror }) as HTMLInputElement; c.onchange = () => putVf({ mirror: c.checked }, true); body.append(line(h('label', { class: 'check', title: 'Every other period runs backward, so the repeats join smoothly' }, c, ' Mirror (back and forth)'))); break; }
      case 'duotone': body.append(line(...num('Middle', Math.round((vf.mid ?? 0.5) * 100), { min: 0, max: 100, unit: '%', title: 'Where the two colors meet along the line' }, (x) => ({ mid: pct(x) })), ...num('Sharpness', Math.round((vf.sharp ?? 0.3) * 100), { min: 0, max: 100, unit: '%', title: '0: a long soft blend · 100: a hard edge' }, (x) => ({ sharp: pct(x) })))); break;
      case 'grainy': body.append(line(...num('Grain', Math.round((vf.grain ?? 0.18) * 100), { min: 0, max: 100, unit: '%' }, (x) => ({ grain: pct(x) })), h('button', { class: 'btn sm', title: 'Another grain pattern', onclick: () => putVf({ seed: 1 + Math.floor(Math.random() * 9999) }, true) }, 'Shuffle'))); break;
      case 'freeform': body.append(line(...num('Falloff', Math.round((vf.spread ?? 2.2) * 10) / 10, { min: 0.5, max: 8, step: 0.1, dec: 1, title: 'Low: colors spread far and blend broadly · high: each color holds around its point' }, (x) => ({ spread: Math.max(0.5, Math.min(8, x)) })))); break;
      case 'diffusion': {
        // Every glow's reach at once (each point keeps its own, scaled together).
        const pts = vf.pts ?? [], avg = pts.reduce((a: number, q: any) => a + (q.r ?? 0), 0) / Math.max(1, pts.length) || 1;
        body.append(line(...num('Reach', Math.round(avg), { min: 1, max: 5000, title: 'How far the glows reach' }, (x) => ({ pts: pts.map((q: any) => ({ ...q, r: Math.max(1, (q.r ?? avg) * x / avg) })) }))));
        break;
      }
      case 'aurora': body.append(line(...num('Waves', Math.round((vf.spread ?? 1) * 100), { min: 0, max: 300, unit: '%', title: 'How much the curtains wave' }, (x) => ({ spread: Math.max(0, Math.min(300, x)) / 100 })), h('button', { class: 'btn sm', title: 'Other waves', onclick: () => putVf({ seed: 1 + Math.floor(Math.random() * 999) }, true) }, 'Shuffle'))); break;
      case 'mesh': {
        // A new grid takes its colors from the old one under each new point.
        const regrid = (rows: number, cols: number) => { const m = createMesh(rows, cols, '#808080'); m.pts.forEach(([u, w], k) => { const c = meshColorAt(vf, u, w); m.colors[k] = c.color; m.alphas[k] = c.alpha; }); putVf({ ...m, opacity: vf.opacity }, true); };
        body.append(line(lab('Grid'), numInput({ value: vf.rows, min: 1, max: 8, int: true, dec: 0, width: 40, title: 'Rows', onChange: (x) => regrid(x, vf.cols) }), lab('×'), numInput({ value: vf.cols, min: 1, max: 8, int: true, dec: 0, width: 40, title: 'Columns', onChange: (x) => regrid(vf.rows, x) })));
        break;
      }
    }
    if (kind === 'stacked') {
      const n = vf.layers?.length ?? 0;
      if (stackLayer > n) stackLayer = 0;
      const tab = (i: number) => h('button', { class: 'btn sm' + (i === stackLayer ? ' primary' : ''), title: i ? `Layer ${i}` : 'The base gradient', onclick: () => { stackLayer = i; rebuild(); } }, i ? String(i) : 'Base');
      const add = h('button', { class: 'btn sm', title: 'Add a layer on top', onclick: () => { const b = bounds(); const layer = { x1: b.x + b.w / 2, y1: b.y, x2: b.x + b.w / 2, y2: b.y + b.h, stops: [{ offset: 0, color: '#ffffff', alpha: 0.6 }, { offset: 1, color: '#ffffff', alpha: 0 }] }; stackLayer = n + 1; putVf({ layers: [...(vf.layers ?? []), layer] }, true); } }, '+');
      const rem = stackLayer ? h('button', { class: 'btn sm', title: 'Remove this layer', onclick: () => { const k = stackLayer - 1; stackLayer = 0; putVf({ layers: vf.layers.filter((_: any, i: number) => i !== k) }, true); } }, '−') : null;
      body.append(line(lab('Layers'), ...Array.from({ length: n + 1 }, (_, i) => tab(i)), add, rem));
    }
    const pointKind = POINT_KINDS.has(kind as any) || kind === 'mesh';
    if (!pointKind) {
      // The stops of the base gradient, or of the chosen stacked layer.
      const lay = kind === 'stacked' && stackLayer ? stackLayer - 1 : -1;
      const getStops = () => mfStops(lay >= 0 ? cur().vf.layers[lay].stops : cur().vf.stops);
      const putStops = (s: any[], finished: boolean) => { const st = vfStops(s); if (lay >= 0) { const layers = deep(cur().vf.layers); layers[lay].stops = st; putVf({ layers }, finished); } else putVf({ stops: st }, finished); };
      body.append(presets(getStops(), (stops) => putStops(stops, true)));
      body.append(gradientBar({ stops: getStops, live: (s) => putStops(s, false), done: () => { done(); rebuild(); } }));
      if (TURNS.has(kind)) {
        // Turn the line around its middle.
        const g = lay >= 0 ? vf.layers[lay] : vf, mx = (g.x1 + g.x2) / 2, my = (g.y1 + g.y2) / 2, len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1) / 2 || 50;
        const a0 = Math.round(Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180 / Math.PI);
        const turn = (deg: number) => { const r = deg * Math.PI / 180, dx = Math.cos(r) * len, dy = Math.sin(r) * len, ln = { x1: mx - dx, y1: my - dy, x2: mx + dx, y2: my + dy }; if (lay >= 0) { const layers = deep(cur().vf.layers); Object.assign(layers[lay], ln); return { layers }; } return ln; };
        body.append(line(lab('Rotation'), numInput({ value: a0, width: 50, title: 'Turn the gradient around its middle', live: (x) => putVf(turn(x), false), onChange: (x) => putVf(turn(x), true) }), lab('°')));
      }
      body.append(line(lab('Opacity'), numInput({ value: Math.round((vf.opacity ?? 1) * 100), min: 0, max: 100, width: 46, dec: 0, live: (x) => putVf({ opacity: x / 100 }, false), onChange: (x) => putVf({ opacity: x / 100 }, true) }), lab('%')));
    } else body.append(...vfPaintBody(v, (nv, finished) => { const n = cur(); const w = wrapVf(nv, n); w.angle = n.angle; set(w, finished); }));
    body.append(h('div', { class: 'unit', style: 'margin-top:4px;line-height:1.4' }, 'Drawn by VectorForge’s code: it changes at keyframes rather than blending between them.'));
  };

  /* ---- Pattern ---- */
  const patternBody = (v: any) => {
    const vf = v.vf, pr = vf.preset;
    const grid = h('div', { class: 'pe-presets' });
    for (const p of PATTERN_PRESETS) {
      const b = h('div', { class: 'pe-preset' + (pr?.id === p.id ? ' on' : ''), title: p.name });
      b.style.background = paintPreview(presetPattern(p.id, '#d9d9d9', '#3a3a3a') as any);
      b.onclick = () => { const n = cur(); set(wrapVf(presetPattern(p.id, pr?.fg ?? patternColor(n), pr?.bg ?? 'none', n.vf), n)); };
      grid.append(b);
    }
    body.append(grid);
    if (pr) {
      const recolor = (k: 'fg' | 'bg', c: number[] | null, finished: boolean) => { const n = cur(), q = n.vf.preset; const nx = { ...q, [k]: c && c[3] > 0 ? rgba2hex(c) : 'none' }; const w = wrapVf(presetPattern(q.id, nx.fg, nx.bg, n.vf), n); set(w, finished); };
      const fg = hex2rgba(pr.fg), bg = pr.bg === 'none' ? null : hex2rgba(pr.bg);
      const fgS = swatch(fg, 'Pattern color', () => pickColor(fg, (c) => recolor('fg', c, false), () => { done(); rebuild(); }));
      const bgS = swatch(bg ?? [0, 0, 0, 0], 'Background', () => pickColor(bg ?? [0, 0, 0, 1], (c) => recolor('bg', c, false), () => { done(); rebuild(); }));
      const clear = h('input', { type: 'checkbox', checked: !bg, title: 'No background: the shape shows through between the tiles' }) as HTMLInputElement;
      clear.onchange = () => recolor('bg', clear.checked ? null : [58, 58, 58, 1], true);
      body.append(line(lab('Color'), fgS, lab('Background'), bgS, h('label', { class: 'check' }, clear, ' None')));
    }
    body.append(...vfPaintBody(v, (nv, finished) => { const n = cur(); set(wrapVf(nv, n), finished); }));
  };

  /* ---- Image ---- */
  const picks = (onPick: (id: string) => void, current?: string) => {
    const row = h('div', { class: 'pe-pics' });
    for (const id of Object.keys(Assets).filter((k) => Assets[k].img)) {
      const t = h('div', { class: 'ptthumb', title: Assets[id].name, style: `cursor:pointer;background-image:url(${Assets[id].data})${id === current ? ';box-shadow:0 0 0 1px var(--accent);border-color:var(--accent)' : ''}` });
      t.onclick = () => onPick(id);
      row.append(t);
    }
    row.append(h('button', { class: 'btn sm', onclick: () => pickAssetFor(onPick, 'Picture for the fill') }, 'Choose…'));
    return row;
  };
  const imageBody = (v: any) => {
    const usePic = (id: string) => { const n = cur(); const vf = n.type === 'vf' && n.vf.type === 'image' ? { ...n.vf, asset: id, name: Assets[id]?.name } : newPicture(id); set(wrapVf(vf, n)); };
    if (paintMode(v) !== 'image') {
      body.append(h('div', { class: 'unit', style: 'margin:4px 0;line-height:1.4' }, 'Pick a picture to lay into the shape:'), picks(usePic));
      return;
    }
    body.append(picks(usePic, v.vf.asset));
    const rows = vfPaintBody(v, (nv, finished) => { const n = cur(); set(wrapVf(nv, n), finished); });
    rows[0]?.querySelector?.('.ptthumb')?.remove(); // the pictures row above shows it
    body.append(...rows);
  };

  const rebuild = () => {
    // A box that was in use (a dropdown being stepped with the wheel) is in use again in the new body: rebuilding
    // must not take the focus away, or the next wheel step would scroll the panel instead.
    const a = document.activeElement as HTMLElement | null, focusKey = a && body.contains(a) ? (a.closest('[data-pe]') as HTMLElement | null)?.dataset.pe : undefined;
    try { build(); } finally { if (focusKey) (body.querySelector(`[data-pe="${focusKey}"] input`) as HTMLInputElement | null)?.focus({ preventScroll: true }); }
  };
  const build = () => {
    const v = cur(), now = paintMode(v);
    if (now === 'image') choosing = false;
    const shown = choosing ? 'image' : now;
    body.innerHTML = '';
    modeBar();
    if (v.type === 'none' && shown !== 'image') { body.append(h('div', { class: 'unit', style: 'margin:4px 0' }, 'No paint. Pick a kind above.')); return; }
    if (shown === 'image') imageBody(v);
    else if (now === 'color') colorBody(v);
    else if (now === 'gradient') gradientBody(v);
    else if (now === 'pattern') patternBody(v);
  };
  rebuild();
  return { head, body, rebuild };
}
