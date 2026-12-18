// The little pictures and animations of library items. Graphics are drawn from their own layers; animations, effects and
// styles are shown on a sample shape (text animations on sample text), which does what the item would do to a layer.
import { easedPairs } from '@forge/motion/render/paint';
import { cubicEase } from '@forge/motion/core/easing';
import { css } from '@forge/motion/core/color';
import { P, newLayer, newProject, setProject } from '@forge/motion/core/model/project';
import { deep, cx, mkCanvas } from '@forge/motion/core/util';
import type { LibItem } from '../io/library';
import { renderComp } from '@forge/motion/render/draw';
import { applyAnim, applyFx, applyItem, loadBundle } from './apply';

const SAMPLE = [240, 178, 70, 1];
const solid = (color: number[]) => ({ type: 'solid', color, stops: [[0, [255, 255, 255, 1]], [1, [0, 0, 0, 1]]], angle: 90 });
interface Scene { p: any; view: [number, number, number, number]; still: number; duration: number }
const scenes = new Map<string, Scene | Promise<unknown>>();

/** Run something with another composition in front. */
function inProject<T>(p: any, fn: () => T): T { const was = P; setProject(p); try { return fn(); } finally { setProject(was); } }

function sample(kind: 'shape' | 'text') {
  const L = kind === 'text' ? newLayer('text', { name: 'Sample', text: 'Text', weight: 800, align: 'center' }) : newLayer('shape', { name: 'Sample', kind: 'star' });
  L.props.position.v = [100, 100]; L.props.fill.v = solid(SAMPLE);
  if (kind === 'text') L.props.fontSize.v = 62; else { L.props.outer.v = 52; L.props.inner.v = 27; L.props.roundness.v = 7; L.props.iroundness.v = 4; }
  return L;
}
/** The part of the composition a graphic ever draws in, found from small pictures of several moments. */
function seenBox(p: any, box: number[]): [number, number, number, number] {
  const k = Math.min(1, 96 / Math.max(p.w, p.h)), W = Math.ceil(p.w * k * 2), H = Math.ceil(p.h * k * 2), c = mkCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true })!;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let i = 0; i < 6; i++) {
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
    for (const L of p.layers) void L;
    drawWide(x, p, p.duration * (i + 0.5) / 6, new DOMMatrix([k, 0, 0, k, W / 4, H / 4]));
    const d = x.getImageData(0, 0, W, H).data;
    for (let yy = 0, n = 3; yy < H; yy++) for (let xx = 0; xx < W; xx++, n += 4) if (d[n] > 10) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
  }
  if (x1 < 0) return [box[0], box[1], Math.max(1, box[2]), Math.max(1, box[3])];
  return [(x0 - W / 4) / k, (y0 - H / 4) / k, Math.max(1, (x1 - x0 + 1) / k), Math.max(1, (y1 - y0 + 1) / k)];
}
/** Draw a composition without cutting it off at its edges. */
function drawWide(x: CanvasRenderingContext2D, p: any, t: number, base: DOMMatrix) {
  const big = { ...p, w: 1e5, h: 1e5 };
  // Only the clip rectangle uses the size here; it starts at 0, so the drawing is moved into its middle.
  const off = 5e4; inProject({ ...big, layers: [{ ...WRAP, props: { ...WRAP.props, position: { v: [off, off] } } }, ...p.layers.map((l) => (l.parent ? l : { ...l, parent: WRAP.id }))] }, () => renderComp(x, t, base.translate(-off, -off), { noBg: true }));
}
const WRAP: any = { id: 'lib-wrap', name: '', type: 'null', kind: null, parent: null, visible: true, blend: 'normal', matte: null, props: { anchor: { v: [0, 0] }, position: { v: [0, 0] }, scale: { v: [100, 100] }, rotation: { v: 0 }, opacity: { v: 100 } } };

