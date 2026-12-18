import { css } from '../core/color';
import type { CharStyle } from '../core/text';
import { motionHost } from '../host';
import { cubicEase } from '../core/easing';
import { flatten, pathTo2D, subsBounds, trimPolys } from '../core/geometry/path';
import { alive, effAlive, groupOpacity } from '../core/groups';
import { evalLayer } from '../core/model/interp';
import { Assets, P } from '../core/model/project';
import { BLENDS } from '../core/model/schema';
import { clamp, cx, lerp, mkCanvas, scratch } from '../core/util';
import { compositeFx, drawLayerBody, fxActive, lumaFilter } from './effects';
import { drawOverTime, hasTimeFx, needsTime } from './timefx';
import { fillsOf, isTrimmed, strokesOf, type Trim } from '../core/model/paints';
import { layerShape, layerWorld, measureCtx, srcBounds, textFont, textLayout, textPieces } from './geometry';
import { makePaint } from './paint';
import { applyPaintPixels, paintAlpha, paintGeometryChanges, paintSubs } from './vf-fx';
import { meltOf, meltedShape } from './melt';
import { drawParticles } from './particles';
import { drawImageLayer } from './image';
import { drawWarpedRaster, warpFill, warpGradOn, warpOn, warpStroke } from './warp';


export const mArr = m => [m.a, m.b, m.c, m.d, m.e, m.f];
export function drawLayerContent(ctx, L, ev, t, extra?: any, opMul = 1, raw = false) {
  if (L.type === 'null' || L.type === 'sound') return;
  const op = raw ? 1 : clamp(ev.opacity, 0, 100) / 100 * opMul * (L.parent ? groupOpacity(L, t) : 1); if (op <= 0) return;
  ctx.save();
  if (!raw) { const Wm = layerWorld(L, t, ev); ctx.transform(...mArr(extra ? Wm.multiply(extra) : Wm)); }
  if (!raw && warpOn(L, ev) && (L.type === 'text' || L.type === 'image' || L.type === 'model')) { ctx.globalAlpha *= op; drawWarpedRaster(ctx, L, ev, t); ctx.restore(); return; }
  if (L.type === 'particles') { ctx.globalAlpha *= op; drawParticles(ctx, L, ev, t - (L.shift || 0), t); ctx.restore(); return; }
  ctx.globalAlpha *= op;
  if (L.type === 'model') { drawModel(ctx, L, ev, t); ctx.restore(); return; }
  if (L.type === 'image') { drawImageLayer(ctx, L, ev); ctx.restore(); return; }
  if (L.type === 'text') {
    const tl = textLayout(L, ev), b = { x: tl.x, y: tl.y, w: tl.W, h: tl.H };
    ctx.font = textFont(L, ev); ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    try { ctx.letterSpacing = (ev.tracking || 0) + 'px'; } catch (e) { }
    const paints = textPaints(ctx, L, ev, b);
    if (L.textAnim && L.textAnim.on !== false) { drawTextAnimated(ctx, L, ev, tl, paints); ctx.restore(); return; }
    tl.lines.forEach((s, i) => {
      const x = L.align === 'left' ? tl.x : L.align === 'right' ? tl.x + tl.W - tl.ws[i] : tl.x + (tl.W - tl.ws[i]) / 2, y = tl.y + tl.lh * (i + 0.5);
      if (!tl.styled) return paints(s, x, y);
      for (const p of textPieces(L, ev, tl.starts[i], tl.starts[i] + s.length).pieces) { ctx.font = textFont(L, ev, p.cs); paints(p.text, x + p.x, y, p.cs, p.w); }
    });
    ctx.restore(); return;
  }
  const subs = layerShape(L, ev);
  if (subs) drawShape(ctx, L, ev, subs);
  ctx.restore();
}
/** A 3D model layer: rendered at the size it will show on this canvas, then placed like a picture. */
function drawModel(ctx, L, ev, t) {
  const s = Math.max(1, ev.modelSize), m = ctx.getTransform();
  const px = s * Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
  const model = Assets[L.asset]?.model;
  const pic = model && motionHost.renderModel(model.object, Math.ceil(px), { ...ev, look: L.look || 'original', flat: !!L.flat, wire: ev.modelWire, shadow: ev.modelShadow, toonSteps: L.toonSteps ?? 3, clip: modelClip(L, model, ev, t) });
  if (pic) { ctx.drawImage(pic, -s / 2, -s / 2, s, s); return; }
  ctx.fillStyle = 'rgba(128,128,128,.4)'; ctx.fillRect(-s / 2, -s / 2, s, s);
}
/** The animation clip a model layer plays and where in it the layer is at time t (from its in point). */
export function modelClip(L, model, ev, t) {
  const clip = L.clip ? model.clips?.find(c => c.name === L.clip) : null;
  if (!clip) return null;
  return { clip, time: (t - (L.in ?? 0)) * ((L.clipSpeed ?? 100) / 100) + (ev.clipOffset || 0), loop: L.clipLoop !== false };
}
/** Every fill and stroke of a text layer, as a function that paints one run of letters. */
function textPaints(ctx, L, ev, b) {
  const fills = fillsOf(L, ev).map(f => ({ f, style: makePaint(ctx, f.paint, b) })), strokes = strokesOf(L, ev).map(s => ({ s, style: makePaint(ctx, s.paint, b) }));
  // Each paint with its own opacity, blur and shadow. (Effects that reshape an outline need outlines, not letters.)
  const withPaint = (p, run) => { ctx.save(); ctx.globalAlpha *= paintAlpha(p.paint); applyPaintPixels(ctx, p.fx); run(); ctx.restore(); };
  const line = ({ s, style }, text, x, y) => { if (!style) return; withPaint(s, () => { ctx.strokeStyle = style; ctx.lineWidth = s.width; ctx.lineJoin = s.join; ctx.miterLimit = s.miter; ctx.setLineDash(s.dash); ctx.lineDashOffset = -(ev.dashOffset || 0); ctx.strokeText(text, x, y); }); };
  /** How far below a line's middle its baseline is (for underlines). */
  let drop: number | null = null;
  const baseline = () => {
    if (drop == null) { measureCtx.font = textFont(L, ev); measureCtx.textBaseline = 'middle'; drop = measureCtx.measureText('H').actualBoundingBoxDescent; measureCtx.textBaseline = 'alphabetic'; }
    return drop;
  };
  // `cs` and `w`: letters with a style of their own, and how wide they are.
  return (text: string, x: number, y: number, cs?: CharStyle, w?: number) => {
    for (const st of strokes) if (st.s.under) line(st, text, x, y);
    // Letters with their own color take it instead of the fills (with the first fill's effects).
    if (cs?.color) withPaint(fills[0]?.f ?? { paint: null }, () => { ctx.fillStyle = cs.color!; ctx.fillText(text, x, y); });
    else for (const { f, style } of fills) if (style) withPaint(f, () => { ctx.fillStyle = style; ctx.fillText(text, x, y); });
    for (const st of strokes) if (!st.s.under) line(st, text, x, y);
    if (cs?.under) {
      const top = [...fills].reverse().find((f) => f.style), color = cs.color ?? top?.style ?? strokes.find((s) => s.style)?.style;
      if (color) withPaint(top?.f ?? { paint: null }, () => { ctx.fillStyle = color; ctx.fillRect(x, y + baseline() + ev.fontSize * 0.1, w!, Math.max(0.5, ev.fontSize * 0.06)); });
    }
  };
}
/** A shape or path: strokes set under the fill, the fills bottom first, then the other strokes. A fill or stroke with
    effects of its own (VectorForge's) is drawn on its own outline. */
