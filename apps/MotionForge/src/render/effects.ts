import { css } from '../core/color';
import { clamp, cx, lerp, scratch } from '../core/util';
import { drawLayerContent } from './draw';
import { drawHalftone, hardMask, HALFTONE_DEFAULT } from '../vforge/core/paint/halftone';
import { GL_FX, glEffects } from './glfx';
import { layerWorld } from './geometry';
import { FX_DEFS, PT_PROPS, REP_PROPS, extraPropNames } from '../core/model/layer-extras';

export { FX_DEFS, PT_PROPS, REP_PROPS, extraPropNames };


export function fxActive(L) { if (!L.fx) return false; for (const k in FX_DEFS) if (k !== 'echo' && L.fx[k] && !(L.fxOff && L.fxOff[k])) return true; return false; }
/* ---- repeater: draws the layer several times with an extra local transform per copy ---- */
export function drawLayerBody(ctx, L, ev, t) {
  if (!(L.rep && L.rep.on) || L.type === 'null') return drawLayerContent(ctx, L, ev, t);
  const n = Math.max(1, Math.round(ev.repCount || 1)), mode = L.rep.mode || 'linear', a = ev.anchor;
  const mats: any[] = [];
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0, m = new DOMMatrix();
    if (mode === 'radial') {
      const full = ev.repArc >= 359.999, step = n > 1 ? ev.repArc / (full ? n : n - 1) : 0, c = [a[0], a[1] + ev.repRadius];
      m.translateSelf(c[0], c[1]).rotateSelf(step * i).translateSelf(-c[0], -c[1]);
    } else if (mode === 'grid') {
      const cols = Math.max(1, Math.round(L.rep.cols || 4)); m.translateSelf((i % cols) * ev.repOffset[0], Math.floor(i / cols) * ev.repOffset[1]);
    } else m.translateSelf(ev.repOffset[0] * i, ev.repOffset[1] * i);
    const sc = lerp(1, ev.repScale / 100, u);
    m.translateSelf(a[0], a[1]).rotateSelf(ev.repRot * i).scaleSelf(sc, sc).translateSelf(-a[0], -a[1]);
    mats.push([m, lerp(1, ev.repFade / 100, u)]);
  }
  const order = L.rep.order === 'above' ? mats : [...mats].reverse();
  for (const [m, o] of order) drawLayerContent(ctx, L, ev, t, m, o);
}
/** A canvas filter for a blur of `x` by `y` pixels (an SVG filter when the two differ, as in VectorForge). */
function blurFilter(x: number, y: number) {
  if (Math.max(x, y) <= 0.05) return 'none';
  if (Math.abs(x - y) < 0.05) return `blur(${x}px)`;
  const id = `mfblur-${x.toFixed(1)}-${y.toFixed(1)}`.replace(/\./g, '_');
  return svgFilter(id, `<feGaussianBlur stdDeviation="${x.toFixed(2)} ${y.toFixed(2)}"/>`);
}
/** A canvas filter that turns brightness into opacity. */
export const lumaFilter = () => svgFilter('mfluma', '<feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .2126 .7152 .0722 0 0"/>');
function svgFilter(id: string, inner: string) {
  if (!document.getElementById(id)) {
    let host: Element | null = document.getElementById('mf-filters');
    if (!host) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'mf-filters'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
      document.body.append(svg); host = svg;
    }
    if (host.childElementCount > 200) host.innerHTML = '';
    host.insertAdjacentHTML('beforeend', `<filter id="${id}" color-interpolation-filters="sRGB" x="-50%" y="-50%" width="200%" height="200%">${inner}</filter>`);
  }
  return `url(#${id})`;
}
/** The layer as printed dots, clipped to its own shape (VectorForge's Color Halftone). `R`: dot size in pixels. */
function halftoned(A: HTMLCanvasElement, settings: any, R: number, depth: number) {
  const ax = cx(A), W = A.width, H = A.height, all = ax.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (all[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  if (x1 < 0) return A;
  // The dot grid is centered on the picture, so keep the same margin on every side: the dots move with the layer.
  const pad = Math.ceil(R * 2) + 2, w = x1 - x0 + 1 + pad * 2, h = y1 - y0 + 1 + pad * 2, bx = x0 - pad, by = y0 - pad;
  const piece = scratch('htP' + depth, w, h), px = cx(piece);
  px.drawImage(A, -bx, -by);
  const data = px.getImageData(0, 0, w, h);
  const dots = scratch('htD' + depth, w, h), dx = cx(dots);
  drawHalftone(dx, data.data, w, h, { ...HALFTONE_DEFAULT, ...settings, radius: R }, R);
  hardMask(data.data); px.putImageData(data, 0, 0);
  dx.globalCompositeOperation = 'destination-in'; dx.drawImage(piece, 0, 0); dx.globalCompositeOperation = 'source-over';
  const out = scratch('htO' + depth, W, H), ox = cx(out);
  ox.drawImage(dots, bx, by);
  return out;
}
/* ---- effects compositing: A holds the layer (already masked) in pixel space ---- */
export function fxTint(name, src, color, W, H) {
  const c = scratch(name, W, H), x = cx(c); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = css([color[0], color[1], color[2], 1]); x.fillRect(0, 0, W, H); x.globalCompositeOperation = 'source-over'; return c;
}
export function compositeFx(ctx, A, L, ev, base, comp, depth, alpha = 1, t = 0) {
  const W = A.width, H = A.height, k = Math.max(1e-6, Math.hypot(base.a, base.b)), on = n => L.fx[n] && !(L.fxOff && L.fxOff[n]);
  const C = scratch('fxC' + depth, W, H), c = cx(C);
  // Halftone first: shadows, glows and blur then work on the dots.
  if (on('halftone')) A = halftoned(A, L.halftone, Math.max(0.75, (ev.htRadius ?? 8) * k), depth);
  if (GL_FX.some(on)) { const m = layerWorld(L, t, ev), at = m.transformPoint(new DOMPoint(ev.anchor[0], ev.anchor[1])); A = glEffects(A, L, ev, base, t, [at.x, at.y], depth, on); }
  const blurred = (img, px, alpha, dx = 0, dy = 0, times = 1) => { c.save(); c.globalAlpha = alpha; c.filter = px > 0.05 ? `blur(${px}px)` : 'none'; for (let i = 0; i < times; i++) c.drawImage(img, dx, dy); c.restore(); };
  if (on('shadow')) { const T = fxTint('fxT' + depth, A, ev.shColor, W, H); const o = [ev.shOffset[0] * base.a + ev.shOffset[1] * base.c, ev.shOffset[0] * base.b + ev.shOffset[1] * base.d]; blurred(T, ev.shBlur * k / 2, clamp(ev.shColor[3], 0, 1), o[0], o[1]); }
  if (on('glow')) { const T = fxTint('fxT' + depth, A, ev.glowColor, W, H), st = Math.max(0, ev.glowStrength) / 100, full = Math.floor(st), rest = st - full; if (full) blurred(T, ev.glowSize * k / 2, clamp(ev.glowColor[3], 0, 1), 0, 0, full); if (rest > 0.01) blurred(T, ev.glowSize * k / 2, clamp(ev.glowColor[3], 0, 1) * rest); }
  if (on('blur')) { const bx = ev.blurAmt * k / 2; c.save(); c.filter = blurFilter(bx, bx * (ev.blurAspect ?? 100) / 100); c.drawImage(A, 0, 0); c.restore(); } else { c.drawImage(A, 0, 0); }
  if (on('iglow')) {
    const I = scratch('fxI' + depth, W, H), ix = cx(I);
    ix.fillStyle = css([ev.iglowColor[0], ev.iglowColor[1], ev.iglowColor[2], 1]); ix.fillRect(0, 0, W, H); ix.globalCompositeOperation = 'destination-out'; ix.drawImage(A, 0, 0); ix.globalCompositeOperation = 'source-over';
    const J = scratch('fxJ' + depth, W, H), jx = cx(J), st = Math.max(0, ev.iglowStrength) / 100;
    jx.filter = `blur(${Math.max(0.1, ev.iglowSize * k / 2)}px)`; for (let i = 0; i < Math.max(1, Math.ceil(st)); i++) { jx.globalAlpha = i < Math.floor(st) ? 1 : (st % 1 || 1); jx.drawImage(I, 0, 0); } jx.filter = 'none'; jx.globalAlpha = 1;
    jx.globalCompositeOperation = 'destination-in'; jx.drawImage(A, 0, 0); jx.globalCompositeOperation = 'source-over';
    c.globalAlpha = clamp(ev.iglowColor[3], 0, 1); c.globalCompositeOperation = 'source-atop'; c.drawImage(J, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = comp; ctx.drawImage(C, 0, 0); ctx.restore();
}
