import { toggleKey } from '../../anim/keyframes';
import { commit } from '../../core/history';
import { evalLayer, keyAt } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { PD } from '@forge/motion/core/model/schema';
import { fmtNum } from '@forge/motion/core/util';
import { layerBounds } from '@forge/motion/render/geometry';
import { EPS, S, snapT } from '../../state/app-state';
import { Prefs } from '../../state/prefs';
import { UI } from '../ui';


/* drag across keyframe diamonds to set them all to the state of the first one */
export const KdPaint = {
  st: null,
  bind(el, has, set) {
    el.addEventListener('pointerdown', e => { if (e.button !== 0) return; e.preventDefault(); const state = !has(); set(state); this.st = { state, n: 1 }; UI.live(); const up = () => { removeEventListener('pointerup', up); if (this.st) { commit(this.st.n > 1 ? 'Keyframes' : 'Keyframe'); this.st = null; UI.live(); } }; addEventListener('pointerup', up); });
    el.addEventListener('pointerenter', e => { if (!this.st || !(e.buttons & 1)) return; if (has() !== this.st.state) { set(this.st.state); this.st.n++; UI.live(); } });
  },
};
export function keyState(L, name) { return !!keyAt(L, name, snapT(S.t), EPS()); }
export function setKeyState(L, name, on) { if (keyState(L, name) !== on) toggleKey(L, name); }
export const MIXED = '__mixed';
/* normalized (0–1) display units, like DaVinci Resolve. Values are stored in pixels / percent. */
export const NORM: Record<string, { c: (i: any, v: any, L?: any) => any; f: (i: any, u: any, L?: any) => any }> = {
  position: { c: (i, v) => v / (i ? P.h : P.w), f: (i, u) => u * (i ? P.h : P.w) },
  anchor: { c: (i, v, L) => { const b = layerBounds(L, evalLayer(L, S.t)), o = i ? b.y : b.x, w = (i ? b.h : b.w) || 1; return (v - o) / w; }, f: (i, u, L) => { const b = layerBounds(L, evalLayer(L, S.t)), o = i ? b.y : b.x, w = (i ? b.h : b.w) || 1; return o + u * w; } },
  scale: { c: (i, v) => v / 100, f: (i, u) => u * 100 },
  opacity: { c: (i, v) => v / 100, f: (i, u) => u * 100 },
  trimStart: { c: (i, v) => v / 100, f: (i, u) => u * 100 }, trimEnd: { c: (i, v) => v / 100, f: (i, u) => u * 100 },
  size: { c: (i, v) => v / (i ? P.h : P.w), f: (i, u) => u * (i ? P.h : P.w) },
  shOffset: { c: (i, v) => v / (i ? P.h : P.w), f: (i, u) => u * (i ? P.h : P.w) }, repOffset: { c: (i, v) => v / (i ? P.h : P.w), f: (i, u) => u * (i ? P.h : P.w) },
  taPos: { c: (i, v) => v / (i ? P.h : P.w), f: (i, u) => u * (i ? P.h : P.w) },
  taOpacity: { c: (i, v) => v / 100, f: (i, u) => u * 100 }, taScale: { c: (i, v) => v / 100, f: (i, u) => u * 100 },
};
/* lengths as a fraction of the canvas (width, or height for vertical measures) */
for (const n of ['radius', 'outer', 'inner', 'roundness', 'iroundness', 'strokeWidth', 'width', 'amplitude', 'wavelength', 'glowSize', 'iglowSize', 'shBlur', 'blurAmt', 'repRadius', 'ptSize', 'ptSizeEnd', 'ptEmit']) NORM[n] = { c: (i, v) => v / P.w, f: (i, u) => u * P.w };
for (const n of ['depth', 'fontSize']) NORM[n] = { c: (i, v) => v / P.h, f: (i, u) => u * P.h };
/** Extra strokes' widths (strokeWidth2…) read like the main width. */
export const normFor = (name: string) => NORM[name] || (/^(strokeWidth|trimStart|trimEnd)\d+$/.test(name) ? NORM[name.replace(/\d+$/, '')] : undefined);
export const normOn = name => Prefs.units !== 'px' && !!normFor(name);
export function dispVal(L, name, v, i = 0) { return normOn(name) ? normFor(name).c(i, v, L) : v; }
export function fmtProp(L, name, v) { const d = PD[name]; if (d.type === 'num') return normOn(name) ? fmtNum(dispVal(L, name, v), 3) : fmtNum(v, 1) + (d.unit || ''); if (d.type === 'vec2') return normOn(name) ? fmtNum(dispVal(L, name, v[0], 0), 3) + ', ' + fmtNum(dispVal(L, name, v[1], 1), 3) : fmtNum(v[0], 0) + ', ' + fmtNum(v[1], 0); return ''; }
export const sig = v => JSON.stringify(v);