function drawShape(ctx, L, ev, subs) {
  const rule = L.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', b = subsBounds(subs);
  const build = (list) => {
    const P2 = pathTo2D(list), closed = list.filter(s => s.c);
    const closedPath = closed.length === list.length ? P2 : pathTo2D(closed);
    // Each stroke covers its own part of the outline; strokes with the same part share it.
    const cuts = new Map<string, { polys: any[] | null; line: Path2D }>();
    let flat: any[] | null = null;
    const cut = (t: Trim) => {
      if (!isTrimmed(t)) return { polys: null, line: P2 };
      const key = `${t.start}|${t.end}|${t.offset}`;
      let c = cuts.get(key);
      if (!c) {
        const polys = trimPolys((flat ??= flatten(list)), clamp(t.start / 100, 0, 1), clamp(t.end / 100, 0, 1), t.offset / 360), line = new Path2D();
        for (const pl of polys) { line.moveTo(pl[0][0], pl[0][1]); for (let i = 1; i < pl.length; i++) line.lineTo(pl[i][0], pl[i][1]); }
        cuts.set(key, (c = { polys, line }));
      }
      return c;
    };
    return { subs: list, closedPath, cut };
  };
  const own = build(subs), hasClosed = subs.some(s => s.c);
  const shapeFor = (fx) => paintGeometryChanges(fx) ? build(paintSubs(subs, fx, rule === 'evenodd')) : own;
  const fills = hasClosed ? fillsOf(L, ev) : [], strokes = strokesOf(L, ev);
  const warped = [...fills, ...strokes].some(x => warpGradOn(L, ev, x.paint)), sb = warped ? srcBounds(L, ev) : null;
  const drawStroke = (s, g) => {
    const style = makePaint(ctx, s.paint, b); if (!style) return;
    // Inside and outside strokes are twice as wide, kept to one side of the outline. Open lines stay centered.
    const side = hasClosed ? s.align : 'center';
    const set = c => { c.lineWidth = side === 'center' ? s.width : s.width * 2; c.lineJoin = s.join; c.lineCap = s.cap; c.miterLimit = s.miter; c.setLineDash(s.dash); c.lineDashOffset = -(ev.dashOffset || 0); };
    ctx.save();
    ctx.globalAlpha *= paintAlpha(s.paint); applyPaintPixels(ctx, s.fx);
    if (warpGradOn(L, ev, s.paint)) warpStroke(ctx, s.paint, sb, ev.warp, sx => { sx.strokeStyle = '#000'; set(sx); if (side !== 'center') clipSide(sx, g.closedPath, side); sx.stroke(g.cut(s.trim).line); });
    else { if (side !== 'center') clipSide(ctx, g.closedPath, side); ctx.strokeStyle = style; set(ctx); ctx.stroke(g.cut(s.trim).line); }
    ctx.restore();
  };
  const main = (s) => {
    const g = shapeFor(s.fx);
    drawStroke(s, g);
    if (!s.id && (L.arrowStart || L.arrowEnd)) drawArrows(ctx, L, ev, g.cut(s.trim).polys || flatten(g.subs.filter(s2 => !s2.c)).map(f => f.pts), makePaint(ctx, s.paint, b));
  };
  for (const s of strokes) if (s.under) main(s);
  for (const f of fills) {
    const style = makePaint(ctx, f.paint, b); if (!style) continue;
    const g = shapeFor(f.fx);
    ctx.save(); ctx.globalAlpha *= paintAlpha(f.paint); applyPaintPixels(ctx, f.fx);
    if (warpGradOn(L, ev, f.paint)) warpFill(ctx, f.paint, sb, ev.warp, g.closedPath); else { ctx.fillStyle = style; ctx.fill(g.closedPath, rule); }
    ctx.restore();
  }
  for (const s of strokes) if (!s.under) main(s);
}
/** Keep what is drawn next inside (or outside) a closed outline. */
function clipSide(c, path: Path2D, side: 'inside' | 'outside' | 'center') {
  if (side === 'inside') return c.clip(path, 'nonzero');
  const out = new Path2D(); out.rect(-1e5, -1e5, 2e5, 2e5); out.addPath(path); c.clip(out, 'evenodd');
}
/* ---- text animator: a range selector over the characters drives per-character opacity / offset / scale / rotation ---- */
export function charSelection(L, ev, N) {
  const ta = L.textAnim || {}, shape = ta.shape || 'square';
  let a = (ev.taStart + ev.taOffset) / 100, b = (ev.taEnd + ev.taOffset) / 100; if (a > b) [a, b] = [b, a];
  let order = [...Array(N).keys()];
  if (ta.order === 'reverse') order.reverse();
  else if (ta.order === 'random') { let seed = 0; for (const ch of String(L.id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; for (let i = N - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } }
  const rank = new Array(N); order.forEach((g, r) => rank[g] = r);
  return g => {
    const r = rank[g], c = (r + 0.5) / N, lo = r / N, hi = (r + 1) / N;
    switch (shape) {
      case 'smooth': return clamp((Math.min(hi, b) - Math.max(lo, a)) * N, 0, 1);
      case 'soft': { if (c > b) return 0; const w = 0.18; return clamp((c - a) / w, 0, 1); }
      case 'ramp': return c < a || c > b ? 0 : clamp((c - a) / Math.max(1e-6, b - a), 0, 1);
      case 'bump': { const m = (a + b) / 2, hw = Math.max(1e-6, (b - a) / 2); const t = 1 - Math.abs(c - m) / hw; return t > 0 ? 0.5 - 0.5 * Math.cos(Math.PI * t) : 0; }
      default: return c >= a && c <= b ? 1 : 0;
    }
  };
}
/* per-letter easing on how far each letter has been revealed (1 - selection) */
export const LETTER_EASES = { linear: [0, 0, 1, 1], easeIn: [0.6, 0, 1, 1], easeOut: [0, 0, 0.4, 1], easeInOut: [0.6, 0, 0.4, 1], overshoot: [0.3, 1.7, 0.55, 1], anticipate: [0.4, -0.6, 0.7, 1] };
export function letterEase(L, s) {
  const ta = L.textAnim || {}, k = ta.ease || 'linear'; if (k === 'linear' || s <= 0 || s >= 1) return s;
  let e = LETTER_EASES[k]; if (k === 'custom') { const lo = clamp(ta.easeLow ?? 0, 0, 100) / 100, hi = clamp(ta.easeHigh ?? 0, 0, 100) / 100; e = [lo * 0.9, 0, 1 - hi * 0.9, 1]; }
  if (!e) return s; return 1 - cubicEase(e, 1 - s);
}
export function drawTextAnimated(ctx, L, ev, tl, paints) {
  const total = tl.lines.reduce((n, s) => n + [...s].length, 0); if (!total) return;
  const sel = charSelection(L, ev, total); let g = 0;
  tl.lines.forEach((line, li) => {
    const x0 = L.align === 'left' ? tl.x : L.align === 'right' ? tl.x + tl.W - tl.ws[li] : tl.x + (tl.W - tl.ws[li]) / 2, y = tl.y + tl.lh * (li + 0.5);
    const pieces = tl.styled ? textPieces(L, ev, tl.starts[li], tl.starts[li] + line.length).pieces : [{ text: line, x: 0, cs: undefined }];
    for (const piece of pieces) {
      if (piece.cs) ctx.font = textFont(L, ev, piece.cs);
      let pre = '', px = 0;
      for (const ch of piece.text) {
        const nx = ctx.measureText(pre + ch).width, cw = nx - px, s = letterEase(L, sel(g++));
        const alpha = clamp(lerp(1, ev.taOpacity / 100, s), 0, 1), sc = lerp(1, ev.taScale / 100, s);
        // Spaces draw nothing, but an underline runs under them too.
        if (alpha > 0.001 && Math.abs(sc) > 1e-4 && (ch.trim() || piece.cs?.under)) {
          ctx.save(); ctx.translate(x0 + piece.x + px + cw / 2 + ev.taPos[0] * s, y + ev.taPos[1] * s); if (ev.taRot) ctx.rotate(ev.taRot * s * Math.PI / 180); ctx.scale(sc, sc); ctx.globalAlpha *= alpha;
          paints(ch, -cw / 2, 0, piece.cs, cw);
          ctx.restore();
        }
        pre += ch; px = nx;
      }
    }
  });
}
export const ARROW_TYPES = [['triangle', 'Triangle'], ['open', 'Open (V)'], ['stealth', 'Stealth (notched)'], ['circle', 'Circle'], ['square', 'Square'], ['diamond', 'Diamond'], ['bar', 'Bar (T)'], ['image', 'Custom image / SVG…']];
export const arrowType = v => v === true ? 'triangle' : v || null;
export function drawArrows(ctx, L, ev, polys, style) {
  const sz = Math.max(6, ev.strokeWidth * 3.2) * (L.arrowSize || 1), lw = Math.max(1, ev.strokeWidth);
  const head = (pts, atEnd, type, img, o) => {
    o = o || {}; const sl = (o.l ?? 100) / 100, sw = (o.w ?? 100) / 100, off = o.o || 0;
    if (pts.length < 2) return; const tip = atEnd ? pts[pts.length - 1] : pts[0];
    let j = atEnd ? pts.length - 2 : 1, back = tip; while (j >= 0 && j < pts.length) { back = pts[j]; if (Math.hypot(back[0] - tip[0], back[1] - tip[1]) > sz * 0.6) break; j += atEnd ? -1 : 1; }
    let dx = tip[0] - back[0], dy = tip[1] - back[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    ctx.save(); ctx.translate(tip[0], tip[1]); ctx.rotate(Math.atan2(dy, dx)); ctx.translate(off, 0); ctx.scale(sl, sw); ctx.fillStyle = ctx.strokeStyle = style; ctx.lineWidth = lw / Math.max(0.05, (sl + sw) / 2); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const w = sz * 0.55; ctx.beginPath();
    switch (type) {
      case 'open': ctx.moveTo(-sz, -w); ctx.lineTo(lw * 0.3, 0); ctx.lineTo(-sz, w); ctx.stroke(); break;
      case 'stealth': ctx.moveTo(sz * 0.35, 0); ctx.lineTo(-sz * 0.75, -w); ctx.lineTo(-sz * 0.4, 0); ctx.lineTo(-sz * 0.75, w); ctx.closePath(); ctx.fill(); break;
      case 'circle': ctx.arc(0, 0, sz * 0.42, 0, Math.PI * 2); ctx.fill(); break;
      case 'square': ctx.rect(-sz * 0.38, -sz * 0.38, sz * 0.76, sz * 0.76); ctx.fill(); break;
      case 'diamond': ctx.moveTo(sz * 0.5, 0); ctx.lineTo(0, -sz * 0.42); ctx.lineTo(-sz * 0.5, 0); ctx.lineTo(0, sz * 0.42); ctx.closePath(); ctx.fill(); break;
      case 'bar': ctx.moveTo(0, -sz * 0.6); ctx.lineTo(0, sz * 0.6); ctx.lineWidth = lw * 1.2; ctx.stroke(); break;
      case 'image': { const a = Assets[img]; if (a && a.img) { const hh = sz * 1.2, ww = hh * a.w / Math.max(1, a.h); ctx.drawImage(a.img, -ww + sz * 0.35, -hh / 2, ww, hh); } else { ctx.moveTo(sz * 0.35, 0); ctx.lineTo(-sz * 0.65, -w); ctx.lineTo(-sz * 0.65, w); ctx.closePath(); ctx.fill(); } break; }
      default: ctx.moveTo(sz * 0.35, 0); ctx.lineTo(-sz * 0.65, -w); ctx.lineTo(-sz * 0.65, w); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  };
  const te = arrowType(L.arrowEnd), ts = arrowType(L.arrowStart);
  for (const pl of polys) { if (te) head(pl, true, te, L.arrowEndImg, L.arrowEndOpt); if (ts) head(pl, false, ts, L.arrowStartImg, L.arrowStartOpt); }
}
/* ---- groups: plain groups just draw their children in place; groups with a mask, effects or a blend mode are drawn offscreen first ---- */
export let _rd = 0; export const _compG = new Set();
export function needsComp(G) { return !!(G.matte || fxActive(G) || hasTimeFx(G) || (G.blend && G.blend !== 'normal') || (G.warpOn && G.props.warp && (G.props.warp.v || []).length >= 8)); }
/** Layers the next renders leave out (the shape builder draws them as pieces instead). */
export let skipLayers: Set<string> | null = null;
export function setSkipLayers(ids: Set<string> | null) { skipLayers = ids; }
/** A Metaball group (render/melt.ts): its shapes as one blended outline. Returns whether it was one. */
function drawMelted(ctx, G, t) {
  const m = meltedShape(G, t); if (!m) return false;
  const gev = evalLayer(G, t), op = groupOpacity(m.like, t); if (op <= 0) return true;
  ctx.save(); ctx.globalAlpha *= op; ctx.transform(...mArr(layerWorld(G, t, gev)));
  drawShape(ctx, { ...m.like, fillRule: 'nonzero', arrowStart: false, arrowEnd: false }, evalLayer(m.like, t), m.subs); ctx.restore();
  return true;
}
export function drawKids(ctx, pid, t, plain = false) {
  const G = pid && !plain ? P.layers.find(l => l.id === pid) : null, melted = G && meltOf(G) ? drawMelted(ctx, G, t) : false;
  if (plain || melted) { const ks = P.layers.filter(l => (l.parent || null) === pid); for (let i = ks.length - 1; i >= 0; i--) { if (ks[i].type === 'null') { if (ks[i].visible && alive(ks[i], t)) drawKids(ctx, ks[i].id, t, true); } else if (ks[i].type !== 'shape' && ks[i].type !== 'path' && !skipLayers?.has(ks[i].id)) drawNode(ctx, ks[i], t); } return; }
  const ks = P.layers.filter(l => (l.parent || null) === pid); for (let i = ks.length - 1; i >= 0; i--) if (!skipLayers?.has(ks[i].id)) drawNode(ctx, ks[i], t); }
export function drawNode(ctx, L, t, force?: any) {
  if (!force && (!L.visible || !alive(L, t))) return;
  if (L.type === 'null' && !needsComp(L)) { drawKids(ctx, L.id, t); return; }
  drawLayer(ctx, L, t);
}
export function drawBody(ctx, L, ev, t) { if (L.type === 'null' && warpOn(L, ev)) { ctx.save(); ctx.transform(...mArr(layerWorld(L, t, ev))); drawWarpedRaster(ctx, L, ev, t); ctx.restore(); return; } if (L.type === 'null') { _compG.add(L.id); try { drawKids(ctx, L.id, t); } finally { _compG.delete(L.id); } } else drawLayerBody(ctx, L, ev, t); }
/* full layer draw with mask + effects (and, over it, motion blur and echo); ctx has comp->pixel base transform */
export function drawLayer(ctx, L, t, depth = 0) {
  if (L.type === 'sound') return;   // heard, not seen
  if (!needsTime(L)) { drawLayerAt(ctx, L, t, depth, BLENDS[L.blend] || 'source-over'); return; }
  const d = ++_rd;
  try { drawOverTime(ctx, L, t, d, (c, at, comp) => drawLayerAt(c, L, at, depth, comp, true)); } finally { _rd--; }
}
/** `bare`: without its effects, which then work once on all the moments together (render/timefx.ts). */
function drawLayerAt(ctx, L, t, depth: number, comp: string, bare = false) {
  const ev = evalLayer(L, t);
  const src = L.matte && depth < 2 ? P.layers.find(x => x.id === L.matte) : null;
  const hasFx = !bare && fxActive(L), grp = L.type === 'null';
  if (!src && !hasFx && !grp) { ctx.save(); ctx.globalCompositeOperation = comp; drawLayerBody(ctx, L, ev, t); ctx.restore(); return; }
  const d = ++_rd;
  try {
    const W = ctx.canvas.width, H = ctx.canvas.height, base = ctx.getTransform();
    const A = scratch('mA' + d, W, H), ax = cx(A);
    ax.setTransform(base); drawBody(ax, L, ev, t);
    if (src) {
      let B = scratch('mB' + d, W, H); const bx = cx(B), luma = isLuma(L.matteMode); bx.setTransform(base);
      // A mask outside its life bar is empty (After Effects).
      if (effAlive(src, t)) { if (src.type === 'null' && !fxActive(src)) drawBody(bx, src, evalLayer(src, t), t); else drawLayer(bx, src, t, depth + 1); }
      if (luma) B = brightnessMask(B, d);
      ax.setTransform(1, 0, 0, 1, 0, 0); ax.globalCompositeOperation = L.matteMode === 'inverted' || L.matteMode === 'lumaInv' ? 'destination-out' : 'destination-in'; ax.drawImage(B, 0, 0); ax.globalCompositeOperation = 'source-over';
    }
    const alpha = grp ? clamp(ev.opacity, 0, 100) / 100 * (L.parent ? groupOpacity(L, t) : 1) : 1;
    if (hasFx) { compositeFx(ctx, A, L, ev, base, comp, d, alpha, t); return; }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = comp; ctx.drawImage(A, 0, 0); ctx.restore();
  } finally { _rd--; }
}
/** Mask modes that go by how bright the mask layer is (After Effects' luma mattes) instead of where it is. */
export const isLuma = (mode) => mode === 'luma' || mode === 'lumaInv';
/** The picture's brightness as opacity: white shows, black and empty hide. */
function brightnessMask(B, d: number) {
  const bx = cx(B), W = B.width, H = B.height;
  bx.setTransform(1, 0, 0, 1, 0, 0); bx.globalCompositeOperation = 'destination-over'; bx.fillStyle = '#000'; bx.fillRect(0, 0, W, H); bx.globalCompositeOperation = 'source-over';
  const out = scratch('mL' + d, W, H), ox = cx(out);
  ox.filter = lumaFilter(); ox.drawImage(B, 0, 0); ox.filter = 'none';
  return out;
}
/* render composition: base = DOMMatrix comp->canvas pixels */
export function renderComp(ctx, t, base, opts: any = {}) {
  ctx.save();
  ctx.setTransform(base);
  ctx.beginPath(); ctx.rect(0, 0, P.w, P.h); ctx.clip();
  if (P.bg && !opts.noBg) { ctx.fillStyle = css(P.bg); ctx.fillRect(0, 0, P.w, P.h); }
  drawKids(ctx, null, t);
  ctx.restore();
}
export function renderFrameCanvas(t, w = P.w, hh = P.h, c?: any) {
  c = c || mkCanvas(w, hh); if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
  const x = cx(c); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, w, hh);
  renderComp(x, t, new DOMMatrix().scaleSelf(w / P.w, hh / P.h));
  return c;
}