const SPIN_FX = new Set(['echo']);
function build(it: LibItem): Scene {
  if (it.kind === 'graphic') {
    const b = it.data!, p = newProject({ w: b.w, h: b.h, fps: b.fps, duration: Math.max(0.2, b.duration), layers: deep(b.layers) });
    const view = seenBox(p, b.box); let best = 0, most = -1; const c = mkCanvas(32, 32), x = c.getContext('2d', { willReadFrequently: true })!;
    // Its still picture is the moment with the most to see.
    for (let i = 0; i < 8; i++) { const t = p.duration * (i + 0.5) / 8; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 32, 32); const k = 32 / Math.max(view[2], view[3]); drawWide(x, p, t, new DOMMatrix([k, 0, 0, k, -view[0] * k, -view[1] * k])); const d = x.getImageData(0, 0, 32, 32).data; let s = 0; for (let n = 3; n < d.length; n += 4) s += d[n]; if (s > most * 1.02) { most = s; best = t; } }
    return { p, view, still: best, duration: p.duration };
  }
  const text = it.kind === 'text' || !!it.anim?.textAnim, L = sample(text ? 'text' : 'shape'), p = newProject({ w: 200, h: 200, fps: 30, duration: 2, layers: [L] });
  let still = 0, duration = 2;
  inProject(p, () => {
    if (it.kind === 'anim') {
      const a = it.anim!, loops = !!a.mods && !Object.keys(a.props).length; duration = p.duration = loops ? 2 : a.duration + 0.9;
      applyAnim(L, a, loops ? 0 : 0.15, false);
      still = loops ? 0.35 : 0.15 + a.duration * (/out/i.test(it.name) ? 0.35 : 0.5);
    } else if (it.kind === 'fx') {
      applyFx(L, it.fx!, 0); still = 0.6;
      // Something has to move for a trail or a blur to show; still looks sway a little so their light can be seen.
      if (Object.keys(it.fx!.fx).some((k) => SPIN_FX.has(k)) || it.fx!.mblur) { L.props.outer.v = 26; L.props.inner.v = 13; L.props.anchor.v = [0, 56]; L.mods = { rotation: [{ type: 'spin', rate: 360 }] }; duration = p.duration = 1; }
      else if (!['noise', 'displace'].some((k) => it.fx!.fx[k]) && !Object.values<any>(it.fx!.props).some((q) => q.k)) L.mods = { rotation: [{ type: 'pulse', freq: 0.5, amount: 14, phase: 0 }], scale: [{ type: 'pulse', freq: 1, amount: 6, phase: 0 }] };
      else { const ends = Object.values<any>(it.fx!.props).flatMap((q) => (q.k || []).map((k) => k.t)); if (ends.length) { duration = p.duration = Math.max(...ends) + 0.5; still = Math.max(...ends) * 0.42; } }
    } else applyItem(L, it, { t: 0 });
  });
  if (it.kind === 'text') L.props.fontSize.v = 72;
  return { p, view: [10, 10, 180, 180], still, duration };
}
/** The scene of an item (null while its pictures load). */
function sceneOf(it: LibItem): Scene | null {
  const key = it.id + ':' + (it.ver ?? 1), got = scenes.get(key);
  if (got && !(got instanceof Promise)) return got;
  if (got) return null;
  if (it.data && (Object.keys(it.data.assets || {}).length || it.data.fonts)) { scenes.set(key, loadBundle(it.data).then(() => scenes.set(key, build(it)))); return null; }
  const s = build(it); scenes.set(key, s); return s;
}
export const previewReady = (it: LibItem) => { const g = scenes.get(it.id + ':' + (it.ver ?? 1)); return g instanceof Promise ? g : Promise.resolve(); };
/** Does the item have something to play? */
export const plays = (it: LibItem) => it.kind === 'anim' || it.kind === 'fx' || it.kind === 'ease' || (it.kind === 'graphic' && !!sceneOf(it) && (sceneOf(it) as Scene).p.layers.some((L) => L.type === 'particles' || L.mods || L.fx?.noise || L.fx?.displace || Object.values<any>(L.props).some((q) => q.k?.length > 1)));

/** Draw an item into a square canvas: at `t` seconds into its (repeating) preview, or its still picture. */
export function drawPreview(c: HTMLCanvasElement, it: LibItem, t: number | null, ink = '#ddd', accent = '#f2b134') {
  const x = cx(c), W = c.width, H = c.height;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
  if (it.kind === 'color') { const p = it.paint; if (p.type === 'solid') x.fillStyle = css(p.color); else { const g = x.createLinearGradient(0, 0, W, 0); for (const [o, q] of easedPairs(p.stops, p.smooth)) g.addColorStop(Math.min(1, Math.max(0, o)), css(q)); x.fillStyle = g; } x.fillRect(0, 0, W, H); return true; }
  if (it.kind === 'ease') {
    const u = t == null ? null : Math.min(1, (t % 1.7) / 1.2), pad = W * 0.16, X = (v) => pad + v * (W - 2 * pad - W * 0.1), ys = Array.from({ length: 61 }, (_, i) => (it.ease === 'hold' ? +(i === 60) : cubicEase(it.ease, i / 60))), lo = Math.min(0, ...ys), hi = Math.max(1, ...ys), Y = (v) => H - pad - ((v - lo) / (hi - lo)) * (H - 2 * pad);
    x.strokeStyle = ink; x.lineWidth = W / 28; x.lineJoin = x.lineCap = 'round'; x.beginPath(); ys.forEach((v, i) => (i ? x.lineTo(X(i / 60), Y(v)) : x.moveTo(X(0), Y(v)))); x.stroke();
    if (u != null) { const v = it.ease === 'hold' ? +(u >= 1) : cubicEase(it.ease, u); x.fillStyle = accent; for (const px of [X(u), W - pad * 0.6]) { x.beginPath(); x.arc(px, Y(v), W / 17, 0, 7); x.fill(); } }
    return true;
  }
  const s = sceneOf(it); if (!s) return false;
  const [vx, vy, vw, vh] = s.view, k = Math.min(W / vw, H / vh) * (it.kind === 'graphic' ? 0.9 : 1), at = t == null ? s.still : Math.floor((t % s.duration) * 30) / 30;
  drawWide(x, s.p, at, new DOMMatrix([k, 0, 0, k, W / 2 - (vx + vw / 2) * k, H / 2 - (vy + vh / 2) * k]));
  return true;
}
